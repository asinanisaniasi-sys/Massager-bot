const createInboxMessageHandler = require("./handle/handleInboxMessage");
const createGroupEventHandler = require("./handle/handleEvent");
const { createMoodStore } = require("./services/moods");

const EVENT_DEDUPE_TTL = 10 * 60 * 1000;
const EVENT_DEDUPE_MAX = 5000;

function getEventDedupeKey(event) {
  if (!event || !event.type) return null;

  switch (event.type) {
    case "message":
    case "message_reply":
    case "message_unsend":
      return event.messageID
        ? event.type + "|" + event.messageID
        : (event.offlineThreadingId ? event.type + "|otid|" + event.offlineThreadingId : null);

    case "message_reaction":
      return event.messageID
        ? [event.type, event.messageID, event.userID, event.reaction].join("|")
        : null;

    case "event":
      return event.logMessageId
        ? event.type + "|" + event.logMessageId
        : (event.messageID ? event.type + "|" + event.messageID : null);

    default:
      return null;
  }
}

module.exports = function createListener({
  api,
  geminiService,
  videoDownloader,
  moodStore = createMoodStore(),
  consoleLogger,
  logger,
  dedupeTtlMs = EVENT_DEDUPE_TTL,
  dedupeMaxSize = EVENT_DEDUPE_MAX,
  allowGroup,
  allowInbox,
  autoReact
} = {}) {
  const handleInboxMessage = createInboxMessageHandler({
    api,
    geminiService,
    videoDownloader,
    moodStore,
    consoleLogger,
    logger,
    allowGroup,
    allowInbox,
    autoReact
  });

  const handleGroupEvent = createGroupEventHandler({
    api,
    logger,
    allowGroup: allowGroup !== false
  });

  const processedEventIDs = new Map();
  let lastDedupeSweep = Date.now();

  function isDuplicateEvent(event) {
    const key = getEventDedupeKey(event);
    if (!key) return false;

    const now = Date.now();
    const seenAt = processedEventIDs.get(key);

    if (seenAt !== undefined && now - seenAt < dedupeTtlMs) {
      return true;
    }

    processedEventIDs.set(key, now);

    while (processedEventIDs.size > dedupeMaxSize) {
      const oldestKey = processedEventIDs.keys().next().value;
      processedEventIDs.delete(oldestKey);
    }

    if (now - lastDedupeSweep >= dedupeTtlMs) {
      for (const [entryKey, entrySeenAt] of processedEventIDs) {
        if (now - entrySeenAt >= dedupeTtlMs) {
          processedEventIDs.delete(entryKey);
        }
      }
      lastDedupeSweep = now;
    }

    return false;
  }

  return async function listenEvent(event) {
    if (!event || isDuplicateEvent(event)) {
      return { ignored: true, reason: "duplicate_event" };
    }

    switch (event.type) {
      case "message":
      case "message_reply":
        return handleInboxMessage({ event });

      case "event":
        return handleGroupEvent({ event });

      default:
        return { ignored: true, reason: "non_message_event" };
    }
  };
};

module.exports.getEventDedupeKey = getEventDedupeKey;
