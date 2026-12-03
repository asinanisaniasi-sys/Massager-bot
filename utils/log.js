const chalk = require("chalk");

let logName = "";
let logNickName = "";
let loaded = false;

const REDACTED = "[REDACTED]";

const COOKIE_KEYS = "c_user|xs|datr|fr|sb|wd|sid|presence|spin|m_pixel_ratio|noscript|oo|lu|usida|i_user|dpr";

const APPSTATE_MARKER = new RegExp('"(?:key|name)"\\s*:\\s*"(?:' + COOKIE_KEYS + ')"', "i");
const APPSTATE_VALUE = /"value"\s*:\s*"[^"]*"/gi;
const COOKIE_ASSIGNMENT = new RegExp("\\b(?:" + COOKIE_KEYS + ")\\s*=\\s*([^;\"'\\s,]+)", "gi");
const SECRET_KEY_VALUE = /\b(pass(?:word|wd)?|email|otpkey|otp|secret|token|access[_-]?token|refresh[_-]?token|api[_-]?key|x-goog-api-key|gemini[_-]?api[_-]?key|appstate|authorization|cookie|session[_-]?id|fb_dtsg|jazoest|lsd)\b(\s*['"]?\s*[:=]\s*)(['"]?)([^\s,"'}\];]+)\3/gi;
const AUTH_HEADER = /\b(bearer|basic)\s+[A-Za-z0-9._\-+/=]{8,}/gi;
const GOOGLE_API_KEY = /\bAIza[0-9A-Za-z_\-]{20,}\b/g;

function redactSecrets(input) {
  let text;
  if (typeof input === "string") {
    text = input;
  } else if (input === null || typeof input === "undefined") {
    return input;
  } else {
    try {
      text = String(input.message && input.stack ? input.stack : JSON.stringify(input));
    } catch (_) {
      try {
        text = String(input);
      } catch (_) {
        return "";
      }
    }
  }

  if (!text) return text;

  if (APPSTATE_MARKER.test(text)) {
    text = text.replace(APPSTATE_VALUE, '"value":"' + REDACTED + '"');
  }

  text = text.replace(GOOGLE_API_KEY, REDACTED);
  text = text.replace(COOKIE_ASSIGNMENT, (match) => match.split("=")[0] + "=" + REDACTED);
  text = text.replace(AUTH_HEADER, (match) => match.split(/\s+/)[0] + " " + REDACTED);
  text = text.replace(SECRET_KEY_VALUE, (match, key, sep, quote) => key + sep + (quote || "") + REDACTED + (quote || ""));

  if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.length >= 8) {
    text = text.split(process.env.GEMINI_API_KEY).join(REDACTED);
  }

  return text;
}

function randomColor() {
  let color = "";

  for (let i = 0; i < 3; i++) {
    const hex = Math.floor(Math.random() * 256).toString(16);
    color += hex.length === 1 ? "0" + hex : hex;
  }

  return "#" + color;
}

function log(message, type) {
  if (
    !loaded &&
    typeof message === "string" &&
    typeof type === "string" &&
    message.length > 0 &&
    type.length > 0 &&
    type !== "warn" &&
    type !== "error" &&
    !type.startsWith("[")
  ) {
    logName = message;
    logNickName = type;
    loaded = true;
    return log;
  }

  const text = redactSecrets(message);

  switch (type) {
    case "warn":
      console.log(chalk.bold.hex("#ffaa00").bold("» Warn « ") + text);
      break;

    case "error":
      console.log(chalk.bold.hex("#ff0000").bold("» Error « ") + text);
      break;

    default:
      console.log(chalk.bold.hex(randomColor()).bold((type || "LOG") + " » ") + text);
      break;
  }
}

log.loader = (message, type) => {
  const safeMessage = redactSecrets(message);

  switch (type) {
    case "warn":
      console.log(
        chalk.bold.hex(randomColor()).bold(" •─༅" + (logName || "INBOX BOT") + " ༅─• ") +
        chalk.bold.hex("#8B8878").bold(safeMessage)
      );
      break;

    case "error":
      console.log(
        chalk.bold.hex(randomColor()).bold(" •─༅" + (logName || "INBOX BOT") + " ༅─• ") +
        chalk.bold.hex("#ff4444").bold(safeMessage)
      );
      break;

    default:
      console.log(
        chalk.bold.hex(randomColor()).bold("∞∞" + (logNickName || "INBOX BOT") + " LOADED∞∞ ") +
        chalk.bold.hex(randomColor()).bold(safeMessage)
      );
      break;
  }
};

log.redactSecrets = redactSecrets;

module.exports = log;
