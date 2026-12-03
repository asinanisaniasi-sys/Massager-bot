const test = require("node:test");
const assert = require("node:assert/strict");

const { normalizeApi } = require("../includes/login/fcaAdapter");
const createListener = require("../includes/listen");

test("normalized sahu-fca api delivers personal inbox message through listener to sendMessage", async () => {
  const sent = [];
  let registeredCallback = null;

  const mockSahuFcaApi = {
    getCurrentUserID: () => "61596553023275",
    setOptions: () => {},
    getAppState: () => [{ key: "c_user", value: "61596553023275" }],
    listenMqtt(cb) {
      registeredCallback = cb;
      return { stopListening: () => {} };
    },
    sendMessage(body, threadID, cb, replyTo) {
      sent.push({ body, threadID, replyTo });
      if (typeof cb === "function") cb(null, { messageID: "mid_reply_1" });
      return Promise.resolve({ messageID: "mid_reply_1" });
    }
  };

  normalizeApi(mockSahuFcaApi);

  const handleEvent = createListener({
    api: mockSahuFcaApi,
    consoleLogger: { log: () => {} },
    logger: () => {},
    geminiService: {
      generateReply: async (text) => `হ্যালো! আপনার প্রশ্ন: ${text}`,
      getFallbackErrorMessage: () => "ত্রুটি"
    }
  });

  const handle = mockSahuFcaApi.listenMqtt((err, event) => {
    assert.equal(err, null);
    return handleEvent(event);
  });

  assert.equal(typeof handle.stopListening, "function");
  assert.equal(typeof registeredCallback, "function");

  await registeredCallback(null, {
    type: "message",
    senderID: "100011223344",
    threadID: "100011223344",
    messageID: "mid_in_1",
    body: "Hi",
    isGroup: false
  });

  await registeredCallback(null, {
    type: "message",
    senderID: "100011223344",
    threadID: "998877665544",
    messageID: "mid_grp_1",
    body: "Group hi",
    isGroup: true
  });

  assert.equal(sent.length, 2);
  assert.equal(sent[0].threadID, "100011223344");
  assert.equal(sent[0].body, "হ্যালো! আপনার প্রশ্ন: Hi");
  assert.equal(sent[1].threadID, "998877665544");
  assert.equal(sent[1].body, "হ্যালো! আপনার প্রশ্ন: Group hi");
});
