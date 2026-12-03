const defaultGeminiService = require("../services/gemini");
const defaultConsoleLogger = require("../../utils/console");
const defaultLogger = require("../../utils/log");

const DEFAULT_DEDUPE_TTL_MS = 10 * 60 * 1000;
const DEFAULT_DEDUPE_MAX_SIZE = 5000;
const MAX_MESSENGER_CHUNK_LENGTH = 1900;

function isGroupMessage(event) {
  if (!event || typeof event !== "object") return true;
  if (event.isGroup === true) return true;
  if (Array.isArray(event.participantIDs) && event.participantIDs.length > 2) return true;
  if (
    event.isGroup === undefined &&
    event.threadID &&
    event.senderID &&
    String(event.threadID) !== String(event.senderID)
  ) {
    return true;
  }
  return false;
}

function isSelfMessage(event, botUserID) {
  if (!event || !event.senderID) return true;
  if (botUserID && String(event.senderID) === String(botUserID)) return true;
  return false;
}

function splitMessageChunks(text, maxLength = MAX_MESSENGER_CHUNK_LENGTH) {
  const clean = String(text || "").trim();
  if (!clean) return [];
  if (clean.length <= maxLength) return [clean];

  const chunks = [];
  let remaining = clean;

  while (remaining.length > maxLength) {
    let splitIdx = remaining.lastIndexOf("\n\n", maxLength);
    if (splitIdx < Math.floor(maxLength * 0.4)) {
      splitIdx = remaining.lastIndexOf("\n", maxLength);
    }
    if (splitIdx < Math.floor(maxLength * 0.4)) {
      splitIdx = remaining.lastIndexOf(" ", maxLength);
    }
    if (splitIdx <= 0) {
      splitIdx = maxLength;
    }

    const part = remaining.slice(0, splitIdx).trim();
    if (part) chunks.push(part);
    remaining = remaining.slice(splitIdx).trim();
  }

  if (remaining) chunks.push(remaining);
  return chunks;
}

function sendMessageAsync(api, message, threadID, replyToMessageID) {
  return new Promise((resolve, reject) => {
    if (!api || typeof api.sendMessage !== "function") {
      return reject(new Error("Messenger API sendMessage is not available."));
    }

    let settled = false;
    const finish = (err, info) => {
      if (settled) return;
      settled = true;
      if (err) return reject(err);
      resolve(info);
    };

    try {
      const maybePromise = replyToMessageID
        ? api.sendMessage(message, threadID, finish, replyToMessageID)
        : api.sendMessage(message, threadID, finish);

      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise.then(
          (info) => finish(null, info),
          (err) => finish(err)
        );
      }
    } catch (err) {
      finish(err);
    }
  });
}

function resolveBooleanFlag(explicitValue, envName, configKey, fallback = true) {
  if (typeof explicitValue === "boolean") return explicitValue;

  const envVal = process.env[envName];
  if (typeof envVal === "string" && envVal.trim() !== "") {
    const normalized = envVal.trim().toLowerCase();
    if (["true", "1", "yes", "on"].includes(normalized)) return true;
    if (["false", "0", "no", "off"].includes(normalized)) return false;
  }

  if (global.config && typeof global.config[configKey] === "boolean") {
    return global.config[configKey];
  }

  return fallback;
}

