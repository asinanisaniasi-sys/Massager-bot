const test = require("node:test");
const assert = require("node:assert/strict");

const createListener = require("../includes/listen");

test("listener deduplicates events and ignores non-message events", async () => {
  const sent = [];
  const api = {
    getCurrentUserID: () => "999",
    sendMessage(body, threadID, cb, replyTo) {
      sent.push({ body, threadID, replyTo });
      if (cb) cb(null, { messageID: "s1" });
    }
  };

  let geminiCalls = 0;
  const listen = createListener({
    api,
    consoleLogger: { log: () => {} },
    logger: () => {},
    geminiService: {
      generateReply: async (q) => {
        geminiCalls++;
        return `উত্তর: ${q}`;
      },
      getFallbackErrorMessage: () => "ত্রুটি"
    }
  });

  const reactionRes = await listen({
    type: "message_reaction",
    messageID: "m1",
    userID: "111",
    reaction: "👍"
  });
  assert.equal(reactionRes.ignored, true);

  const msg = {
    type: "message",
    threadID: "111",
    senderID: "111",
    messageID: "m2",
    body: "কেমন আছো?",
    isGroup: false
  };

  const first = await listen(msg);
  const duplicate = await listen(msg);

  assert.equal(first.ok, true);
  assert.equal(duplicate.ignored, true);
  assert.equal(duplicate.reason, "duplicate_event");
  assert.equal(geminiCalls, 1);
  assert.equal(sent.length, 1);
});
