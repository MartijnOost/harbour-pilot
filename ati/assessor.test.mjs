import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync, readFileSync, appendFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { assess, openBuckets, readState, checkAnswer, destination, recommendationTicket, requestId, worthALook, recommendations, THRESHOLD } from "./assessor.mjs"

const products = [
  { id: "promotions-pricing", label: "Promotions & Pricing", front_door: true },
  { id: "catalogue", label: "Catalogue and stock", front_door: false },
  { id: "orders", label: "Orders, picking and delivery", front_door: false },
]
const fresh = () => { const dir = mkdtempSync(join(tmpdir(), "assess-")); return { dir, log: join(dir, "unplaced.jsonl"), state: join(dir, "assessed.json") } }
const line = (request, as = "Purchasing", kind = "none", product = null, product_label = null) => ({ at: "2026-12-14T10:00:00.000Z", kind, request, as, product, product_label, scores: {} })
const add = (f, ...lines) => { for (const l of lines) appendFileSync(f.log, JSON.stringify(l) + "\n") }
const social = ["Run a campaign on social media for the strawberries", "Can we advertise the weekend offer on Instagram?", "Post our member deal on Facebook"]
const group = (ids, more = {}) => ({ title: "Advertising offers on social media", request_ids: ids, continues: null, nearest_product: "promotions-pricing", meaning: "People want to announce offers outside the shop.", options: [{ kind: "new-product", what: "Start a product for campaigns outside the shop." }, { kind: "leave", what: "Leave it with the marketing teams by hand." }], recommended: 1, would_take: "A team, a contract and an agent.", ...more })

test("nothing happens below three requests, and 'not clear which product' never counts", async () => {
  const f = fresh(); add(f, line(social[0]), line(social[1]), line("Something vague", "Purchasing", "unclear"))
  let asked = 0
  const r = await assess({ logFile: f.log, stateFile: f.state, products, model: async () => { asked++; return "{}" }, ticket: async () => ({ created: true, key: "TRA-1" }) })
  assert.deepEqual([r.looked, asked, r.written.length], [0, 0, 0]); assert.equal(THRESHOLD, 3)
})

test("three ask for the same thing: one recommendation, on the board for what no product covers", async () => {
  const f = fresh(); add(f, ...social.map((s, i) => line(s, i ? "Harbour Fresh marketing team" : "Purchasing")))
  const ids = social.map((s, i) => requestId(line(s, i ? "Harbour Fresh marketing team" : "Purchasing")))
  const sent = []
  const r = await assess({ logFile: f.log, stateFile: f.state, products, model: async () => JSON.stringify({ groups: [group(ids)] }), ticket: async (t) => { sent.push(t); return { created: true, key: "TRA-5" } }, now: "2026-12-14T11:00:00.000Z" })
  assert.equal(r.written.length, 1); assert.equal(sent.length, 1)
  const t = sent[0]
  assert.equal(t.summary, "Recommendation: Advertising offers on social media"); assert.equal(t.product, "none"); assert.deepEqual(t.labels, ["playground", "recommendation"])
  assert.match(t.description, /^Asked 3 times, and no agent could answer\. From: Purchasing \(1\), Harbour Fresh marketing team \(2\)\./)
  for (const s of social) assert.ok(t.description.includes(`"${s}"`), "each request is quoted as it was asked")
  assert.match(t.description, /Options:\n1\. Start a product for campaigns outside the shop\. \(start a new product\)\n2\. .*\(leave it for now\)\nRecommended: option 1\./)
  assert.match(t.description, /Who decides: whoever decides about new products\./); assert.match(t.description, /It advises; a person decides\./)
  assert.deepEqual(recommendations(f.state).map((x) => [x.ticket, x.requests, x.recommended]), [["TRA-5", 3, "new-product"]])
  // Asked once more with nothing new: no second look, no second ticket.
  let again = 0
  await assess({ logFile: f.log, stateFile: f.state, products, model: async () => { again++; return "{}" }, ticket: async () => ({ created: true, key: "TRA-6" }) })
  assert.equal(again, 0)
})

test("requests for a product without an agent go to that product's own board", async () => {
  const f = fresh(); const asks = ["How much stock of strawberries is there?", "Is the mango in stock?", "What is the stock level of apples?"]
  add(f, ...asks.map((s) => line(s, "Purchasing", "no-agent", "catalogue", "Catalogue and stock")))
  const ids = asks.map((s) => requestId(line(s)))
  const sent = []
  await assess({ logFile: f.log, stateFile: f.state, products, model: async () => JSON.stringify({ groups: [group(ids, { title: "Stock levels of products", options: [{ kind: "give-agent", what: "Give Catalogue and stock an agent that can answer stock questions." }, { kind: "leave", what: "Keep asking the team by mail." }] })] }), ticket: async (t) => { sent.push(t); return { created: true, key: "CAT-4" } } })
  assert.equal(sent[0].product, "catalogue"); assert.match(sent[0].description, /These were for Catalogue and stock, which has no agent yet\./); assert.match(sent[0].description, /Who decides: the team that owns Catalogue and stock\./)
})

test("where it goes: an existing product when the advice is to extend it, otherwise the board for new products", () => {
  const bucket = { key: "none", kind: "none" }
  assert.equal(destination(bucket, group([], { options: [{ kind: "extend", what: "x" }, { kind: "leave", what: "y" }] }), products), "promotions-pricing")
  assert.equal(destination(bucket, group([], { options: [{ kind: "extend", what: "x" }, { kind: "leave", what: "y" }], nearest_product: null }), products), "none")
  assert.equal(destination(bucket, group([]), products), "none")
  assert.equal(destination({ key: "no-agent:orders", kind: "no-agent", product: "orders" }, group([]), products), "orders")
})

