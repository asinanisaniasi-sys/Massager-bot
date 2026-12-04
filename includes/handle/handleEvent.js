const {
  getBotInfo,
  buildBotAddedWelcomeMessage,
  buildMemberJoinWelcomeMessage
} = require("../services/moods");
const defaultLogger = require("../../utils/log");

function sendMessageAsync(api, message, threadID) {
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
      const maybePromise = api.sendMessage(message, threadID, finish);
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

function normalizeAddedParticipants(event) {
  const rawList =
    event &&
    event.logMessageData &&
    Array.isArray(event.logMessageData.addedParticipants)
      ? event.logMessageData.addedParticipants
      : [];

  return rawList
    .map((p) => {
      if (!p || typeof p !== "object") return null;
      const id = p.userFbId || p.id || p.userID || p.fbid;
      const name = p.fullName || p.name || p.firstName || "";
      return {
        id: id ? String(id) : "",
        name: String(name || "").trim()
      };
    })
    .filter((p) => p && (p.id || p.name));
}

function createGroupEventHandler({
  api,
  logger = defaultLogger,
  allowGroup = true
} = {}) {
  const welcomedBotGroups = new Set();

  return async function handleGroupEvent({ event }) {
    if (!event || event.type !== "event") {
      return { ignored: true, reason: "not_event" };
    }

    if (event.logMessageType !== "log:subscribe") {
      return { ignored: true, reason: "unsupported_event_type" };
    }

    if (!allowGroup) {
      return { ignored: true, reason: "group_disabled" };
    }

    const threadID = event.threadID ? String(event.threadID) : "";
    if (!threadID) {
      return { ignored: true, reason: "no_thread" };
    }

    let botUserID = "";
    try {
      if (api && typeof api.getCurrentUserID === "function") {
        const id = api.getCurrentUserID();
        if (id) botUserID = String(id);
      }
    } catch (_) {}

    const added = normalizeAddedParticipants(event);
    if (added.length === 0) {
      return { ignored: true, reason: "no_added_participants" };
    }

    const botAdded = Boolean(
      botUserID && added.some((participant) => participant.id === botUserID)
    );
    const botInfo = getBotInfo();

    if (botAdded) {
      const firstTimeInSession = !welcomedBotGroups.has(threadID);
      welcomedBotGroups.add(threadID);
      if (!firstTimeInSession) {
        return { ignored: true, reason: "bot_already_welcomed" };
      }

      const welcomeBody = buildBotAddedWelcomeMessage(botInfo);
      try {
        await sendMessageAsync(api, { body: welcomeBody }, threadID);
        if (typeof logger === "function") {
          logger(`Bot welcome message sent to new group ${threadID}.`, "[ WELCOME ]");
        }
        return { ok: true, kind: "bot_added", threadID };
      } catch (err) {
        if (typeof logger === "function") {
          logger(
            `Failed to send bot welcome to ${threadID}: ${err && err.message ? err.message : err}`,
            "error"
          );
        }
        return { ok: false, kind: "bot_added", threadID };
      }
    }

    const members = added.filter((p) => !botUserID || p.id !== botUserID);
    if (members.length === 0) {
      return { ignored: true, reason: "only_bot" };
    }

    const displayNames = members.map((m, idx) => m.name || `নতুন সদস্য ${idx + 1}`);
    const body = buildMemberJoinWelcomeMessage(displayNames, botInfo);
    const mentions = members
      .map((m, idx) =>
        m.id
          ? {
              tag: displayNames[idx],
              id: m.id
            }
          : null
      )
      .filter(Boolean);

    const payload = mentions.length > 0 ? { body, mentions } : { body };

    try {
      await sendMessageAsync(api, payload, threadID);
      if (typeof logger === "function") {
        logger(
          `Member join welcome sent in group ${threadID} (${displayNames.length} member(s)).`,
          "[ WELCOME ]"
        );
      }
      return { ok: true, kind: "member_added", threadID, count: displayNames.length };
    } catch (err) {
      if (typeof logger === "function") {
        logger(
          `Failed to send member welcome in ${threadID}: ${err && err.message ? err.message : err}`,
          "error"
        );
      }
      return { ok: false, kind: "member_added", threadID };
    }
  };
}

module.exports = createGroupEventHandler;
module.exports.normalizeAddedParticipants = normalizeAddedParticipants;
