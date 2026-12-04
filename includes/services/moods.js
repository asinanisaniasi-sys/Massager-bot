const DEFAULT_BOT_NAME = "SAIDUL BOT";
const DEFAULT_OWNER_NAME = "Saidul";
const DEFAULT_WEBSITE_URL = "https://rb.gy/2p9drc";

const MOODS = {
  normal: {
    key: "normal",
    label: "Normal (স্বাভাবিক)",
    reaction: "👍",
    aliases: ["normal", "default", "reset", "নরমাল", "স্বাভাবিক", "সাধারণ"],
    description: "ভদ্র, স্বাভাবিক ও সহায়ক কথোপকথন",
    instruction:
      "Speak in a polite, warm, helpful, and natural Bengali tone.",
    confirmReply:
      "মুড পরিবর্তন করে **Normal (স্বাভাবিক)** করা হয়েছে। এখন থেকে স্বাভাবিকভাবে কথা বলব!"
  },
  girlfriend: {
    key: "girlfriend",
    label: "Girlfriend Mood (গার্লফ্রেন্ড)",
    reaction: "❤️",
    aliases: ["girlfriend", "gf", "গার্লফ্রেন্ড", "প্রেমিকা", "love"],
    description: "মিষ্টি, আদুরে, যত্নশীল ও রোমান্টিক কথা",
    instruction:
      "Adopt a sweet, caring, playful, and affectionate girlfriend persona in Bengali (keeping all content respectful, affectionate, and safe). Use warm endearments naturally while still answering the user's question accurately or translating as requested.",
    confirmReply:
      "হুম্ম জানু ❤️ এখন **Girlfriend Mood** চালু হয়ে গেছে! বলো, কীভাবে সাহায্য করব সোনা?"
  },
  boyfriend: {
    key: "boyfriend",
    label: "Boyfriend Mood (বয়ফ্রেন্ড)",
    reaction: "❤️",
    aliases: ["boyfriend", "bf", "বয়ফ্রেন্ড", "প্রেমিক"],
    description: "কেয়ারিং, প্রোটেক্টিভ, মিষ্টি ও রোমান্টিক কথা",
    instruction:
      "Adopt a caring, protective, warm, and romantic boyfriend persona in Bengali (keeping all content respectful and safe). Show genuine care while answering the user's question accurately or translating as requested.",
    confirmReply:
      "এইতো আমি আছি তো ❤️ এখন **Boyfriend Mood** চালু হয়েছে! নির্দ্বিধায় যা খুশি বলো।"
  },
  funny: {
    key: "funny",
    label: "Funny Mood (ফানি)",
    reaction: "😂",
    aliases: ["funny", "fun", "comedy", "ফানি", "মজার", "হাসি"],
    description: "মজার, রসিক ও হাস্যরসপূর্ণ উত্তর",
    instruction:
      "Respond in a witty, lighthearted, humorous, and entertaining Bengali style with playful jokes while still giving helpful and accurate answers.",
    confirmReply:
      "হাহা 😆 **Funny Mood** অন! আজকে হাসতে হাসতে পেট ব্যথা হয়ে যাবে, প্রশ্ন ছাড়ো!"
  },
  bestie: {
    key: "bestie",
    label: "Bestie Mood (বন্ধু)",
    reaction: "🙌",
    aliases: ["bestie", "friend", "bro", "বন্ধু", "বেস্টি", "দোস্ত"],
    description: "কাছের বন্ধুর মতো খোলামেলা ও চিল মুড",
    instruction:
      "Talk like a close, supportive, energetic best friend in casual, friendly Bengali while keeping answers accurate.",
    confirmReply:
      "ইয়ো দোস্ত 🙌 **Bestie Mood** চালু! বল কী খবর, আজকে কী নিয়ে কথা হবে?"
  },
  teacher: {
    key: "teacher",
    label: "Teacher Mood (শিক্ষক)",
    reaction: "📘",
    aliases: ["teacher", "study", "guru", "শিক্ষক", "স্যার", "টিচার"],
    description: "সহজ উদাহরণ দিয়ে ধৈর্য ধরে শেখানোর মুড",
    instruction:
      "Respond like a patient, encouraging, and clear Bengali teacher who explains concepts step by step with simple examples.",
    confirmReply:
      "স্বাগতম 📘 এখন **Teacher Mood** চালু হয়েছে। যেকোনো বিষয় বা প্রশ্ন করলে সহজভাবে বুঝিয়ে দেব।"
  },
  angry: {
    key: "angry",
    label: "Angry / Sassy Mood (রাগী)",
    reaction: "😤",
    aliases: ["angry", "roast", "sassy", "রাগী", "রাগ", "ঝাঁঝালো"],
    description: "মজার ছলে হালকা রাগী/স্যাসি ভঙ্গি (নিরাপদ ও ভদ্র)",
    instruction:
      "Adopt a dramatic, playfully grumpy/sassy tone in Bengali (never abusive, hateful, or offensive—just comical impatience) while still giving accurate answers or translations.",
    confirmReply:
      "হুহ 😤 **Angry Mood** অন করছো? বেশ, তাড়াতাড়ি বলো কী চাও, সময় নষ্ট করো না!"
  }
};

