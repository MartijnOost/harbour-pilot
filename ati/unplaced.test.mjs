// Run with: node --test ati/unplaced.test.mjs
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { recordUnplaced, unplacedAsked } from "./unplaced.mjs"
import { route, turn } from "./visitor-agent.mjs"

const dir = mkdtempSync(join(tmpdir(), "unplaced-"))
const fixtures = (agent, lintAnswers) => {
  const a = join(dir, "a.json"), l = join(dir, "l.json")
  writeFileSync(a, JSON.stringify(agent)); writeFileSync(l, JSON.stringify(lintAnswers))
  process.env.VISITOR_AGENT_FIXTURE = a; process.env.VISITOR_LINT_FIXTURE = l
}
const VAGUE = { about_promotions: 0.3, about_catalogue: 0.3, about_orders: 0.2, about_accounts: 0.2, new_capability: 0.1, for_someone_else: 0.05 }
const role = { id: "fresh-marketing", label: "Harbour Fresh marketing team" }
const say = [{ who: "you", text: "Can we do a marketing campaign on social media?" }]
const run = async (product, lintAnswers = VAGUE) => {
  fixtures({ say: "I will ask.", request: "Run a marketing campaign on social media." }, lintAnswers)
  const kept = []; let asked = 0
  const out = await turn({ role, messages: say, product }, { frontDoor: async () => { asked++; return { verdict: "escalate", reason: "No such call." } }, unplaced: (e) => kept.push(e), operations: [], reference: "ab12cd34", tickets: false })
  return { out, kept, asked }
}

test("not clear which product: the visitor gets choices to pick from, and the request is kept", async () => {
  const { out, kept, asked } = await run(null)
  assert.equal(out.routed.hold, "unclear"); assert.equal(asked, 0)
  assert.deepEqual(out.choices.map((c) => c.id), ["promotions-pricing", "catalogue", "orders", "accounts", "none"])
  assert.deepEqual(out.choices.map((c) => c.agent), [true, false, false, false, undefined])
  assert.match(out.say, /Pick one below/)
  assert.equal(kept.length, 1); assert.equal(kept[0].kind, "unclear"); assert.equal(kept[0].as, role.label)
})

test("'none of these' is an answer: nothing is asked, and it goes on the list", async () => {
  const { out, kept, asked } = await run("none")
  assert.equal(out.routed.hold, "none"); assert.equal(asked, 0)
  assert.match(out.say, /no product covers this today/)
  assert.deepEqual([kept.length, kept[0].kind, kept[0].product], [1, "none", null])
})

test("picking a product without an agent: not asked, kept with the product's name", async () => {
  const { out, kept, asked } = await run("orders")
  assert.equal(out.routed.front_door, false); assert.equal(asked, 0)
  assert.match(out.say, /Orders, picking and delivery\. That product has no agent yet/)
  assert.deepEqual([kept[0].kind, kept[0].product], ["no-agent", "orders"])
})

test("picking the product that has an agent: it is asked, and nothing goes on the list", async () => {
  const { out, kept, asked } = await run("promotions-pricing")
  assert.equal(asked, 1); assert.equal(kept.length, 0); assert.equal(out.routed.to, "promotions-pricing")
})

test("a pick does not get round the check on whose request it is", () => {
  assert.equal(route({ ...VAGUE, for_someone_else: 0.9 }, { chosen: "promotions-pricing" }).hold, "not_yours")
  assert.equal(route(VAGUE, { chosen: "no-such-product" }).hold, "unclear")
})

test("the list: one entry per request, its latest state, grouped by what was missing", () => {
  const file = join(dir, "u.jsonl")
  assert.deepEqual(unplacedAsked(file), { total: 0, themes: [], recent: [] })
  const at = (h) => new Date(`2026-12-13T${h}:00:00Z`)
  recordUnplaced(file, { kind: "unclear", request: "Run a campaign on social media.", as: "Purchasing team", scores: VAGUE }, at("10"))
  recordUnplaced(file, { kind: "none", request: "Run a campaign on social media.", as: "Purchasing team", scores: VAGUE }, at("11"))
  recordUnplaced(file, { kind: "no-agent", request: "Where is order 12?", as: "Purchasing team", product: "orders", product_label: "Orders, picking and delivery" }, at("12"))
  recordUnplaced(file, { kind: "no-agent", request: "Is delivery late today?", as: "store manager (a typed role)", product: "orders", product_label: "Orders, picking and delivery" }, at("13"))
  recordUnplaced(file, { kind: "bogus", request: "x", as: "y" })
  const list = unplacedAsked(file)
  assert.equal(list.total, 3)
  assert.deepEqual(list.themes, [{ theme: "Orders, picking and delivery (no agent yet)", times: 2 }, { theme: "No product at all", times: 1 }])
  assert.equal(list.recent[0].request, "Is delivery late today?")
  assert.ok(!("scores" in list.recent[0]))
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(file, "utf8").split("\n")[0])).sort(), ["as", "at", "kind", "product", "product_label", "request", "scores"])
})
