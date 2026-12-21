// The check that keeps keys and people's addresses out of this public repository.
import { test } from "node:test"
import assert from "node:assert/strict"
import { findings } from "../.github/scripts/public-check.mjs"

test("made-up addresses and the tools' own pass", () => {
  for (const ok of ["fresh@harbour.test", "buyer@fresh.harbour.test", "a@example.com", "reply+k@reply.example", "git@github.com:Owner/repo.git", "placeholder you@company.com", "logo@2x.png"])
    assert.deepEqual(findings(ok), [], ok)
})
test("a person's address is found, with its line", () => {
  assert.deepEqual(findings("first\nwrite to anna@" + "somefirm.nl today"), [{ line: 2, what: "the address anna@" + "somefirm.nl" }])
  assert.equal(findings("jan+agent@" + "transformaitive.com").length, 1)
})
test("what looks like a key is found", () => {
  const keys = ["ghp_" + "a".repeat(36), "github_pat_" + "A1".repeat(20), "AKIA" + "ABCDEFGHIJKLMNOP", "ATATT3x" + "Fz".repeat(15), "-----BEGIN OPENSSH " + "PRIVATE KEY-----", "ssh-ed25519 " + "AAAA" + "C3Nz".repeat(12)]
  for (const k of keys) assert.equal(findings(`x = "${k}"`).length, 1, k.slice(0, 12))
})
test("ordinary text passes", () => {
  assert.deepEqual(findings("The key's fingerprint is in ATI_KEY_SHA256; ask at 14:00 @ the desk."), [])
})
