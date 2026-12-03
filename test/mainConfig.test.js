const test = require("node:test");
const assert = require("node:assert/strict");

const { loadConfig, validateStartupConfig } = require("../Main");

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
