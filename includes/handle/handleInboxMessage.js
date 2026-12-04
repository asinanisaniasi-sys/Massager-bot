const fs = require("fs");
const defaultGeminiService = require("../services/gemini");
const defaultVideoDownloader = require("../services/videoDownloader");
const {
  createMoodStore,
  formatMoodListMessage,
  buildOwnerIdentityMessage,
  parseBotCommand,
  MOODS
} = require("../services/moods");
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

async function reactToMessageSafely(api, emoji, messageID, threadID) {
  if (!api || !messageID || !emoji) return false;
  try {
    if (typeof api.setMessageReaction === "function") {
      await new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };
        try {
          const maybePromise = api.setMessageReaction(emoji, messageID, finish);
          if (maybePromise && typeof maybePromise.then === "function") {
            maybePromise.then(finish, finish);
          }
        } catch (_) {
          finish();
        }
      });
      return true;
    }

    if (typeof api.setMessageReactionMqtt === "function" && threadID) {
      await api.setMessageReactionMqtt(emoji, messageID, threadID);
      return true;
    }
  } catch (_) {}
  return false;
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
  videoDownloader = defaultVideoDownloader,
  moodStore = createMoodStore(),
  consoleLogger = defaultConsoleLogger,
  logger = defaultLogger,
  dedupeTtlMs = DEFAULT_DEDUPE_TTL_MS,
  dedupeMaxSize = DEFAULT_DEDUPE_MAX_SIZE,
  allowGroup,
  allowInbox,
  autoReact
} = {}) {
  const processedMessageIDs = new Map();
  const threadQueues = new Map();
  let lastSweepAt = Date.now();
  const groupEnabled = resolveBooleanFlag(allowGroup, "ALLOW_GROUP", "allowGroup", true);
  const inboxEnabled = resolveBooleanFlag(allowInbox, "ALLOW_INBOX", "allowInbox", true);
  const reactEnabled = resolveBooleanFlag(autoReact, "AUTO_REACT", "autoReact", true);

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

  async function sendTextReply(text, threadID, replyToMessageID, scopeLabel) {
    const chunks = splitMessageChunks(text);
    for (let i = 0; i < chunks.length; i++) {
      await sendMessageAsync(
        api,
        chunks[i],
        threadID,
        i === 0 ? replyToMessageID : undefined
      );
    }

    if (typeof logger === "function") {
      logger(`Reply sent to ${scopeLabel} thread ${threadID} (${chunks.length} chunk(s)).`, "[ REPLY ]");
    }
    return chunks.length;
  }

  async function handleVideoDownload(url, threadID, replyToMessageID, scopeLabel) {
    if (!url) {
      await sendTextReply(
        "🎬 ভিডিও ডাউনলোড করতে সোশ্যাল মিডিয়ার ভিডিও লিংক দিন। উদাহরণ: `/dl https://www.tiktok.com/...`",
        threadID,
        replyToMessageID,
        scopeLabel
      );
      return { ok: false, threadID, command: "download", reason: "missing_url" };
    }

    let downloaded = null;
    let attachmentStream = null;
    try {
      downloaded = await videoDownloader.downloadSocialVideo(url);
      const caption = downloaded.title
        ? `🎬 ভিডিও ডাউনলোড সম্পন্ন (${downloaded.source}):\n${downloaded.title}`
        : `🎬 আপনার ভিডিও ডাউনলোড সম্পন্ন হয়েছে!`;

      attachmentStream = fs.createReadStream(downloaded.filePath);
      attachmentStream.on("error", () => {});
      await sendMessageAsync(
        api,
        {
          body: caption,
          attachment: attachmentStream
        },
        threadID,
        replyToMessageID
      );

      if (typeof logger === "function") {
        logger(`Video attachment sent to ${scopeLabel} thread ${threadID} (${downloaded.source}).`, "[ VIDEO ]");
      }

      return { ok: true, threadID, command: "download", source: downloaded.source };
    } catch (err) {
      if (err && err.code === "VIDEO_TOO_LARGE" && err.directUrl) {
        await sendTextReply(
          `📦 ভিডিওটি ২৪ MB-এর চেয়ে বড় হওয়ায় Messenger-এ সরাসরি পাঠানো যায়নি।\n⬇️ সরাসরি ডাউনলোড লিংক:\n${err.directUrl}`,
          threadID,
          replyToMessageID,
          scopeLabel
        );
        return { ok: true, threadID, command: "download", oversized: true };
      }

      const msg = err && err.message ? err.message : String(err);
      if (typeof logger === "function") {
        logger(`Video download failed for ${threadID}: ${msg}`, "warn");
      }

      await sendTextReply(
        "দুঃখিত, এই লিংক থেকে ভিডিওটি ডাউনলোড করা যায়নি। লিংকটি পাবলিক ভিডিও কি না যাচাই করে আবার চেষ্টা করুন।",
        threadID,
        replyToMessageID,
        scopeLabel
      );
      return { ok: false, threadID, command: "download", error: msg };
    } finally {
      const cleanupFn = downloaded && typeof downloaded.cleanup === "function"
        ? downloaded.cleanup
        : null;
      if (attachmentStream && !attachmentStream.closed) {
        await new Promise((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            if (cleanupFn) cleanupFn();
            resolve();
          };
          attachmentStream.once("close", finish);
          if (typeof attachmentStream.destroy === "function" && !attachmentStream.destroyed) {
            attachmentStream.destroy();
          }
          setTimeout(finish, 200).unref?.();
        });
      } else if (cleanupFn) {
        cleanupFn();
      }
    }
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
    const scopeLabel = groupMsg ? "group" : "inbox";

    // Auto-react to incoming user messages without blocking queue processing
    if (reactEnabled && replyToMessageID) {
      const currentMood = moodStore.getMood(threadID);
      const reactionEmoji = currentMood.reaction || MOODS.normal.reaction;
      reactToMessageSafely(api, reactionEmoji, replyToMessageID, threadID).catch(() => {});
    }

    return enqueueForThread(threadID, async () => {
      if (consoleLogger && typeof consoleLogger.log === "function") {
        consoleLogger.log({
          threadID,
          senderID,
          content: bodyText,
          isGroup: groupMsg
        });
      }

      const command = parseBotCommand(bodyText);

      // 1. Custom Mood commands (/mood, !mood, মুড ...)
      if (command && command.type === "mood") {
        const arg = command.arg;
        if (!arg || /^(list|help|show|status|সব|লিস্ট)$/i.test(arg)) {
          const listMsg = formatMoodListMessage(moodStore.getMoodKey(threadID));
          await sendTextReply(listMsg, threadID, replyToMessageID, scopeLabel);
          return { ok: true, threadID, isGroup: groupMsg, command: "mood_list" };
        }

        const updatedMood = moodStore.setMood(threadID, arg);
        if (!updatedMood) {
          const invalidMsg =
            `"${arg}" নামে কোনো মুড পাওয়া যায়নি।\n\n` +
            formatMoodListMessage(moodStore.getMoodKey(threadID));
          await sendTextReply(invalidMsg, threadID, replyToMessageID, scopeLabel);
          return { ok: false, threadID, isGroup: groupMsg, command: "mood_invalid" };
        }

        await sendTextReply(updatedMood.confirmReply, threadID, replyToMessageID, scopeLabel);
        return {
          ok: true,
          threadID,
          isGroup: groupMsg,
          command: "mood_set",
          mood: updatedMood.key
        };
      }

      // 2. Owner & Bot Identity query
      if (command && command.type === "owner") {
        const identityMsg = buildOwnerIdentityMessage();
        await sendTextReply(identityMsg, threadID, replyToMessageID, scopeLabel);
        return { ok: true, threadID, isGroup: groupMsg, command: "owner" };
      }

      // 3. Video Downloader (/dl <url> or standalone supported social media URL)
      const detectedUrl =
        command && command.type === "download"
          ? videoDownloader.extractSocialVideoUrl(command.arg)
          : videoDownloader.extractSocialVideoUrl(bodyText);

      if ((command && command.type === "download") || detectedUrl) {
        return handleVideoDownload(detectedUrl, threadID, replyToMessageID, scopeLabel);
      }

      const activeMoodKey = moodStore.getMoodKey(threadID);

      try {
        // 4. Mood-aware Translation / Style Transfer (/tr <lang> <text>)
        if (command && command.type === "translate") {
          const sourceText = command.text || replyToText;
          if (!sourceText) {
            await sendTextReply(
              "অনুবাদ করার জন্য টেক্সট দিন অথবা কোনো মেসেজে রিপ্লাই দিয়ে লিখুন: `/tr en <টেক্সট>` বা `/tr bn <টেক্সট>`",
              threadID,
              replyToMessageID,
              scopeLabel
            );
            return { ok: false, threadID, isGroup: groupMsg, command: "translate", reason: "empty_text" };
          }

          const translateFn =
            typeof geminiService.translateInMood === "function"
              ? geminiService.translateInMood
              : (txt, lang, opts) =>
                  geminiService.generateReply(`Translate to ${lang}: ${txt}`, opts);

          const translatedReply = await translateFn(sourceText, command.targetLanguage, {
            moodKey: activeMoodKey,
            replyToText
          });
          await sendTextReply(translatedReply, threadID, replyToMessageID, scopeLabel);
          return {
            ok: true,
            threadID,
            isGroup: groupMsg,
            command: "translate",
            mood: activeMoodKey,
            reply: translatedReply
          };
        }

        // 5. Default Gemini reply in the thread's active mood
        const replyText = await geminiService.generateReply(bodyText, {
          replyToText,
          moodKey: activeMoodKey
        });
        await sendTextReply(replyText, threadID, replyToMessageID, scopeLabel);

        return { ok: true, threadID, isGroup: groupMsg, mood: activeMoodKey, reply: replyText };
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
