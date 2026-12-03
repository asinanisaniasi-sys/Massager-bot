const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, writeFileSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");

const {
  normalizeAppStateEntries,
  parseAppStateValue,
  validateAppState,
  hasSessionCookies,
  loadAppState
} = require("../includes/login/appState");

test("normalizes standard FCA appstate JSON array", () => {
  const input = [
    { key: "c_user", value: "1000123456", domain: ".facebook.com", path: "/" },
    { key: "xs", value: "abc%3Adef", domain: ".facebook.com", path: "/" }
  ];
  const normalized = normalizeAppStateEntries(input);
  assert.equal(normalized.length, 2);
  assert.equal(normalized[0].key, "c_user");
  assert.equal(validateAppState(normalized).valid, true);
  assert.deepEqual(hasSessionCookies(normalized), { ok: true, missing: [] });
});

test("normalizes Cookie-Editor style { name, value } export from Lemur Browser", () => {
  const input = [
    {
      name: "c_user",
      value: "1000999888",
      domain: ".facebook.com",
      path: "/",
      expirationDate: 1900000000,
      httpOnly: false,
      secure: true
    },
    {
      name: "xs",
      value: "token_val",
      domain: ".facebook.com",
      path: "/",
      httpOnly: true,
      secure: true
    }
  ];
  const normalized = normalizeAppStateEntries(input);
  assert.equal(normalized.length, 2);
  assert.equal(normalized[0].key, "c_user");
  assert.equal(normalized[0].expirationDate, 1900000000);
  assert.equal(hasSessionCookies(normalized).ok, true);
});

test("normalizes wrapper object { cookies: [...] } export", () => {
  const input = {
    url: "https://www.facebook.com",
    cookies: [
      { name: "c_user", value: "10001" },
      { name: "xs", value: "xyz" }
    ]
  };
  const parsed = parseAppStateValue(JSON.stringify(input));
  assert.ok(Array.isArray(parsed));
  assert.equal(parsed.length, 2);
  assert.equal(hasSessionCookies(parsed).ok, true);
});

test("parses base64-encoded appstate JSON from environment", () => {
  const raw = JSON.stringify([
    { key: "c_user", value: "10002" },
    { key: "xs", value: "secret_xs" }
  ]);
  const b64 = Buffer.from(raw, "utf8").toString("base64");
  const parsed = parseAppStateValue(b64);
  assert.ok(Array.isArray(parsed));
  assert.equal(parsed[0].key, "c_user");
  assert.equal(parsed[1].value, "secret_xs");
});

test("detects missing c_user or xs session cookies", () => {
  const incomplete = [{ key: "datr", value: "only_datr" }];
  const check = hasSessionCookies(incomplete);
  assert.equal(check.ok, false);
  assert.deepEqual(check.missing, ["c_user", "xs"]);

  const placeholder = [
    { key: "c_user", value: "REPLACE_WITH_YOUR_C_USER_COOKIE" },
    { key: "xs", value: "REPLACE_WITH_YOUR_XS_COOKIE" }
  ];
  const placeholderCheck = hasSessionCookies(placeholder);
  assert.equal(placeholderCheck.ok, false);
  assert.deepEqual(placeholderCheck.missing, ["c_user", "xs"]);
});

test("loads appstate JSON from disk file when APPSTATE env is unset", () => {
  const prevAppState = process.env.APPSTATE;
  const prevAppState2 = process.env.APP_STATE;
  const prevFb = process.env.FB_APPSTATE;
  const prevB64 = process.env.APPSTATE_BASE64;
  delete process.env.APPSTATE;
  delete process.env.APP_STATE;
  delete process.env.FB_APPSTATE;
  delete process.env.APPSTATE_BASE64;

  const dir = mkdtempSync(join(tmpdir(), "inbox-bot-test-"));
  const filePath = join(dir, "appstate.json");
  try {
    writeFileSync(
      filePath,
      JSON.stringify([
        { name: "c_user", value: "12345" },
        { name: "xs", value: "67890" }
      ]),
      "utf8"
    );
    const loaded = loadAppState(filePath);
    assert.equal(loaded.length, 2);
    assert.equal(loaded[0].key, "c_user");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    if (prevAppState !== undefined) process.env.APPSTATE = prevAppState;
    if (prevAppState2 !== undefined) process.env.APP_STATE = prevAppState2;
    if (prevFb !== undefined) process.env.FB_APPSTATE = prevFb;
    if (prevB64 !== undefined) process.env.APPSTATE_BASE64 = prevB64;
  }
});

test("rejects malformed or empty appstate", () => {
  assert.equal(validateAppState([]).valid, false);
  assert.equal(validateAppState("not-an-array").valid, false);
  assert.equal(parseAppStateValue("{invalid json"), null);
});
