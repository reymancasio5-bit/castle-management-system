import assert from "node:assert/strict";
import test from "node:test";
import { providerFailure } from "../src/lib/server/ai-failure";

test("specific OpenAI credit and spending errors take precedence over a generic quota type", () => {
  for (const [code, expected] of [
    ["credit_balance_exhausted", "AI_CREDITS"],
    ["organization_spend_limit_exceeded", "AI_USAGE_LIMIT"],
    ["project_spend_limit_exceeded", "AI_USAGE_LIMIT"],
    ["api_key_spend_limit_exceeded", "AI_USAGE_LIMIT"],
    ["insufficient_quota", "AI_QUOTA"],
  ]) {
    const error = providerFailure(429, { code, type: "insufficient_quota" });
    assert.equal(error.code, expected);
    assert.equal(error.status, 503);
  }
});

test("OpenAI failures never echo untrusted values or invalidate Castle sign in", () => {
  for (const [status, expected] of [
    [401, "AI_AUTH_FAILED"], [403, "AI_ACCESS_DENIED"], [429, "AI_RATE_LIMIT"],
    [400, "AI_REQUEST_REJECTED"], [504, "AI_TIMEOUT"], [500, "AI_UNAVAILABLE"],
  ] as const) {
    const error = providerFailure(status, { code: "private-code", message: "private-message", type: "private-type" });
    assert.equal(error.code, expected);
    assert.doesNotMatch(error.message, /private/);
    assert(![401, 403].includes(error.status));
  }
});
