import { test } from "node:test"
import assert from "node:assert/strict"
import { controlView, controlPage } from "./control.mjs"

const given = {
  services: { "promotions-pricing": "Promotions and Pricing", catalogue: "Catalogue and stock" },
  rules: [{ service: "catalogue", state: "proposed" }, { service: "catalogue", state: "in force" }, { service: "catalogue", state: "replaced" }],
  settings: { sure: 0.7, doubt: 0.3, does: 2 }, does: ["a", "b", "The AI answers questions and prepares changes within the rules."],
  health: { summary: { passed: 55, checks: 57 }, run_at: "2026-12-23T10:27:00Z" },
  requests: [{ ref: "H-AAAAAA", at: "2026-12-23T09:00:00Z", requester: { label: "Harbour Fresh marketing" }, request: { text: "Give our members <b>10%</b> off" }, verdict: "people" }, { ref: "H-BBBBBB", request: { agent: {} }, verdict: "accept" }],
}
const view = controlView(given)

test("the control room says where things stand: what waits, the cockpit, the QA agent, the latest requests", () => {
  assert.deepEqual(view.desks[1], { id: "catalogue", label: "Catalogue and stock", waiting: 1, in_force: 1 })
  assert.equal(view.requests.length, 1, "only requests in plain words are listed")
  const page = controlPage(view, { nonce: "n" })
  assert.match(page, /1 rule waits for a yes/)
  assert.match(page, /55 of 57 checks hold/)
  assert.match(page, /href="\/ati\/tests"/, "the QA agent's card leads to the tests and their answers")
  assert.match(page, /href="\/ati\/ref\/H-AAAAAA"/)
  assert.match(page, /to a person/)
  assert.ok(!page.includes("<b>10%</b>"), "what a visitor typed is shown as text")
  assert.match(page, /href="\/ati\/cockpit"/)
  assert.match(page, /href="\/ati\/desk\?service=catalogue"/)
})

test("test first: the control room says how many tests wait for a person's answer, and for how long when that is long", () => {
  const page = (tests, more = {}) => controlPage(controlView({ ...given, ...more, tests }), { nonce: "n" })
  const two = page({ waiting: 2, oldest_days: 3, to_fix: 1, parked: 1, set_aside: 4 })
  assert.match(two, /<h2>2 tests wait for an answer<\/h2>/)
  assert.match(two, /55 of 57 checks hold, last run 2026-12-23 10:27 UTC\. Of the others: 1 to fix, 1 parked, 4 set aside\./)
  assert.match(two, /checks hold\. 2 tests wait for an answer\.<\/p>/, "said on the first card too")
  assert.doesNotMatch(two, /the oldest for/, "a few days is not long")
  const old = page({ waiting: 1, oldest_days: 24, to_fix: 0, parked: 0, set_aside: 0 })
  assert.match(old, /<h2>1 test waits for an answer<\/h2>/)
  assert.match(old, /1 test waits for an answer, the oldest for 24 days\./)
  const none = page({ waiting: 0, oldest_days: null, to_fix: 0, parked: 0, set_aside: 6 })
  assert.match(none, /<h2>No test waits for an answer<\/h2>/)
  assert.doesNotMatch(none, /wait for an answer\.<\/p>/, "nothing waits, so the first card says nothing of it")
  // Set aside is not the same as holding: the card never counts it with what holds.
  assert.match(none, /55 of 57 checks hold[^<]*6 set aside/)
  // No report yet: nothing is counted, and the card says so.
  const empty = page({ waiting: 0, oldest_days: null, to_fix: 0, parked: 0, set_aside: 0 }, { health: null })
  assert.match(empty, /<h2>Tests<\/h2><p class="sub">Not run yet on this server\./)
})