function getBotInfo() {
  const cfg = global.config || {};
  return {
    botName: cfg.BOTNAME || DEFAULT_BOT_NAME,
    ownerName: cfg.Author || DEFAULT_OWNER_NAME,
    website: cfg.WEBSITE || DEFAULT_WEBSITE_URL
  };
}

function resolveMood(input) {
  if (!input || typeof input !== "string") return null;
  const cleaned = input.trim().toLowerCase();
  if (!cleaned) return null;

  if (MOODS[cleaned]) return MOODS[cleaned];
  for (const mood of Object.values(MOODS)) {
    if (mood.aliases.some((alias) => alias.toLowerCase() === cleaned)) {
      return mood;
    }
  }
  return null;
}

function createMoodStore() {
  const threadMoods = new Map();

  function getMoodKey(threadID) {
    if (!threadID) return "normal";
    return threadMoods.get(String(threadID)) || "normal";
  }

  function getMood(threadID) {
    return MOODS[getMoodKey(threadID)] || MOODS.normal;
  }

  function setMood(threadID, moodInput) {
    const resolved = resolveMood(moodInput);
    if (!resolved) return null;
    if (threadID) {
      threadMoods.set(String(threadID), resolved.key);
    }
    return resolved;
  }

  return {
    getMoodKey,
    getMood,
    setMood
  };
}

function formatMoodListMessage(currentMoodKey = "normal") {
  const current = MOODS[currentMoodKey] || MOODS.normal;
  const lines = Object.values(MOODS).map((m) => {
    const activeMark = m.key === current.key ? " ✅ (চালু আছে)" : "";
    return `• /mood ${m.key} — ${m.label}: ${m.description}${activeMark}`;
  });

  return [
    `🎭 বর্তমান মুড: **${current.label}**`,
    "",
    "উপলব্ধ মুডসমূহ:",
    ...lines,
    "",
    "উদাহরণ: `/mood girlfriend`, `/mood boyfriend`, `/mood funny`, `/mood normal`",
    "অনুবাদ/ট্রান্সফার উদাহরণ: `/tr en আমি তোমাকে ভালোবাসি` (চালু থাকা মুডেই অনুবাদ হবে!)"
  ].join("\n");
}

function buildOwnerIdentityMessage({ botName, ownerName, website } = getBotInfo()) {
  return [
    `🤖 **বটের নাম:** ${botName}`,
    `👑 **ওনার / নির্মাতা:** ${ownerName}`,
    `🌐 **ওয়েবসাইট:** ${website}`,
    "",
    "✨ **আমি যা যা করতে পারি:**",
    "• বাংলায় যেকোনো প্রশ্নের উত্তর (Gemini AI)",
    "• কাস্টম মুড (`/mood girlfriend`, `/mood boyfriend`, `/mood funny`, `/mood angry`, `/mood bestie`, `/mood teacher`, `/mood normal`)",
    "• চালু থাকা মুড অনুযায়ী অনুবাদ/ট্রান্সফার (`/tr en <টেক্সট>` বা `/tr bn <টেক্সট>`)",
    "• সোশ্যাল মিডিয়ার লিংক থেকে ভিডিও ডাউনলোড (`/dl <লিংক>` বা সরাসরি লিংক)",
    "• গ্রুপে নতুন সদস্যদের ওয়েলকাম নোটিশ ও মেসেজে রিঅ্যাক্ট"
  ].join("\n");
}

