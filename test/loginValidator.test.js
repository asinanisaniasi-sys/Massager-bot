const test = require("node:test");
const assert = require("node:assert/strict");

const { classifyError, isFatal, isTransient, validateSession } = require("../includes/login/loginValidator");
const { normalizeApi } = require("../includes/login/fcaAdapter");

test("classifies fatal vs transient login errors correctly", () => {
  assert.equal(classifyError(new Error("Account checkpoint required")), "FATAL");
  assert.equal(isFatal(new Error("Session expired or invalid cookies")), true);

  assert.equal(classifyError(new Error("ECONNRESET during MQTT handshake")), "TRANSIENT");
  assert.equal(isTransient(new Error("ETIMEDOUT connecting to broker")), true);
});

test("validateSession checks getCurrentUserID", async () => {
  const valid = await validateSession({ getCurrentUserID: () => "1000123456" });
  assert.deepEqual(valid, { ok: true, userID: "1000123456" });

  const invalid = await validateSession({ getCurrentUserID: () => "" });
  assert.equal(invalid.ok, false);
});

test("normalizeApi adds safe shims when optional methods are missing", () => {
  let called = false;
  const legacyApi = {
    listen(cb) {
      called = true;
      cb(null, { type: "message" });
      return () => {};
    }
  };

  const normalized = normalizeApi(legacyApi);
  assert.equal(typeof normalized.listenMqtt, "function");
  assert.equal(typeof normalized.setOptions, "function");
  assert.equal(typeof normalized.getAppState, "function");

  const handle = normalized.listenMqtt(() => {});
  assert.equal(called, true);
  assert.equal(typeof handle.stopListening, "function");
});
