const { MOODS, resolveMood, getBotInfo } = require("./moods");

const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_ERROR_MESSAGE =
  "দুঃখিত, এই মুহূর্তে উত্তর তৈরি করতে সমস্যা হচ্ছে। অনুগ্রহ করে একটু পরে আবার চেষ্টা করুন।";

const SYSTEM_INSTRUCTION = [
  "তুমি একজন সহায়ক, ভদ্র ও নির্ভরযোগ্য Facebook Messenger সহকারী।",
  "নিয়মাবলি:",
  "১. ব্যবহারকারী যে ভাষাতেই প্রশ্ন করুক (বাংলা, ইংরেজি, বাংলিশ বা অন্য যেকোনো ভাষা), তুমি সবসময় প্রাঞ্জল ও সহজ বাংলায় উত্তর দেবে।",
  "২. কোনো তথ্য সম্পর্কে তুমি নিশ্চিত না হলে, তথ্য অসম্পূর্ণ হলে বা উত্তর জানা না থাকলে কখনো অনুমান করে ভুল তথ্য দেবে না; স্পষ্টভাবে বাংলায় জানাবে যে বিষয়টি সম্পর্কে তুমি নিশ্চিত নও।",
  "৩. উত্তর স্পষ্ট, প্রাসঙ্গিক ও Messenger ইনবক্সে পড়ার উপযোগী রাখবে।"
].join("\n");

function buildSystemInstruction({ moodKey = "normal", isTranslation = false } = {}) {
  const mood = resolveMood(moodKey) || MOODS.normal;
  const { botName, ownerName, website } = getBotInfo();

  const lines = [
    SYSTEM_INSTRUCTION,
    `৪. বটের পরিচয়: তোমার নাম ${botName}, তোমার ওনার/নির্মাতা হলেন ${ownerName}, এবং ওয়েবসাইট হলো ${website} । কেউ তোমার বা তোমার ওনার/মালিক সম্পর্কে জানতে চাইলে এই পরিচয় স্পষ্টভাবে বাংলায় দেবে।`,
    `৫. সক্রিয় মুড (${mood.label}): ${mood.instruction}`
  ];

  if (isTranslation) {
    lines.push(
      `৬. অনুবাদ/ট্রান্সফার নিয়ম: ব্যবহারকারীর দেওয়া টেক্সটটি কাঙ্ক্ষিত ভাষায় অনুবাদ বা ট্রান্সফার করবে এবং সেটি অবশ্যই বর্তমান "${mood.label}" মুডের ভঙ্গি, আবেগ ও স্টাইল বজায় রেখে করবে। মূল অনুবাদটির পাশাপাশি ছোট পরিচিতি/ব্যাখ্যা বাংলায় দেবে।`
    );
  } else {
    lines.push(
      `৬. যদি ব্যবহারকারী কোনো লেখা অনুবাদ (translate) বা ট্রান্সফার করতে চায়, তাহলে অবশ্যই বর্তমান "${mood.label}" মুডের ভঙ্গি ও আবেগ বজায় রেখে অনুবাদ/ট্রান্সফার করবে।`
    );
  }

  return lines.join("\n");
}

function getGeminiModel(overrideModel) {
  const envModel = process.env.GEMINI_MODEL && String(process.env.GEMINI_MODEL).trim();
  if (envModel) return envModel;
  if (overrideModel && String(overrideModel).trim()) return String(overrideModel).trim();
  const cfgModel =
    global.config &&
    global.config.GEMINI &&
    global.config.GEMINI.defaultModel &&
    String(global.config.GEMINI.defaultModel).trim();
  return cfgModel || DEFAULT_MODEL;
}

function getGeminiApiKey(overrideKey) {
  if (overrideKey && String(overrideKey).trim()) return String(overrideKey).trim();
  const envKey = process.env.GEMINI_API_KEY && String(process.env.GEMINI_API_KEY).trim();
  return envKey || "";
}

function getTimeoutMs(overrideTimeout) {
  if (Number.isFinite(overrideTimeout) && overrideTimeout > 0) return overrideTimeout;
  const envTimeout = Number(process.env.GEMINI_TIMEOUT_MS);
  if (Number.isFinite(envTimeout) && envTimeout > 0) return envTimeout;
  const cfgTimeout = global.config && global.config.GEMINI && Number(global.config.GEMINI.timeoutMs);
  if (Number.isFinite(cfgTimeout) && cfgTimeout > 0) return cfgTimeout;
  return DEFAULT_TIMEOUT_MS;
}

function getFallbackErrorMessage() {
  const cfgMessage =
    global.config &&
    global.config.GEMINI &&
    global.config.GEMINI.errorMessage &&
    String(global.config.GEMINI.errorMessage).trim();
  return cfgMessage || DEFAULT_ERROR_MESSAGE;
}

