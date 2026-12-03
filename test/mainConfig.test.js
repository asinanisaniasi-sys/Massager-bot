const EventEmitter = require("node:events");
const test = require("node:test");
const assert = require("node:assert/strict");

const { loadConfig, validateStartupConfig, attachMqttDiagnostics, logStartupDiagnostics } = require("../Main");

test("loadConfig loads defaults from config.example.json when config.json is absent", () => {
  const cfg = loadConfig();
  assert.equal(cfg.GEMINI.defaultModel, "gemini-3.5-flash-lite");
  assert.equal(cfg.FCAOption.selfListen, false);
});

test("validateStartupConfig fails safely when GEMINI_API_KEY is missing", () => {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevExitCode = process.exitCode;
  delete process.env.GEMINI_API_KEY;
  try {
    const ok = validateStartupConfig();
    assert.equal(ok, false);
  } finally {
    process.exitCode = prevExitCode;
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  }
});

test("attachMqttDiagnostics logs topic and delta classes without leaking message bodies", () => {
  const socket = new EventEmitter();
  const api = { ctx: { mqttClient: socket } };
  const logs = [];
  const logFn = (msg, tag) => logs.push({ msg, tag });

  assert.equal(attachMqttDiagnostics(api, logFn), true);
  assert.equal(attachMqttDiagnostics(api, logFn), false);

  socket.emit("/t_ms", Buffer.from(JSON.stringify({ deltas: [{ class: "NewMessage", body: "secret-text" }] })));
  // Note: EventEmitter 'message' carries (topic, payload)
  socket.emit("message", "/t_ms", Buffer.from(JSON.stringify({ deltas: [{ class: "NewMessage", body: "secret-text" }] })));
  socket.emit("message", "/ls_resp", Buffer.from("encrypted-payload"));
  socket.emit("message", "/orca_presence", Buffer.from("{}"));

  assert.equal(logs.length, 2);
  assert.equal(logs[0].tag, "[ MQTT RAW ]");
  assert.match(logs[0].msg, /topic=\/t_ms, deltas=\[NewMessage\]/);
  assert.equal(logs[0].msg.includes("secret-text"), false);
  assert.match(logs[1].msg, /topic=\/ls_resp, bytes=17/);
  assert.equal(logs[1].msg.includes("encrypted-payload"), false);
});

test("logStartupDiagnostics logs non-sensitive connection and thread request counts", async () => {
  const logs = [];
  const api = {
    ctx: {
      _listeningActive: true,
      lastSeqId: "12345",
      mqttClient: { connected: true }
    },
    async getThreadList(limit, timestamp, tags) {
      if (tags.includes("INBOX")) {
        return [{ threadID: "t1", unreadCount: 2, snippet: "private-msg" }];
      }
      if (tags.includes("PENDING")) {
        return [{ threadID: "p1" }, { threadID: "p2" }];
      }
      return [];
    }
  };

  await logStartupDiagnostics(api, (msg, tag) => logs.push({ msg, tag }));

  assert.equal(logs.length, 1);
  assert.equal(logs[0].tag, "[ STATUS ]");
  assert.match(
    logs[0].msg,
    /listeningActive=true, hasSeqId=true, mqttConnected=true, inbox=1 \(unread=1\), messageRequests=2/
  );
  assert.equal(logs[0].msg.includes("private-msg"), false);
});
