import { test } from "node:test"
import assert from "node:assert/strict"
import { mayChange } from "../.github/scripts/allowed.mjs"
import { shopFrontFiles } from "./system-picture.mjs"
import { files } from "./code-explorer.mjs"

// A check is held against every real file it guards, not only against the examples someone thought of.
test("every file of the shop front, and every file behind the interface, may be changed by a draft", () => {
  const shop = shopFrontFiles()
  assert.ok(shop.length > 200)
  assert.deepEqual(shop.filter((f) => !mayChange(f)), [], "a real file of the shop front that the job would refuse")
  assert.ok(shop.some((f) => f.includes("[...category]")), "a name with three dots in it is among them")
  const behind = files().map((f) => f.path ?? f).filter((f) => /^backend\/apps\/backend\/src\/(lib|api)\//.test(f) && /\.(ts|js)$/.test(f))
  assert.deepEqual(behind.filter((f) => !mayChange(f)), [])
})

test("and nothing else", () => {
  for (const f of ["backend/apps/storefront/src/../../backend/src/scripts/seed-harbour.ts", "backend/apps/storefront/src/./x.ts", "backend/apps/storefront/src//x.ts",
    "backend/apps/backend/src/scripts/seed-harbour.ts", "ati/server.mjs", ".github/workflows/x.yml", "backend/apps/storefront/src/x.json", null, 7])
    assert.equal(mayChange(f), false, String(f))
})
