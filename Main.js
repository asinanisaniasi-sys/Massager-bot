const { existsSync, readFileSync } = require("fs");
const { resolve } = require("path");
const chalk = require("chalk");

try {
  require("dotenv").config({ quiet: true });
} catch (_) {
  try {
    require("dotenv").config();
  } catch (_) {}
}

const logName = "SAIDUL-INBOX-BOT";
const logNickName = "SAIDUL INBOX BOT";
const logger = require("./utils/log")(logName, logNickName);
const consoleLogger = require("./utils/console");
const login = require("./includes/login/login");
const createListener = require("./includes/listen");
const { getGeminiModel, getGeminiApiKey } = require("./includes/services/gemini");
const { getAppStatePath, loadAppStateFromEnv } = require("./includes/login/appState");

consoleLogger.init(logNickName);

function loadConfig() {
  const localConfigPath = resolve(process.cwd(), "config.json");
  const exampleConfigPath = resolve(process.cwd(), "config.example.json");

  let base = {};
  if (existsSync(exampleConfigPath)) {
    try {
      base = JSON.parse(readFileSync(exampleConfigPath, "utf8"));
    } catch (_) {}
  }

  if (existsSync(localConfigPath)) {
    try {
      const local = JSON.parse(readFileSync(localConfigPath, "utf8"));
      return {
        ...base,
        ...local,
        GEMINI: { ...(base.GEMINI || {}), ...(local.GEMINI || {}) },
        FCAOption: { ...(base.FCAOption || {}), ...(local.FCAOption || {}) },
        Login: { ...(base.Login || {}), ...(local.Login || {}) }
      };
    } catch (err) {
      logger("Failed to parse config.json, using defaults: " + err.message, "warn");
    }
  }

  return base;
}

global.client = {
  mainPath: process.cwd(),
  api: null
};
global.config = loadConfig();
global.handleListen = null;

function validateStartupConfig() {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    logger("GEMINI_API_KEY environment variable is missing. Set it in .env or GitHub Secrets.", "error");
    process.exitCode = 1;
    return false;
  }

  const appStateFromEnv = loadAppStateFromEnv();
  const appStatePath = getAppStatePath();
  if (!appStateFromEnv && !existsSync(appStatePath)) {
    logger(
      `Facebook appstate not found at ${appStatePath} and APPSTATE env var is empty. Export FCA-compatible appstate JSON from Lemur Browser extension first.`,
      "error"
    );
    process.exitCode = 1;
    return false;
  }

  return true;
}

const diagnosedSockets = new WeakSet();

function attachMqttDiagnostics(api, logFn) {
  const client = api && api.ctx && api.ctx.mqttClient;
  if (!client || typeof client.on !== "function" || diagnosedSockets.has(client)) {
    return false;
  }

  diagnosedSockets.add(client);
  client.on("message", (topic, message) => {
    try {
      if (
        topic === "/thread_typing" ||
        topic === "/orca_typing_notifications" ||
        topic === "/orca_presence"
      ) {
        return;
      }

      const raw = Buffer.isBuffer(message) ? message.toString("utf8") : String(message || "");
      if (topic === "/t_ms") {
        let parsed = null;
        try {
          parsed = JSON.parse(raw);
        } catch (_) {}

        if (parsed && Array.isArray(parsed.deltas) && parsed.deltas.length > 0) {
          const classes = parsed.deltas.map((d) => (d && d.class) || "unknown").join(",");
          logFn(`topic=/t_ms, deltas=[${classes}]`, "[ MQTT RAW ]");
        }
        return;
      }

      logFn(`topic=${topic}, bytes=${Buffer.byteLength(raw, "utf8")}`, "[ MQTT RAW ]");
    } catch (_) {}
  });
  return true;
}

async function logStartupDiagnostics(api, logFn) {
  const ctx = api && api.ctx;
  const mqttConnected = Boolean(ctx && ctx.mqttClient && ctx.mqttClient.connected);
  const hasSeqId = Boolean(ctx && ctx.lastSeqId);
  const listeningActive = Boolean(ctx && ctx._listeningActive);

  let inboxSummary = "unavailable";
  let pendingSummary = "unavailable";

  if (api && typeof api.getThreadList === "function") {
    try {
      const inbox = await api.getThreadList(5, null, ["INBOX"]);
      if (Array.isArray(inbox)) {
        const unread = inbox.filter((t) => Number(t && t.unreadCount) > 0).length;
        inboxSummary = `${inbox.length} (unread=${unread})`;
      }
    } catch (err) {
      inboxSummary = `err(${err && err.message ? err.message : "failed"})`;
    }

    try {
      const pending = await api.getThreadList(5, null, ["PENDING"]);
      if (Array.isArray(pending)) {
        pendingSummary = String(pending.length);
      }
    } catch (err) {
      pendingSummary = `err(${err && err.message ? err.message : "failed"})`;
    }
  }

  logFn(
    `listeningActive=${listeningActive}, hasSeqId=${hasSeqId}, mqttConnected=${mqttConnected}, inbox=${inboxSummary}, messageRequests=${pendingSummary}`,
    "[ STATUS ]"
  );
}

