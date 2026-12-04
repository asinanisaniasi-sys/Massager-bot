const test = require("node:test");
const assert = require("node:assert/strict");
const { writeFileSync, existsSync } = require("fs");
const { join } = require("path");
const { tmpdir } = require("os");

const createListener = require("../includes/listen");
const createInboxMessageHandler = require("../includes/handle/handleInboxMessage");
const createGroupEventHandler = require("../includes/handle/handleEvent");
const {
  createMoodStore,
  resolveMood,
  parseBotCommand,
  DEFAULT_WEBSITE_URL
} = require("../includes/services/moods");
const { buildSystemInstruction, translateInMood } = require("../includes/services/gemini");
const {
  isSafePublicUrl,
  extractSocialVideoUrl,
  downloadSocialVideo
} = require("../includes/services/videoDownloader");

const silentConsole = { log: () => {} };
const silentLogger = () => {};

function createFullMockApi(botUserID = "999999") {
  const sent = [];
  const reactions = [];
  return {
    sent,
    reactions,
    getCurrentUserID: () => botUserID,
    setMessageReaction(emoji, messageID, cb) {
      reactions.push({ emoji, messageID });
      if (typeof cb === "function") cb(null, { success: true });
      return Promise.resolve({ success: true });
    },
    sendMessage(payload, threadID, cb, replyToMessage) {
      if (payload && payload.attachment && typeof payload.attachment.destroy === "function") {
        payload.attachment.destroy();
      }
      sent.push({ payload, threadID, replyToMessage });
      if (typeof cb === "function") cb(null, { messageID: `sent_${sent.length}` });
      return Promise.resolve({ messageID: `sent_${sent.length}` });
    }
  };
}

test("welcomes group when bot is added for the first time with name, mood commands, and website", async () => {
  const api = createFullMockApi("61596553023275");
  const handleGroupEvent = createGroupEventHandler({
    api,
    logger: silentLogger,
    allowGroup: true
  });

  const res1 = await handleGroupEvent({
    event: {
      type: "event",
      threadID: "group_101",
      messageID: "ev_1",
      logMessageType: "log:subscribe",
      logMessageData: {
        addedParticipants: [{ userFbId: "61596553023275", fullName: "SAIDUL BOT" }]
      }
    }
  });

  assert.equal(res1.ok, true);
  assert.equal(res1.kind, "bot_added");
  assert.equal(api.sent.length, 1);
  const welcomeText = api.sent[0].payload.body;
  assert.match(welcomeText, /SAIDUL/);
  assert.match(welcomeText, /\/mood girlfriend/);
  assert.match(welcomeText, /https:\/\/rb\.gy\/2p9drc/);

  // Duplicate bot add event in same group session should not spam
  const res2 = await handleGroupEvent({
    event: {
      type: "event",
      threadID: "group_101",
      messageID: "ev_2",
      logMessageType: "log:subscribe",
      logMessageData: {
        addedParticipants: [{ userFbId: "61596553023275", fullName: "SAIDUL BOT" }]
      }
    }
  });
  assert.equal(res2.ignored, true);
  assert.equal(api.sent.length, 1);
});

test("sends welcome notice with mentions and website when new members enter group", async () => {
  const api = createFullMockApi("61596553023275");
  const listener = createListener({
    api,
    consoleLogger: silentConsole,
    logger: silentLogger,
    allowGroup: true,
    allowInbox: true
  });

  const res = await listener({
    type: "event",
    threadID: "group_202",
    messageID: "ev_join_1",
    logMessageType: "log:subscribe",
    logMessageData: {
      addedParticipants: [
        { userFbId: "1000223344", fullName: "Karim" },
        { userFbId: "1000556677", fullName: "Rahim" }
      ]
    }
  });

  assert.equal(res.ok, true);
  assert.equal(res.kind, "member_added");
  assert.equal(api.sent.length, 1);
  assert.match(api.sent[0].payload.body, /Karim, Rahim/);
  assert.match(api.sent[0].payload.body, /https:\/\/rb\.gy\/2p9drc/);
  assert.equal(api.sent[0].payload.mentions.length, 2);
  assert.equal(api.sent[0].payload.mentions[0].id, "1000223344");
});

