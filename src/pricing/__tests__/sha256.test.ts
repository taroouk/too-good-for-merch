// file: src/pricing/__tests__/sha256.test.ts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { sha256Hex } from "../../lib/sha256";
import { runSuite } from "../../testing/test-harness";

const node = (text: string) => createHash("sha256").update(text).digest("hex");

export async function runAll() {
  return runSuite("lib/sha256", {
    "known vectors match"() {
      assert.equal(sha256Hex(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
      assert.equal(sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    },
    "matches Node's SHA-256 for every length around the block boundaries, and for unicode"() {
      for (let length = 0; length <= 300; length++) assert.equal(sha256Hex("a".repeat(length)), node("a".repeat(length)), `length ${length}`);
      for (const text of ["صورة|FULL_FRONT|0.5|0.25", "emoji 😀|x", "mixed é ñ 漢字", "x".repeat(5000)]) assert.equal(sha256Hex(text), node(text));
    },
    "matches Node's SHA-256 on random strings"() {
      for (let i = 0; i < 300; i++) {
        let text = "";
        const n = Math.floor(Math.random() * 400);
        for (let j = 0; j < n; j++) text += String.fromCharCode(32 + Math.floor(Math.random() * 3000));
        assert.equal(sha256Hex(text), node(text));
      }
    },
  });
}