function parseBooleanEnv(envName, fallback) {
  const raw = process.env[envName];
  if (typeof raw === "string" && raw.trim() !== "") {
    const normalized = raw.trim().toLowerCase();
    if (["true", "1", "yes", "on"].includes(normalized)) return true;
    if (["false", "0", "no", "off"].includes(normalized)) return false;
  }
  return fallback;
}

function getChatModeFlags(cfg = global.config || {}) {
  const configInbox = typeof cfg.allowInbox === "boolean" ? cfg.allowInbox : true;
  const configGroup = typeof cfg.allowGroup === "boolean" ? cfg.allowGroup : true;
  const configReact = typeof cfg.autoReact === "boolean" ? cfg.autoReact : true;
  return {
    allowInbox: parseBooleanEnv("ALLOW_INBOX", configInbox),
    allowGroup: parseBooleanEnv("ALLOW_GROUP", configGroup),
    autoReact: parseBooleanEnv("AUTO_REACT", configReact)
  };
}

function startBot() {
  console.log(
    chalk.cyan.bold("\n=== Saidul Messenger Inbox & Group Bot (sahu-fca + Gemini) ===\n")
  );

  if (!validateStartupConfig()) {
    return;
  }

  logger.loader(`Using Gemini model: ${getGeminiModel()}`);

  login({}, (err, api) => {
    if (err) {
      logger("Login initialization error: " + logger.redactSecrets(err), "error");
      process.exitCode = 1;
      return;
    }

    global.client.api = api;

    const currentUserID =
      typeof api.getCurrentUserID === "function" ? api.getCurrentUserID() : "Unknown";
    const { allowInbox, allowGroup, autoReact } = getChatModeFlags(global.config);
    logger.loader(`Messenger connected (Bot User ID: ${currentUserID})`);
    logger.loader(
      `Chat modes -> Inbox: ${allowInbox ? "ON" : "OFF"}, Group: ${allowGroup ? "ON" : "OFF"}, AutoReact: ${autoReact ? "ON" : "OFF"} (self, duplicate, and empty messages are ignored)`
    );

    const handleEvent = createListener({
      api,
      consoleLogger,
      logger,
      allowInbox,
      allowGroup,
      autoReact
    });

    const diagAttachTimer = setInterval(() => {
      if (attachMqttDiagnostics(api, logger)) {
        clearInterval(diagAttachTimer);
      }
    }, 2000);
    if (typeof diagAttachTimer.unref === "function") diagAttachTimer.unref();

    const startupDiagTimer = setTimeout(() => {
      logStartupDiagnostics(api, logger).catch(() => {});
    }, 10000);
    if (typeof startupDiagTimer.unref === "function") startupDiagTimer.unref();

    api.listenMqtt((listenErr, event) => {
      attachMqttDiagnostics(api, logger);

      if (listenErr) {
        logger("MQTT listen error: " + logger.redactSecrets(listenErr), "error");
        return;
      }
      if (!event) return;

      if (event.type === "ready") {
        logger.loader("MQTT stream ready and listening for inbox and group messages.");
        return;
      }

      if (event.type !== "typ" && event.type !== "presence") {
        logger(
          `Incoming event: type=${event.type || "unknown"}, isGroup=${Boolean(event.isGroup)}, hasBody=${Boolean(event.body && String(event.body).trim())}`,
          "[ MQTT ]"
        );
      }

      Promise.resolve(handleEvent(event))
        .then((res) => {
          if (
            res &&
            res.ignored &&
            (event.type === "message" || event.type === "message_reply")
          ) {
            logger(
              `Skipped incoming ${event.type} (reason=${res.reason}, isGroup=${Boolean(event.isGroup)}, hasBody=${Boolean(event.body && String(event.body).trim())})`,
              "[ FILTER ]"
            );
          }
        })
        .catch((handlerErr) => {
          logger("Event handler error: " + logger.redactSecrets(handlerErr), "error");
        });
    });
  });
}

process.on("unhandledRejection", (reason) => {
  logger("Unhandled rejection: " + logger.redactSecrets(reason), "error");
});

process.on("uncaughtException", (err) => {
  logger("Uncaught exception: " + logger.redactSecrets(err), "error");
});

if (require.main === module) {
  startBot();
}

module.exports = {
  loadConfig,
  validateStartupConfig,
  attachMqttDiagnostics,
  logStartupDiagnostics,
  getChatModeFlags,
  startBot
};
