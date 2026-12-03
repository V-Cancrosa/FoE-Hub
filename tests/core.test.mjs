import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { hubBase, presenceKeyFrom, storedString, pick } from "../scripts/core.mjs";

test("hub address loses trailing slashes and spaces", () => {
  assert.equal(hubBase(" https://hub.example.dev/// "), "https://hub.example.dev");
  assert.equal(hubBase(null), "");
});

test("presence key is HMAC-SHA256(key, 'obecnosc') in hex", async () => {
  const want = createHmac("sha256", "secret").update("obecnosc").digest("hex");
  assert.equal(await presenceKeyFrom("secret"), want);
});

test("stored settings are read from JSON text", () => {
  assert.equal(storedString("\"https://a.dev\""), "https://a.dev");
  assert.equal(storedString("plain"), "plain");
  assert.equal(storedString("5"), "");
  assert.equal(storedString(undefined), "");
});

test("pick keeps listed keys", () => {
  assert.deepEqual(pick({ a: 1, b: 2 }, ["a", "c"]), { a: 1, c: undefined });
});
