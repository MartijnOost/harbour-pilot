/**
 * Our copy of the contract is a cut of Medusa's own contract: what the QA agent checks the shop's answers against.
 * On 30 Dec 2026 three contract checks had failed for weeks, because the shop leaves a field empty where nothing
 * applies and the copy called it filled. A person called those tests wrong, and the copy now says what the shop does.
 * Held here: a fresh cut of Medusa's contract does not bring the old words back.
 * That the shop really answers this way is held on the real shop itself, by `Real shop` (real-shop.check.mjs).
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8")
const spec = JSON.parse(read("./harbour-contract.openapi.json"))
const deref = (s) => { for (let i = 0; s?.$ref && i < 20; i++) s = s.$ref.split("/").slice(1).reduce((o, k) => o?.[k], spec); return s }
/** Every part of a schema that can say something about a property: the schema itself and what it is put together from. */
const parts = (s) => { const at = deref(s); return at ? [at, ...(at.allOf ?? []).flatMap(parts)] : [] }
const prop = (s, name) => parts(s).map((p) => p.properties?.[name]).find(Boolean)
const requires = (s, name) => parts(s).some((p) => (p.required ?? []).includes(name))
/** The schema that holds the last name of a place such as `promotions[].campaign.budget`, and that name. */
function holder(path, place) {
  const names = place.split(".")
  let at = spec.paths[path].get.responses["200"].content["application/json"].schema
  for (const part of names.slice(0, -1)) {
    const next = deref(prop(at, part.replace("[]", "")))
    at = part.endsWith("[]") ? next?.items : next
    assert.ok(at, `${path}: the contract has no "${part}" in "${place}"`)
  }
  return [at, names.at(-1)]
}

// What the real shop was seen to leave empty (30 Dec 2026, with promotions of every shape the teams make).
const EMPTY = {
  "/admin/promotions": [
    "promotions[].application_method.apply_to_quantity", "promotions[].application_method.buy_rules_min_quantity", "promotions[].application_method.currency_code",
    "promotions[].application_method.max_quantity", "promotions[].application_method.target_rules[].description", "promotions[].campaign.budget",
    "promotions[].campaign.budget.attribute", "promotions[].campaign.budget.currency_code", "promotions[].campaign.deleted_at", "promotions[].campaign.description",
    "promotions[].deleted_at", "promotions[].limit", "promotions[].metadata",
  ],
  "/admin/campaigns": ["campaigns[].budget", "campaigns[].budget.currency_code", "campaigns[].description"],
  "/admin/customer-groups": ["customer_groups[].metadata"],
}
// What the real shop was seen to leave out of a list.
const LEFT_OUT = {
  "/admin/promotions": ["promotions[].campaign.currency", "promotions[].rules[].values[].id"],
  "/admin/campaigns": ["campaigns[].currency"],
  "/admin/customer-groups": ["customer_groups[].customers"],
}

test("a field the shop leaves empty may be empty in our copy of the contract", () => {
  for (const [path, places] of Object.entries(EMPTY)) for (const place of places) {
    const [at, name] = holder(path, place)
    const schema = prop(at, name)
    assert.ok(schema, `${path}: the contract has no "${place}"`)
    assert.equal(deref(schema).nullable, true, `${path}: "${place}" is empty in the shop where nothing applies, and the contract calls it filled`)
  }
})

test("a field the shop leaves out of a list is not required in our copy of the contract", () => {
  for (const [path, places] of Object.entries(LEFT_OUT)) for (const place of places) {
    const [at, name] = holder(path, place)
    assert.ok(prop(at, name), `${path}: the contract has no "${place}"`)
    assert.equal(requires(at, name), false, `${path}: the shop leaves "${place}" out, and the contract requires it`)
  }
})

// What the real shop makes a thing without (30 Dec 2026; contract-questions.mjs leaves each required field out once).
const NOT_ASKED = {
  "/admin/promotions": ["campaign_id", "campaign.description", "campaign.budget", "application_method.description", "application_method.currency_code", "application_method.max_quantity", "application_method.apply_to_quantity", "application_method.buy_rules_min_quantity", "rules[].description"],
  "/admin/campaigns": ["description", "budget"],
}
test("what the shop does not ask for is not required of a request in our copy of the contract", () => {
  for (const [path, places] of Object.entries(NOT_ASKED)) for (const place of places) {
    const names = place.split(".")
    let at = spec.paths[path].post.requestBody.content["application/json"].schema
    for (const part of names.slice(0, -1)) { const next = deref(prop(at, part.replace("[]", ""))); at = part.endsWith("[]") ? next.items : next }
    assert.ok(prop(at, names.at(-1)), `${path}: the contract has no "${place}"`)
    assert.equal(requires(at, names.at(-1)), false, `${path}: the shop makes it without "${place}", and the contract requires it`)
  }
  const made = deref(spec.paths["/admin/price-lists"].post.responses["200"].content["application/json"].schema), list = deref(prop(made, "price_list"))
  assert.equal(requires(list, "prices"), false)
  for (const name of ["starts_at", "ends_at", "metadata"]) assert.equal(deref(prop(list, name)).nullable, true, name)
})

test("the copy says that it was corrected, and stays a contract a reader can load", () => {
  assert.match(spec.info.description, /this copy says what the shop does/)
  assert.equal(spec.openapi, "3.0.0")
  // Still what it was: nothing else of a schema went with the correction.
  assert.ok(requires(holder("/admin/promotions", "promotions[].id")[0], "id"), "a promotion still has its id")
  assert.ok(requires(holder("/admin/campaigns", "campaigns[].name")[0], "name"), "a campaign still has its name")
})