test("code keeps only what the model may say", () => {
  const bucket = { key: "none", kind: "none", requests: [{ id: "a1", as: "x", request: "one" }, { id: "a2", as: "x", request: "two" }, { id: "a3", as: "x", request: "three" }] }
  const { groups, dropped } = checkAnswer({ groups: [
    group(["a1", "a2", "zz", "a1"]),
    group(["a2", "a3"], { title: "Second" }),
    group(["a3"], { title: "One option", options: [{ kind: "leave", what: "x" }] }),
    group(["a3"], { title: "Bad pick", recommended: 5 }),
    group(["a3"], { title: "With address", meaning: "Mail jan@example.com" }),
    group(["a3"], { title: "Continues nothing", continues: "nope" }),
    group(["a3"], { title: "Unknown kind", options: [{ kind: "buy", what: "x" }, { kind: "sell", what: "y" }] }),
    { title: "", request_ids: ["a3"] },
  ] }, bucket, products, [])
  assert.deepEqual(groups.map((g) => [g.title, g.request_ids]), [["Advertising offers on social media", ["a1", "a2"]], ["Second", ["a3"]]])
  assert.equal(dropped.length, 6)
  assert.equal(checkAnswer({ groups: [group(["a1"], { nearest_product: "made-up" })] }, bucket, products, []).groups[0].nearest_product, null)
  assert.deepEqual(checkAnswer("nonsense", bucket, products, []), { groups: [], dropped: [] })
})

test("a group of fewer than three stays open, and is looked at again when one more arrives", async () => {
  const f = fresh(); add(f, line(social[0]), line(social[1]), line("Where can staff park?"))
  const ids = [social[0], social[1]].map((s) => requestId(line(s)))
  let looks = 0
  const model = async (user) => { looks++; const got = JSON.parse(user).requests.map((r) => r.id); return JSON.stringify({ groups: [group(got.filter((id) => id !== requestId(line("Where can staff park?"))))] }) }
  const sent = []
  const ticket = async (t) => { sent.push(t); return { created: true, key: "TRA-7" } }
  await assess({ logFile: f.log, stateFile: f.state, products, model, ticket })
  assert.deepEqual([looks, sent.length], [1, 0]); assert.deepEqual(readState(f.state).assessed, {})
  await assess({ logFile: f.log, stateFile: f.state, products, model, ticket })
  assert.equal(looks, 1, "nothing new, so no second look")
  add(f, line(social[2]))
  await assess({ logFile: f.log, stateFile: f.state, products, model, ticket })
  assert.deepEqual([looks, sent.length], [2, 1]); assert.match(sent[0].description, /^Asked 3 times/)
  assert.equal(Object.keys(readState(f.state).assessed).length, 3); assert.equal(ids.every((id) => readState(f.state).assessed[id]), true)
})

test("later requests for the same thing join the recommendation; no second ticket", async () => {
  const f = fresh(); add(f, ...social.map((s) => line(s)))
  const sent = []
  const ticket = async (t) => { sent.push(t); return { created: true, key: "TRA-8" } }
  await assess({ logFile: f.log, stateFile: f.state, products, model: async (u) => JSON.stringify({ groups: [group(JSON.parse(u).requests.map((r) => r.id))] }), ticket })
  const rec = readState(f.state).recommendations[0]
  add(f, line("Advertise on TikTok"), line("Put the deal on LinkedIn"), line("Share it on Instagram stories"))
  const r = await assess({ logFile: f.log, stateFile: f.state, products, model: async (u) => { const j = JSON.parse(u); assert.deepEqual(j.earlier_recommendations, [{ id: rec.id, title: rec.title }]); return JSON.stringify({ groups: [{ title: "More of the same", request_ids: j.requests.map((x) => x.id), continues: rec.id }] }) }, ticket })
  assert.deepEqual([sent.length, r.added, readState(f.state).recommendations[0].later], [1, 3, 3])
})

test("no model, an unreadable answer, or no board: nothing is marked as assessed, and it is tried again", async () => {
  const f = fresh(); add(f, ...social.map((s) => line(s)))
  const ids = social.map((s) => requestId(line(s)))
  const ok = async () => JSON.stringify({ groups: [group(ids)] })
  for (const [model, ticket] of [[async () => { throw new Error("no model connected") }, async () => ({ created: true, key: "X-1" })], [async () => "I cannot say", async () => ({ created: true, key: "X-1" })], [ok, async () => ({ created: false, why: "The ticket board did not answer." })]]) {
    const r = await assess({ logFile: f.log, stateFile: f.state, products, model, ticket })
    assert.equal(r.written.length, 0); assert.equal(r.dropped.length, 1); assert.deepEqual(readState(f.state).assessed, {})
    assert.equal(worthALook(openBuckets(f.log, readState(f.state))[0], readState(f.state)), true)
  }
  const r = await assess({ logFile: f.log, stateFile: f.state, products, model: ok, ticket: async () => ({ created: true, key: "TRA-9" }) })
  assert.equal(r.written[0].ticket, "TRA-9")
})

test("the same request asked twice counts once", () => {
  const f = fresh(); add(f, line(social[0]), line(social[0].toUpperCase()), line(social[1]))
  assert.equal(openBuckets(f.log, readState(f.state))[0].requests.length, 2)
  assert.deepEqual(readState(join(f.dir, "missing.json")), { assessed: {}, recommendations: [], looked: {} })
  writeFileSync(f.state, ""); assert.deepEqual(readState(f.state).recommendations, [])
})