test("replies to owner/identity queries with Saidul and website link", async () => {
  const api = createFullMockApi("999999");
  const handler = createInboxMessageHandler({
    api,
    consoleLogger: silentConsole,
    logger: silentLogger,
    geminiService: {
      generateReply: async () => "should not be called"
    }
  });

  const res = await handler({
    event: {
      type: "message",
      threadID: "group_1",
      senderID: "user_1",
      messageID: "m_owner_1",
      body: "তোমার মালিক কে?",
      isGroup: true
    }
  });

  assert.equal(res.ok, true);
  assert.equal(res.command, "owner");
  assert.equal(api.sent.length, 1);
  assert.match(api.sent[0].payload, /Saidul/);
  assert.match(api.sent[0].payload, new RegExp(DEFAULT_WEBSITE_URL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  // Auto-react also ran on incoming message
  assert.equal(api.reactions.length, 1);
  assert.equal(api.reactions[0].messageID, "m_owner_1");
});

test("supports custom moods per thread, auto-reacts with mood emoji, and translates in active mood", async () => {
  const api = createFullMockApi("999999");
  const moodStore = createMoodStore();
  const capturedCalls = [];

  const handler = createInboxMessageHandler({
    api,
    moodStore,
    consoleLogger: silentConsole,
    logger: silentLogger,
    geminiService: {
      generateReply: async (text, opts) => {
        capturedCalls.push({ kind: "reply", text, moodKey: opts.moodKey });
        return `[${opts.moodKey}] ${text}`;
      },
      translateInMood: async (text, targetLanguage, opts) => {
        capturedCalls.push({ kind: "translate", text, targetLanguage, moodKey: opts.moodKey });
        return `[${opts.moodKey}:${targetLanguage}] ${text}`;
      }
    }
  });

  // Switch thread mood to girlfriend
  const setRes = await handler({
    event: {
      type: "message",
      threadID: "grp_mood",
      senderID: "user_a",
      messageID: "m_mood_1",
      body: "/mood girlfriend",
      isGroup: true
    }
  });
  assert.equal(setRes.ok, true);
  assert.equal(setRes.mood, "girlfriend");
  assert.equal(moodStore.getMoodKey("grp_mood"), "girlfriend");

  // Translate in active girlfriend mood (reaction should be ❤️)
  const trRes = await handler({
    event: {
      type: "message",
      threadID: "grp_mood",
      senderID: "user_b",
      messageID: "m_tr_1",
      body: "/tr en আমি তোমাকে ভালোবাসি",
      isGroup: true
    }
  });
  assert.equal(trRes.ok, true);
  assert.equal(trRes.command, "translate");
  assert.equal(trRes.mood, "girlfriend");
  assert.equal(capturedCalls[0].kind, "translate");
  assert.equal(capturedCalls[0].targetLanguage, "en");
  assert.equal(capturedCalls[0].moodKey, "girlfriend");
  assert.equal(api.reactions[1].emoji, "❤️");

  // Switch to boyfriend mood via alias 'bf'
  const bfRes = await handler({
    event: {
      type: "message",
      threadID: "grp_mood",
      senderID: "user_c",
      messageID: "m_bf_1",
      body: "/mood bf",
      isGroup: true
    }
  });
  assert.equal(bfRes.mood, "boyfriend");
  assert.equal(resolveMood("gf").key, "girlfriend");
  assert.equal(parseBotCommand("মুড ফানি").arg, "ফানি");
});

test("buildSystemInstruction and translateInMood include active mood and bot identity", async () => {
  const sys = buildSystemInstruction({ moodKey: "girlfriend", isTranslation: true });
  assert.match(sys, /Saidul/);
  assert.match(sys, /https:\/\/rb\.gy\/2p9drc/);
  assert.match(sys, /Girlfriend Mood/);

  let capturedBody = null;
  const result = await translateInMood("কেমন আছো?", "English", {
    apiKey: "test-key",
    moodKey: "funny",
    fetchImpl: async (_url, init) => {
      capturedBody = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: "How are you, legend? 😂" }] } }]
        })
      };
    }
  });

  assert.equal(result, "How are you, legend? 😂");
  assert.match(capturedBody.system_instruction.parts[0].text, /Funny Mood/);
  assert.match(capturedBody.contents[0].parts[0].text, /English/);
});

test("videoDownloader validates public social URLs, blocks private SSRF, and sends stream with cleanup", async () => {
  assert.equal(isSafePublicUrl("http://127.0.0.1/video.mp4"), false);
  assert.equal(isSafePublicUrl("http://192.168.0.1/video.mp4"), false);
  assert.equal(isSafePublicUrl("https://www.tiktok.com/@user/video/12345"), true);
  assert.equal(
    extractSocialVideoUrl("এই ভিডিওটা নামাও https://vt.tiktok.com/ZSabc123/ এখনই"),
    "https://vt.tiktok.com/ZSabc123/"
  );

  const tmpVideoPath = join(tmpdir(), `mock-dl-${Date.now()}.mp4`);
  writeFileSync(tmpVideoPath, Buffer.from("fake-mp4-data"));
  let cleaned = false;

  const api = createFullMockApi("999999");
  const handler = createInboxMessageHandler({
    api,
    consoleLogger: silentConsole,
    logger: silentLogger,
    videoDownloader: {
      extractSocialVideoUrl,
      downloadSocialVideo: async (url) => {
        assert.equal(url, "https://www.tiktok.com/@demo/video/123456");
        return {
          filePath: tmpVideoPath,
          source: "tikwm",
          title: "Demo TikTok",
          cleanup: () => {
            cleaned = true;
            try {
              require("fs").unlinkSync(tmpVideoPath);
            } catch (_) {}
          }
        };
      }
    }
  });

  const res = await handler({
    event: {
      type: "message",
      threadID: "grp_dl",
      senderID: "user_dl",
      messageID: "m_dl_1",
      body: "https://www.tiktok.com/@demo/video/123456",
      isGroup: true
    }
  });

  assert.equal(res.ok, true);
  assert.equal(res.command, "download");
  assert.equal(api.sent.length, 1);
  assert.match(api.sent[0].payload.body, /Demo TikTok/);
  assert.ok(api.sent[0].payload.attachment);
  assert.equal(cleaned, true);
  assert.equal(existsSync(tmpVideoPath), false);
});

test("downloadSocialVideo uses TikWM JSON API and cleans up temp file", async () => {
  const downloaded = await downloadSocialVideo("https://www.tiktok.com/@user/video/999", {
    fetchImpl: async (url) => {
      if (url.startsWith("https://www.tikwm.com/api/")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              play: "https://cdn.example.com/video.mp4",
              title: "Sample Video"
            }
          })
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-length": "12" }),
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(Buffer.from("mp4-contents")));
            controller.close();
          }
        })
      };
    }
  });

  assert.equal(downloaded.source, "tikwm");
  assert.equal(downloaded.title, "Sample Video");
  assert.equal(existsSync(downloaded.filePath), true);
  downloaded.cleanup();
  assert.equal(existsSync(downloaded.filePath), false);
});