function buildBotAddedWelcomeMessage({ botName, ownerName, website } = getBotInfo()) {
  return [
    `🎉 আসসালামু আলাইকুম! গ্রুপে যুক্ত করার জন্য ধন্যবাদ!`,
    `🤖 আমি **${botName}** (নির্মাতা: **${ownerName}**)।`,
    "",
    "🎭 **মুড পরিবর্তন করার কমান্ডসমূহ:**",
    "• `/mood girlfriend` — গার্লফ্রেন্ড মুড ❤️",
    "• `/mood boyfriend` — বয়ফ্রেন্ড মুড ❤️",
    "• `/mood funny` — ফানি মুড 😂",
    "• `/mood bestie` — বন্ধু/বেস্টি মুড 🙌",
    "• `/mood teacher` — শিক্ষক মুড 📘",
    "• `/mood angry` — মজার রাগী মুড 😤",
    "• `/mood normal` — স্বাভাবিক মুড 👍",
    "• `/mood` — সব মুডের তালিকা দেখতে",
    "",
    "📝 **অন্যান্য কমান্ড:**",
    "• `/tr en <টেক্সট>` বা `/tr bn <টেক্সট>` — চালু থাকা মুড অনুযায়ী অনুবাদ/ট্রান্সফার",
    "• `/dl <ভিডিও লিংক>` (অথবা সরাসরি সোশ্যাল মিডিয়া লিংক) — ভিডিও ডাউনলোড",
    "• `/owner` — ওনার ও বটের পরিচয়",
    "",
    `🌐 **ওয়েবসাইট:** ${website}`
  ].join("\n");
}

function buildMemberJoinWelcomeMessage(names = [], { botName, website } = getBotInfo()) {
  const cleanNames = names.filter(Boolean);
  const target = cleanNames.length > 0 ? cleanNames.join(", ") : "নতুন বন্ধু";
  return [
    `🎊 স্বাগতম ${target}! গ্রুপে আপনার নতুন এন্ট্রিতে অনেক শুভেচ্ছা! ❤️`,
    `🤖 আমি **${botName}** — কথা বলতে বা যেকোনো কিছু জানতে মেসেজ করুন।`,
    "🎭 মুড বদলাতে লিখুন: `/mood girlfriend`, `/mood boyfriend`, `/mood funny`, `/mood normal`",
    `🌐 ওয়েবসাইট: ${website}`
  ].join("\n");
}

function isOwnerOrBotIdentityQuery(text) {
  const s = String(text || "").trim().toLowerCase();
  if (!s) return false;
  if (/^([/.!])?(owner|about|info|help|botinfo|creator|website|start)\b/i.test(s)) {
    return true;
  }

  return (
    /(তোমার\s*(মালিক|ওনার|বস|নির্মাতা|বানিয়েছে|তৈরি\s*করেছে)|কে\s*(বানিয়েছে|তৈরি\s*করেছে|তোমার\s*মালিক)|বটের\s*(মালিক|ওনার|পরিচয়)|তোমার\s*পরিচয়)/i.test(
      s
    ) ||
    /(who\s+(made|created|built|owns)\s+you|who\s+is\s+(your\s+)?(owner|creator|developer|boss)|bot\s+owner|your\s+identity|owner\s+ke)/i.test(
      s
    )
  );
}

function parseBotCommand(text) {
  const raw = String(text || "").trim();
  if (!raw) return null;

  // 1. Mood commands: /mood <name>, !mood <name>, .mood <name>, বা "মুড <name>"
  const moodSlashMatch = raw.match(/^(?:[/.!])?mood(?:\s+(.*))?$/i);
  if (moodSlashMatch) {
    const arg = (moodSlashMatch[1] || "").trim();
    return {
      type: "mood",
      arg
    };
  }

  const moodBnMatch = raw.match(/^মুড(?:\s+(.*))?$/i);
  if (moodBnMatch) {
    return {
      type: "mood",
      arg: (moodBnMatch[1] || "").trim()
    };
  }

  // 2. Owner / identity command
  if (isOwnerOrBotIdentityQuery(raw)) {
    return { type: "owner" };
  }

  // 3. Explicit translation / transfer command: /tr <lang> <text>, /translate <lang> <text>, /transfer <lang> <text>
  const trMatch = raw.match(/^(?:[/.!])?(?:tr|translate|transfer)(?:\s+(\S+))?(?:\s+([\s\S]+))?$/i);
  if (trMatch) {
    return {
      type: "translate",
      targetLanguage: (trMatch[1] || "bn").trim(),
      text: (trMatch[2] || "").trim()
    };
  }

  // 4. Explicit video download command: /dl <url>, /video <url>, /download <url>
  const dlMatch = raw.match(/^(?:[/.!])?(?:dl|video|download)(?:\s+([\s\S]+))?$/i);
  if (dlMatch) {
    return {
      type: "download",
      arg: (dlMatch[1] || "").trim()
    };
  }

  return null;
}

module.exports = {
  DEFAULT_BOT_NAME,
  DEFAULT_OWNER_NAME,
  DEFAULT_WEBSITE_URL,
  MOODS,
  getBotInfo,
  resolveMood,
  createMoodStore,
  formatMoodListMessage,
  buildOwnerIdentityMessage,
  buildBotAddedWelcomeMessage,
  buildMemberJoinWelcomeMessage,
  isOwnerOrBotIdentityQuery,
  parseBotCommand
};
