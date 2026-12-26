// The shop's own rights, read from the shop's code, and everything of ours that has to agree with them.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { shopRights, productDetails, mayTakeOffSale, allowed, missingRights } from "./shop-rights.mjs"
import { standInShop, RIGHTS, DETAILS } from "./standin-shop.mjs"
import { carryOut, checkPlan } from "./catalogue-change.mjs"

const CONTRACT = JSON.parse(readFileSync(new URL("./catalogue-contract.json", import.meta.url), "utf8"))
const rights = shopRights("catalogue")

test("the shop's rights for a team are read from the shop's own code", () => {
  assert.ok(rights.length >= 10, "the catalogue team's rights were found")
  assert.ok(allowed(rights, "GET", "/admin/users/me") && allowed(rights, "post", "/admin/collections"))
  assert.ok(!allowed(rights, "DELETE", "/admin/products/prod_01EXAMPLE"), "it cannot remove a product")
  assert.ok(!allowed(rights, "POST", "/admin/products/batch"), "nor change many at once")
  assert.equal(shopRights("no-such-team"), null)
  assert.equal(shopRights("catalogue", "/nowhere"), null, "no shop code here: not known, not empty")
})

test("every call the catalogue contract allows is one the shop's own rights allow that team", () => {
  // When this fails, the contract promises a call the shop refuses: a person's yes would stop on it. Either the
  // shop's rules (harbour-shop) allow the call first, or the call leaves the contract.
  assert.deepEqual(missingRights(CONTRACT, rights), [])
  assert.deepEqual(missingRights({ operations: { "/admin/products/{id}": ["delete"], "/admin/price-lists": ["post"] } }, rights), ["DELETE /admin/products/{id}", "POST /admin/price-lists"])
})

test("the stand-in shop holds the catalogue team to exactly the shop's own rights and details", () => {
  const pairs = (list) => list.map(([m, pattern]) => `${m} ${pattern.source}`)
  assert.deepEqual(pairs(RIGHTS.catalogue), pairs(rights))
  assert.deepEqual(DETAILS, productDetails())
})

test("setting a material is carried out with the team's own rights, and anything else of a product is refused", async () => {
  const shop = await standInShop()
  try {
    const token = "catalogue@harbour.test", names = shop.db.products.map((p) => p.title)
    const plan = checkPlan({ steps: [{ move: "set_material", material: "paper", products: names.slice(0, 2) }] }, { request: "Fill in the material.", data: { products: { readable: true, count: names.length, items: names.map((name) => ({ name })) } } })
    assert.ok(plan.ok, plan.problems?.join(" "))
    const out = await carryOut(plan.steps, { api: shop.url, token })
    assert.ok(out.ok, out.failed)
    assert.deepEqual(shop.db.products.map((p) => p.material ?? null).slice(0, 3), ["paper", "paper", null])
    const post = (path, body, as = token) => fetch(shop.url + path, { method: "POST", headers: { authorization: `Bearer ${as}`, "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.status)
    const id = shop.db.products[0].id
    assert.equal(await post(`/admin/products/${id}`, { status: "draft" }), mayTakeOffSale() ? 200 : 403, "off sale only when the shop's own code allows it")
    assert.equal(await post(`/admin/products/${id}`, { status: "draft", material: "paper" }), 403, "never together with a detail")
    assert.equal(await post(`/admin/products/${id}`, { material: "paper", title: "x" }), 403, "not together with something else")
    assert.equal(await post(`/admin/products/${id}`, {}), 403, "not an empty change")
    assert.equal(await post("/admin/products/batch", { delete: [id] }), 403, "not many at once")
    assert.equal(await post(`/admin/products/${id}`, { material: "paper" }, "marketing@fresh.harbour.test"), 403, "not another team")
  } finally { await shop.close() }
})
