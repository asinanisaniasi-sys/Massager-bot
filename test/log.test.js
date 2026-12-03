const test = require("node:test");
const assert = require("node:assert/strict");

const { redactSecrets } = require("../utils/log");

test("redacts Gemini API keys, Facebook appstate cookies, and auth headers", () => {
  const sampleGeminiKey = "AIzaSyD1234567890ABCDEFGHIJKLMNOPQRST";
  const sampleCookieJson = JSON.stringify([
    { key: "c_user", value: "1000123456789" },
    { key: "xs", value: "superSecretSessionValue" }
  ]);

  const output1 = redactSecrets(`Request failed with key ${sampleGeminiKey}`);
  assert.equal(output1.includes(sampleGeminiKey), false);
  assert.match(output1, /\[REDACTED\]/);

  const output2 = redactSecrets(`AppState: ${sampleCookieJson}`);
  assert.equal(output2.includes("1000123456789"), false);
  assert.equal(output2.includes("superSecretSessionValue"), false);
  assert.match(output2, /\[REDACTED\]/);

  const output3 = redactSecrets("Cookie header: c_user=1000123; xs=secret_xs_token; Authorization: Bearer mySecretToken12345");
  assert.equal(output3.includes("1000123"), false);
  assert.equal(output3.includes("secret_xs_token"), false);
  assert.equal(output3.includes("mySecretToken12345"), false);
});
