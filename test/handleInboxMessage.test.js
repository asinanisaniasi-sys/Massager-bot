const test = require("node:test");
const assert = require("node:assert/strict");

const createInboxMessageHandler = require("../includes/handle/handleInboxMessage");

function createMockApi(botUserID = "999999") {
  const sent = [];
  return {
    sent,
    getCurrentUserID: () => botUserID,
    sendMessage(body, threadID, cb, replyToMessage) {
      sent.push({ body, threadID, replyToMessage });
      if (typeof cb === "function") cb(null, { messageID: `sent_${sent.length}` });
      return Promise.resolve({ messageID: `sent_${sent.length}` });
    }
  };
}

const silentConsole = { log: () => {} };
const silentLogger = () => {};

test("replies to personal inbox text messages and passes reply context", async () => {
  const api = createMockApi("999999");
  const prompts = [];
  const handler = createInboxMessageHandler({
    api,
    consoleLogger: silentConsole,
    logger: silentLogger,
    geminiService: {
      generateReply: async (text, opts) => {
        prompts.push({ text, opts });
        return "এটি একটি বাংলা উত্তর।";
      },
      getFallbackErrorMessage: () => "ত্রুটি"
    }
  });

  const result = await handler({
    event: {
      type: "message_reply",
      threadID: "111222",
      senderID: "111222",
      messageID: "m_1",
      body: "Hello bot",
      isGroup: false,
      messageReply: { body: "আগের মেসেজ" }
    }
  });

  assert.equal(result.ok, true);
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].text, "Hello bot");
  assert.equal(prompts[0].opts.replyToText, "আগের মেসেজ");
  assert.equal(api.sent.length, 1);
  assert.equal(api.sent[0].threadID, "111222");
  assert.equal(api.sent[0].body, "এটি একটি বাংলা উত্তর।");
  assert.equal(api.sent[0].replyToMessage, "m_1");
});

test("replies to group messages by default when allowGroup is enabled", async () => {
  const api = createMockApi("999999");
  const prompts = [];
  const handler = createInboxMessageHandler({
    api,
    consoleLogger: silentConsole,
    logger: silentLogger,
    geminiService: {
      generateReply: async (text) => {
        prompts.push(text);
        return `গ্রুপ উত্তর: ${text}`;
      }
    }
  });

  const r1 = await handler({
    event: {
      type: "message",
      threadID: "888888888888",
      senderID: "111222",
      messageID: "g_1",
      body: "Hi group",
      isGroup: true
    }
  });

  const r2 = await handler({
    event: {
      type: "message",
      threadID: "777777777777",
      senderID: "111222",
      messageID: "g_2",
      body: "Hi 3-person group",
      isGroup: false,
      participantIDs: ["111222", "999999", "333444"]
    }
  });

  assert.equal(r1.ok, true);
  assert.equal(r1.isGroup, true);
  assert.equal(r2.ok, true);
  assert.equal(r2.isGroup, true);
  assert.deepEqual(prompts, ["Hi group", "Hi 3-person group"]);
  assert.equal(api.sent.length, 2);
  assert.equal(api.sent[0].threadID, "888888888888");
  assert.equal(api.sent[0].replyToMessage, "g_1");
  assert.equal(api.sent[1].threadID, "777777777777");
  assert.equal(api.sent[1].replyToMessage, "g_2");
});

test("ignores group messages when allowGroup is false and inbox when allowInbox is false", async () => {
  const api = createMockApi("999999");
  let geminiCalled = 0;
  const noGroupHandler = createInboxMessageHandler({
    api,
    consoleLogger: silentConsole,
    logger: silentLogger,
    allowGroup: false,
    geminiService: {
      generateReply: async () => {
        geminiCalled++;
        return "উত্তর";
      }
    }
  });

  const r1 = await noGroupHandler({
    event: {
      type: "message",
      threadID: "888888888888",
      senderID: "111222",
      messageID: "g_disabled_1",
      body: "Hi group",
      isGroup: true
    }
  });

  const noInboxHandler = createInboxMessageHandler({
    api,
    consoleLogger: silentConsole,
    logger: silentLogger,
    allowInbox: false,
    geminiService: {
      generateReply: async () => {
        geminiCalled++;
        return "উত্তর";
      }
    }
  });

  const r2 = await noInboxHandler({
    event: {
      type: "message",
      threadID: "111222",
      senderID: "111222",
      messageID: "i_disabled_1",
      body: "Hi inbox",
      isGroup: false
    }
  });

  assert.equal(r1.ignored, true);
  assert.equal(r1.reason, "group");
  assert.equal(r2.ignored, true);
  assert.equal(r2.reason, "inbox_disabled");
  assert.equal(geminiCalled, 0);
  assert.equal(api.sent.length, 0);
});

