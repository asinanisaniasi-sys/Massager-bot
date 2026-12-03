const {
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  chmodSync,
  unlinkSync,
  copyFileSync
} = require("fs");
const { resolve, join } = require("path");
const logger = require("../../utils/log");

const REQUIRED_COOKIES = ["c_user", "xs"];

function errorText(err) {
  const redact = require("../../utils/log").redactSecrets;
  let text = "";
  if (!err) return "";
  if (typeof err === "string") text = err;
  else if (err.message) text = err.message;
  else if (err.error) text = String(err.error);
  else {
    try {
      text = JSON.stringify(err);
    } catch {
      text = String(err);
    }
  }
  try {
    return redact ? redact(text) : text;
  } catch (_) {
    return text;
  }
}

function getAppStatePath() {
  const envPath = process.env.APPSTATE_PATH;
  if (envPath && String(envPath).trim()) return resolve(String(envPath).trim());
  const name = (global.config && global.config.APPSTATEPATH) || "appstate.json";
  const root = (global.client && global.client.mainPath) || process.cwd();
  return resolve(join(root, name));
}

/**
 * Normalizes FCA-compatible cookie arrays exported from Lemur Browser extensions
 * (e.g., C3C FBState, Cookie-Editor, EditThisCookie, J2Team Cookies).
 */
function normalizeAppStateEntries(input) {
  let list = input;
  if (list && !Array.isArray(list) && typeof list === "object") {
    if (Array.isArray(list.cookies)) {
      list = list.cookies;
    } else if (Array.isArray(list.appState)) {
      list = list.appState;
    }
  }

  if (!Array.isArray(list)) return null;

  const normalized = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const key = String(item.key || item.name || "").trim();
    if (!key) continue;
    if (item.value === undefined || item.value === null) continue;

    const cookie = { ...item, key };
    if (!cookie.value && cookie.value !== "") {
      cookie.value = "";
    } else {
      cookie.value = String(cookie.value);
    }
    if (!cookie.domain) cookie.domain = ".facebook.com";
    if (!cookie.path) cookie.path = "/";
    normalized.push(cookie);
  }

  return normalized;
}

function parseAppStateValue(raw) {
  if (!raw) return null;
  if (Array.isArray(raw) || (typeof raw === "object" && raw !== null)) {
    const normalized = normalizeAppStateEntries(raw);
    const check = validateAppState(normalized);
    return check.valid ? normalized : null;
  }

  const text = String(raw).trim();
  if (!text) return null;

  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch (_) {
    try {
      const decoded = Buffer.from(text, "base64").toString("utf8");
      parsed = JSON.parse(decoded);
    } catch (_) {
      parsed = null;
    }
  }

  if (parsed !== null) {
    parsed = normalizeAppStateEntries(parsed);
  }

  if (!Array.isArray(parsed)) {
    if (!text.includes("=")) return null;
    parsed = text
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((pair) => {
        const idx = pair.indexOf("=");
        if (idx <= 0) return null;
        const key = pair.slice(0, idx).trim();
        const value = pair.slice(idx + 1).trim();
        if (!key) return null;
        return { key, value, domain: ".facebook.com", path: "/", secure: true };
      })
      .filter(Boolean);
    if (!parsed.length) return null;
  }

  const check = validateAppState(parsed);
  return check.valid ? parsed : null;
}

function loadAppStateFromEnv() {
  const raw =
    process.env.APPSTATE ||
    process.env.APP_STATE ||
    process.env.FB_APPSTATE ||
    process.env.APPSTATE_BASE64;
  return parseAppStateValue(raw);
}

function validateAppState(appState) {
  if (!Array.isArray(appState)) {
    return { valid: false, reason: "AppState must be an array of cookies" };
  }
  if (appState.length === 0) {
    return { valid: false, reason: "AppState is empty" };
  }
  for (const cookie of appState) {
    if (!cookie || typeof cookie !== "object") {
      return { valid: false, reason: "AppState contains a malformed cookie entry" };
    }
    const key = cookie.key || cookie.name;
    if (!key || typeof key !== "string" || !key.trim()) {
      return { valid: false, reason: "AppState cookie entry missing key/name" };
    }
    if (cookie.value === undefined || cookie.value === null) {
      return { valid: false, reason: `AppState cookie "${key}" missing value` };
    }
  }
  return { valid: true };
}

function hasSessionCookies(appState) {
  if (!Array.isArray(appState)) {
    return { ok: false, missing: REQUIRED_COOKIES.slice() };
  }
  const cookieMap = new Map();
  for (const c of appState) {
    if (!c) continue;
    const key = String(c.key || c.name || "").trim();
    const val = c.value === undefined || c.value === null ? "" : String(c.value).trim();
    if (key) cookieMap.set(key, val);
  }
  const missing = REQUIRED_COOKIES.filter((k) => {
    const val = cookieMap.get(k);
    return !val || /^REPLACE_WITH_/i.test(val);
  });
  return { ok: missing.length === 0, missing };
}

function loadAppState(filePath, fallback) {
  if (fallback) {
    const normalizedFallback = normalizeAppStateEntries(fallback);
    const check = validateAppState(normalizedFallback);
    if (check.valid) return normalizedFallback;
    logger(`Passed AppState invalid (${check.reason}); falling back to env/file.`, "[ LOGIN ]");
  }

  const fromEnv = loadAppStateFromEnv();
  if (fromEnv) return fromEnv;

  const resolved = resolve(filePath || "");
  if (!resolved || !existsSync(resolved)) {
    throw new Error(
      `AppState file not found: ${resolved || "(no path)"}. Export FCA-compatible appstate JSON to that file or set the APPSTATE environment variable.`
    );
  }

  let parsedRaw;
  try {
    parsedRaw = JSON.parse(readFileSync(resolved, "utf8"));
  } catch (e) {
    throw new Error(`AppState file is malformed JSON: ${errorText(e)}`);
  }

  const normalized = normalizeAppStateEntries(parsedRaw);
  const check = validateAppState(normalized);
  if (!check.valid) {
    throw new Error(`AppState invalid: ${check.reason}`);
  }
  return normalized;
}

function backupAppState(filePath) {
  const resolved = resolve(filePath);
  if (!existsSync(resolved)) return false;
  try {
    copyFileSync(resolved, `${resolved}.bak`);
    return true;
  } catch (e) {
    logger(`AppState backup failed: ${errorText(e)}`, "warn");
    return false;
  }
}

function saveAppState(filePath, appState, options = {}) {
  const normalized = normalizeAppStateEntries(appState);
  if (!normalized || normalized.length === 0) {
    return false;
  }
  const check = validateAppState(normalized);
  if (!check.valid) {
    logger(`Refusing to save invalid AppState (${check.reason}).`, "warn");
    return false;
  }

  const resolved = resolve(filePath);
  const { backup = true } = options;
  if (backup) backupAppState(resolved);

  const tmp = `${resolved}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(normalized, null, "\t"), {
      encoding: "utf8",
      mode: 0o600
    });
    renameSync(tmp, resolved);
  } catch (e) {
    try {
      unlinkSync(tmp);
    } catch (_) {}
    logger(`AppState save failed: ${errorText(e)}`, "warn");
    return false;
  }

  try {
    chmodSync(resolved, 0o600);
  } catch (_) {}
  return true;
}

module.exports = {
  REQUIRED_COOKIES,
  errorText,
  normalizeAppStateEntries,
  parseAppStateValue,
  loadAppStateFromEnv,
  getAppStatePath,
  validateAppState,
  hasSessionCookies,
  loadAppState,
  saveAppState,
  backupAppState
};
