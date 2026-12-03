try {
  require("dotenv").config({ quiet: true });
} catch (_) {
  try {
    require("dotenv").config();
  } catch (_) {}
}

const { existsSync } = require("fs");
const { getGeminiApiKey, getGeminiModel } = require("../includes/services/gemini");
const {
  getAppStatePath,
  loadAppState,
  loadAppStateFromEnv,
  hasSessionCookies
} = require("../includes/login/appState");

let hasErrors = false;

console.log("=== Saidul Messenger Inbox Bot Doctor ===");

const nodeMajor = Number(process.versions.node.split(".")[0]);
if (nodeMajor === 22) {
  console.log(`[OK] Node.js version: v${process.versions.node}`);
} else {
  console.log(`[WARN] Node.js v${process.versions.node} detected (recommended: v22.x).`);
}

const apiKey = getGeminiApiKey();
if (apiKey) {
  console.log("[OK] GEMINI_API_KEY is configured (value hidden).");
} else {
  console.log("[FAIL] GEMINI_API_KEY is missing. Set it in .env or environment variables.");
  hasErrors = true;
}

console.log(`[INFO] Active Gemini model: ${getGeminiModel()}`);

const envAppState = loadAppStateFromEnv();
const appStatePath = getAppStatePath();

try {
  const appState = loadAppState(appStatePath);
  const cookies = hasSessionCookies(appState);
  const source = envAppState ? "environment variable" : appStatePath;
  if (cookies.ok) {
    console.log(`[OK] AppState loaded from ${source} (${appState.length} cookies; c_user and xs present).`);
  } else {
    console.log(`[FAIL] AppState loaded from ${source}, but missing/placeholder session cookies: ${cookies.missing.join(", ")}`);
    hasErrors = true;
  }
} catch (err) {
  if (!existsSync(appStatePath) && !envAppState) {
    console.log(`[FAIL] AppState not found at ${appStatePath} and APPSTATE env var is empty.`);
  } else {
    console.log(`[FAIL] AppState check failed: ${err.message}`);
  }
  hasErrors = true;
}

if (hasErrors) {
  process.exitCode = 1;
} else {
  console.log("[READY] All local configuration checks passed.");
}