test("ignores self-sent messages, empty messages, and duplicate messages", async () => {
  const api = createMockApi("999999");
  let geminiCalled = 0;
  const handler = createInboxMessageHandler({
    api,
    consoleLogger: silentConsole,
    logger: silentLogger,
    geminiService: {
      generateReply: async (text) => {
        geminiCalled++;
        return `উত্তর: ${text}`;
      }
    }
  });

  // Self-sent message
  const selfRes = await handler({
    event: {
      type: "message",
      threadID: "111222",
      senderID: "999999",
      messageID: "m_self",
      body: "নিজের মেসেজ",
      isGroup: false
    }
  });
  assert.equal(selfRes.reason, "self");

  // Empty / whitespace / attachment-only messages
  const emptyRes1 = await handler({
    event: {
      type: "message",
      threadID: "111222",
      senderID: "111222",
      messageID: "m_empty1",
      body: "   \n  ",
      isGroup: false
    }
  });
  const emptyRes2 = await handler({
    event: {
      type: "message",
      threadID: "111222",
      senderID: "111222",
      messageID: "m_empty2",
      body: "",
      attachments: [{ type: "photo" }],
      isGroup: false
    }
  });
  assert.equal(emptyRes1.reason, "empty");
  assert.equal(emptyRes2.reason, "empty");

  // Duplicate messageID
  const first = await handler({
    event: {
      type: "message",
      threadID: "111222",
      senderID: "111222",
      messageID: "m_dup",
      body: "প্রশ্ন ১",
      isGroup: false
    }
  });
  const dup = await handler({
    event: {
      type: "message",
      threadID: "111222",
      senderID: "111222",
      messageID: "m_dup",
      body: "প্রশ্ন ১",
      isGroup: false
    }
  });

  assert.equal(first.ok, true);
  assert.equal(dup.ignored, true);
  assert.equal(dup.reason, "duplicate");
  assert.equal(geminiCalled, 1);
  assert.equal(api.sent.length, 1);
});

test("processes messages in the same inbox sequentially in arrival order", async () => {
  const api = createMockApi("999999");
  const timeline = [];

  const handler = createInboxMessageHandler({
    api,
    consoleLogger: silentConsole,
    logger: silentLogger,
    geminiService: {
      generateReply: async (text) => {
        timeline.push(`start:${text}`);
        const delay = text === "first" ? 60 : 5;
        await new Promise((r) => setTimeout(r, delay));
        timeline.push(`end:${text}`);
        return `reply:${text}`;
      }
    }
  });

  const p1 = handler({
    event: {
      type: "message",
      threadID: "user_A",
      senderID: "user_A",
      messageID: "m1",
      body: "first",
      isGroup: false
    }
  });

  const p2 = handler({
    event: {
      type: "message",
      threadID: "user_A",
      senderID: "user_A",
      messageID: "m2",
      body: "second",
      isGroup: false
    }
  });

  // Different inbox should not wait for user_A
  const p3 = handler({
    event: {
      type: "message",
      threadID: "user_B",
      senderID: "user_B",
      messageID: "m3",
      body: "other_inbox",
      isGroup: false
    }
  });

  await Promise.all([p1, p2, p3]);

  assert.deepEqual(
    api.sent.filter((m) => m.threadID === "user_A").map((m) => m.body),
    ["reply:first", "reply:second"]
  );
  assert.ok(timeline.indexOf("end:first") < timeline.indexOf("start:second"));
  assert.ok(timeline.indexOf("end:other_inbox") < timeline.indexOf("end:first"));
});

test("sends simple Bengali error message when Gemini API fails and keeps queue healthy", async () => {
  const api = createMockApi("999999");
  const errors = [];
  let callCount = 0;

  const handler = createInboxMessageHandler({
    api,
    consoleLogger: silentConsole,
    logger: (msg, type) => errors.push({ msg, type }),
    geminiService: {
      generateReply: async () => {
        callCount++;
        if (callCount === 1) {
          throw new Error("Upstream Gemini timeout");
        }
        return "পরের উত্তর সফল হয়েছে।";
      },
      getFallbackErrorMessage: () =>
        "দুঃখিত, এই মুহূর্তে উত্তর তৈরি করতে সমস্যা হচ্ছে। অনুগ্রহ করে একটু পরে আবার চেষ্টা করুন।"
    }
  });

  const r1 = await handler({
    event: {
      type: "message",
      threadID: "user_C",
      senderID: "user_C",
      messageID: "m_fail",
      body: "প্রশ্ন ১",
      isGroup: false
    }
  });

  const r2 = await handler({
    event: {
      type: "message",
      threadID: "user_C",
      senderID: "user_C",
      messageID: "m_ok",
      body: "প্রশ্ন ২",
      isGroup: false
    }
  });

  assert.equal(r1.ok, false);
  assert.equal(r1.errorSent, true);
  assert.equal(r2.ok, true);
  assert.equal(api.sent.length, 2);
  assert.match(api.sent[0].body, /দুঃখিত/);
  assert.equal(api.sent[1].body, "পরের উত্তর সফল হয়েছে।");
  assert.equal(errors.filter((e) => e.type === "error").length, 1);
  assert.equal(errors.filter((e) => e.type === "[ REPLY ]").length, 1);
});

test("splits overly long responses into sequential chunks", async () => {
  const api = createMockApi("999999");
  const longText = `${"বাংলা বাক্য। ".repeat(180)}\n\n${"দ্বিতীয় অংশ। ".repeat(120)}`;

  const handler = createInboxMessageHandler({
    api,
    consoleLogger: silentConsole,
    logger: silentLogger,
    geminiService: {
      generateReply: async () => longText
    }
  });

  const res = await handler({
    event: {
      type: "message",
      threadID: "user_D",
      senderID: "user_D",
      messageID: "m_long",
      body: "বিস্তারিত বলো",
      isGroup: false
    }
  });

  assert.equal(res.ok, true);
  assert.ok(api.sent.length >= 2);
  assert.equal(api.sent[0].replyToMessage, "m_long");
  assert.equal(api.sent[1].replyToMessage, undefined);
});