function createInboxMessageHandler({
  api,
  geminiService = defaultGeminiService,
  consoleLogger = defaultConsoleLogger,
  logger = defaultLogger,
  dedupeTtlMs = DEFAULT_DEDUPE_TTL_MS,
  dedupeMaxSize = DEFAULT_DEDUPE_MAX_SIZE,
  allowGroup,
  allowInbox
} = {}) {
  const processedMessageIDs = new Map();
  const threadQueues = new Map();
  let lastSweepAt = Date.now();
  const groupEnabled = resolveBooleanFlag(allowGroup, "ALLOW_GROUP", "allowGroup", true);
  const inboxEnabled = resolveBooleanFlag(allowInbox, "ALLOW_INBOX", "allowInbox", true);

  function getMessageDedupeKey(event) {
    if (event && event.messageID) return "msg|" + String(event.messageID);
    if (event && event.offlineThreadingId) return "otid|" + String(event.offlineThreadingId);
    return null;
  }

  function isDuplicateMessage(event) {
    const key = getMessageDedupeKey(event);
    if (!key) return false;

    const now = Date.now();
    const seenAt = processedMessageIDs.get(key);
    if (seenAt !== undefined && now - seenAt < dedupeTtlMs) {
      return true;
    }

    processedMessageIDs.set(key, now);

    while (processedMessageIDs.size > dedupeMaxSize) {
      const oldestKey = processedMessageIDs.keys().next().value;
      processedMessageIDs.delete(oldestKey);
    }

    if (now - lastSweepAt >= dedupeTtlMs) {
      for (const [entryKey, entrySeenAt] of processedMessageIDs) {
        if (now - entrySeenAt >= dedupeTtlMs) {
          processedMessageIDs.delete(entryKey);
        }
      }
      lastSweepAt = now;
    }

    return false;
  }

  function enqueueForThread(threadID, worker) {
    const previous = threadQueues.get(threadID) || Promise.resolve();
    const next = previous
      .catch(() => {})
      .then(worker)
      .finally(() => {
        if (threadQueues.get(threadID) === next) {
          threadQueues.delete(threadID);
        }
      });

    threadQueues.set(threadID, next);
    return next;
  }

  return async function handleInboxMessage({ event }) {
    if (!event || (event.type !== "message" && event.type !== "message_reply")) {
      return { ignored: true, reason: "unsupported_type" };
    }

    let botUserID = "";
    try {
      if (api && typeof api.getCurrentUserID === "function") {
        const id = api.getCurrentUserID();
        if (id) botUserID = String(id);
      }
    } catch (_) {}

    if (isSelfMessage(event, botUserID)) {
      return { ignored: true, reason: "self" };
    }

    const groupMsg = isGroupMessage(event);
    if (groupMsg && !groupEnabled) {
      return { ignored: true, reason: "group" };
    }
    if (!groupMsg && !inboxEnabled) {
      return { ignored: true, reason: "inbox_disabled" };
    }

    const bodyText = typeof event.body === "string" ? event.body.trim() : "";
    if (!bodyText) {
      return { ignored: true, reason: "empty" };
    }

    const threadID = event.threadID ? String(event.threadID) : "";
    if (!threadID) {
      return { ignored: true, reason: "no_thread" };
    }

    if (isDuplicateMessage(event)) {
      return { ignored: true, reason: "duplicate" };
    }

    const senderID = String(event.senderID);
    const replyToMessageID = event.messageID ? String(event.messageID) : undefined;
    const replyToText =
      event.messageReply && typeof event.messageReply.body === "string"
        ? event.messageReply.body
        : "";

    return enqueueForThread(threadID, async () => {
      if (consoleLogger && typeof consoleLogger.log === "function") {
        consoleLogger.log({
          threadID,
          senderID,
          content: bodyText,
          isGroup: groupMsg
        });
      }

      try {
        const replyText = await geminiService.generateReply(bodyText, {
          replyToText
        });
        const chunks = splitMessageChunks(replyText);

        for (let i = 0; i < chunks.length; i++) {
          await sendMessageAsync(
            api,
            chunks[i],
            threadID,
            i === 0 ? replyToMessageID : undefined
          );
        }

        if (typeof logger === "function") {
          const scopeLabel = groupMsg ? "group" : "inbox";
          logger(`Reply sent to ${scopeLabel} thread ${threadID} (${chunks.length} chunk(s)).`, "[ REPLY ]");
        }

        return { ok: true, threadID, isGroup: groupMsg, reply: replyText };
      } catch (err) {
        const errMsg = err && err.message ? err.message : String(err);
        if (typeof logger === "function") {
          logger(`Gemini reply failed for thread ${threadID}: ${errMsg}`, "error");
        }

        const fallbackError =
          typeof geminiService.getFallbackErrorMessage === "function"
            ? geminiService.getFallbackErrorMessage()
            : defaultGeminiService.DEFAULT_ERROR_MESSAGE;

        try {
          await sendMessageAsync(api, fallbackError, threadID, replyToMessageID);
          return { ok: false, threadID, errorSent: true };
        } catch (sendErr) {
          const sendErrMsg = sendErr && sendErr.message ? sendErr.message : String(sendErr);
          if (typeof logger === "function") {
            logger(`Failed to send fallback error message to ${threadID}: ${sendErrMsg}`, "error");
          }
          return { ok: false, threadID, errorSent: false };
        }
      }
    });
  };
}

module.exports = createInboxMessageHandler;
module.exports.isGroupMessage = isGroupMessage;
module.exports.isSelfMessage = isSelfMessage;
module.exports.splitMessageChunks = splitMessageChunks;
module.exports.sendMessageAsync = sendMessageAsync;
