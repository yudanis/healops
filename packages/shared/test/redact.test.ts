import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { redactSecrets } from "../src";

describe("redactSecrets", () => {
  it("redacts secret keys recursively", () => {
    const redacted = redactSecrets({
      apiKey: "sk-live-secret",
      nested: {
        authorization: "Bearer token",
        password: "hunter2",
        safe: "visible",
      },
      entries: [{ token: "abc" }],
      plain: "ok",
    });

    assert.equal(redacted.apiKey, "[REDACTED]");
    assert.equal(redacted.nested.authorization, "[REDACTED]");
    assert.equal(redacted.nested.password, "[REDACTED]");
    assert.equal(redacted.nested.safe, "visible");
    assert.equal(redacted.entries[0]?.token, "[REDACTED]");
    assert.equal(redacted.plain, "ok");
  });

  it("handles circular references without throwing", () => {
    const circular: Record<string, unknown> = { name: "root" };
    circular.self = circular;

    const redacted = redactSecrets(circular);

    assert.equal(redacted.name, "root");
    assert.equal(redacted.self, "[Circular]");
  });

  it("leaves primitives unchanged", () => {
    assert.equal(redactSecrets("plain"), "plain");
    assert.equal(redactSecrets(42), 42);
    assert.equal(redactSecrets(null), null);
  });
});