function buildUserPrompt(question, replyToText) {
  const cleanQuestion = String(question || "").trim();
  const cleanReply = String(replyToText || "").trim();
  if (cleanReply) {
    return `পূর্ববর্তী বার্তার প্রসঙ্গ:\n"${cleanReply}"\n\nব্যবহারকারীর প্রশ্ন:\n${cleanQuestion}`;
  }
  return cleanQuestion;
}

function extractCandidateText(payload) {
  if (!payload || typeof payload !== "object") return "";
  const candidates = Array.isArray(payload.candidates) ? payload.candidates : [];
  for (const candidate of candidates) {
    const parts = candidate && candidate.content && Array.isArray(candidate.content.parts)
      ? candidate.content.parts
      : [];
    const text = parts
      .map((part) => (part && typeof part.text === "string" ? part.text : ""))
      .join("")
      .trim();
    if (text) return text;
  }
  return "";
}

async function generateReply(question, options = {}) {
  const cleanQuestion = String(question || "").trim();
  if (!cleanQuestion) {
    throw new Error("Question text is empty.");
  }

  const apiKey = getGeminiApiKey(options.apiKey);
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY environment variable is not set.");
  }

  const model = getGeminiModel(options.model);
  const timeoutMs = getTimeoutMs(options.timeoutMs);
  const fetchImpl = options.fetchImpl || global.fetch;

  if (typeof fetchImpl !== "function") {
    throw new Error("Global fetch is not available in this Node.js runtime.");
  }

  const endpoint =
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const temperature =
    Number.isFinite(options.temperature)
      ? options.temperature
      : (global.config &&
          global.config.GEMINI &&
          Number.isFinite(global.config.GEMINI.temperature)
          ? global.config.GEMINI.temperature
          : 0.4);

  const systemInstructionText =
    options.systemInstruction ||
    buildSystemInstruction({
      moodKey: options.moodKey || "normal",
      isTranslation: Boolean(options.isTranslation)
    });

  const requestBody = {
    system_instruction: {
      parts: [{ text: systemInstructionText }]
    },
    contents: [
      {
        role: "user",
        parts: [{ text: buildUserPrompt(cleanQuestion, options.replyToText) }]
      }
    ],
    generationConfig: {
      temperature
    }
  };

  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey
      },
      body: JSON.stringify(requestBody),
      signal: typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(timeoutMs)
        : undefined
    });
  } catch (err) {
    throw new Error(`Gemini request failed: ${err && err.message ? err.message : String(err)}`);
  }

  let data = null;
  try {
    data = await response.json();
  } catch (_) {
    data = null;
  }

  if (!response.ok) {
    const apiErrMsg =
      data && data.error && data.error.message
        ? data.error.message
        : `HTTP ${response.status}`;
    const hint =
      response.status === 404
        ? ` (Hint: Set GEMINI_MODEL to an available model ID such as gemini-2.5-flash or gemini-2.5-flash-lite if '${model}' is unavailable for your API key)`
        : "";
    throw new Error(`Gemini API error (${response.status}): ${apiErrMsg}${hint}`);
  }

  if (data && data.promptFeedback && data.promptFeedback.blockReason) {
    throw new Error(`Gemini response blocked: ${data.promptFeedback.blockReason}`);
  }

  const replyText = extractCandidateText(data);
  if (!replyText) {
    throw new Error("Gemini API returned an empty response.");
  }

  return replyText;
}

async function translateInMood(text, targetLanguage = "bn", options = {}) {
  const cleanText = String(text || "").trim();
  if (!cleanText) {
    throw new Error("Translation text is empty.");
  }

  const mood = resolveMood(options.moodKey || "normal") || MOODS.normal;
  const target = String(targetLanguage || "bn").trim() || "bn";
  const prompt = [
    `নিচের লেখাটি "${target}" ভাষায় অনুবাদ ও স্টাইল-ট্রান্সফার করো।`,
    `অবশ্যই বর্তমান "${mood.label}" মুডের টোন ও অনুভূতি ধরে রেখে অনুবাদ করবে।`,
    `লেখা: ${cleanText}`
  ].join("\n");

  return generateReply(prompt, {
    ...options,
    moodKey: mood.key,
    isTranslation: true
  });
}

module.exports = {
  DEFAULT_MODEL,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_ERROR_MESSAGE,
  SYSTEM_INSTRUCTION,
  buildSystemInstruction,
  getGeminiModel,
  getGeminiApiKey,
  getFallbackErrorMessage,
  buildUserPrompt,
  extractCandidateText,
  generateReply,
  translateInMood
};
