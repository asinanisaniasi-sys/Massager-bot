const test = require("node:test");
const assert = require("node:assert/strict");

const {
  DEFAULT_MODEL,
  SYSTEM_INSTRUCTION,
  getGeminiModel,
  getFallbackErrorMessage,
  generateReply
} = require("../includes/services/gemini");

test("uses gemini-3.5-flash-lite as default model and allows env override", () => {
  const prev = process.env.GEMINI_MODEL;
  delete process.env.GEMINI_MODEL;
  try {
    assert.equal(DEFAULT_MODEL, "gemini-3.5-flash-lite");
    assert.equal(getGeminiModel(), "gemini-3.5-flash-lite");

    process.env.GEMINI_MODEL = "gemini-2.5-flash";
    assert.equal(getGeminiModel(), "gemini-2.5-flash");
  } finally {
    if (prev === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = prev;
  }
});

test("system instruction enforces Bengali response and uncertainty disclosure", () => {
  assert.match(SYSTEM_INSTRUCTION, /বাংলা/);
  assert.match(SYSTEM_INSTRUCTION, /নিশ্চিত না হলে/);
});

test("sends Gemini request with x-goog-api-key header and returns reply", async () => {
  const prevModel = process.env.GEMINI_MODEL;
  delete process.env.GEMINI_MODEL;

  let capturedUrl = null;
  let capturedOptions = null;
  const fakeFetch = async (url, options) => {
    capturedUrl = url;
    capturedOptions = options;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [{ text: "ঢাকা বাংলাদেশের রাজধানী।" }]
            }
          }
        ]
      })
    };
  };

  try {
    const reply = await generateReply("What is the capital of Bangladesh?", {
      apiKey: "AIzaFakeKeyForUnitTestsOnly1234567890",
      replyToText: "ভূগোল প্রশ্ন",
      fetchImpl: fakeFetch
    });

    assert.equal(reply, "ঢাকা বাংলাদেশের রাজধানী।");
    assert.equal(
      capturedUrl,
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent"
    );
    assert.equal(capturedOptions.headers["x-goog-api-key"], "AIzaFakeKeyForUnitTestsOnly1234567890");
    assert.equal(capturedUrl.includes("AIza"), false);

    const parsedBody = JSON.parse(capturedOptions.body);
    assert.ok(parsedBody.system_instruction.parts[0].text.startsWith(SYSTEM_INSTRUCTION));
    assert.match(parsedBody.contents[0].parts[0].text, /ভূগোল প্রশ্ন/);
    assert.match(parsedBody.contents[0].parts[0].text, /What is the capital of Bangladesh\?/);
  } finally {
    if (prevModel !== undefined) process.env.GEMINI_MODEL = prevModel;
  }
});

test("throws error when GEMINI_API_KEY is missing", async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    await assert.rejects(
      () => generateReply("হ্যালো", { fetchImpl: async () => ({}) }),
      /GEMINI_API_KEY/
    );
  } finally {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  }
});

test("throws error on non-OK API response or blocked output", async () => {
  await assert.rejects(
    () =>
      generateReply("test", {
        apiKey: "AIzaFakeKeyForUnitTestsOnly1234567890",
        fetchImpl: async () => ({
          ok: false,
          status: 404,
          json: async () => ({ error: { message: "Model not found" } })
        })
      }),
    /GEMINI_MODEL/
  );

  await assert.rejects(
    () =>
      generateReply("test", {
        apiKey: "AIzaFakeKeyForUnitTestsOnly1234567890",
        fetchImpl: async () => ({
          ok: false,
          status: 503,
          json: async () => ({ error: { message: "Service unavailable" } })
        })
      }),
    /503/
  );

  await assert.rejects(
    () =>
      generateReply("test", {
        apiKey: "AIzaFakeKeyForUnitTestsOnly1234567890",
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          json: async () => ({
            promptFeedback: { blockReason: "SAFETY" },
            candidates: []
          })
        })
      }),
    /blocked/i
  );
});

test("provides simple Bengali fallback error message", () => {
  const msg = getFallbackErrorMessage();
  assert.ok(msg.length > 0);
  assert.match(msg, /দুঃখিত/);
});
