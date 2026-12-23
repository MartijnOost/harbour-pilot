import { test } from "node:test"
import assert from "node:assert/strict"
import { controlView, controlPage } from "./control.mjs"

const view = controlView({
  services: { "promotions-pricing": "Promotions and Pricing", catalogue: "Catalogue and stock" },
  rules: [{ service: "catalogue", state: "proposed" }, { service: "catalogue", state: "in force" }, { service: "catalogue", state: "replaced" }],
  settings: { sure: 0.7, doubt: 0.3, does: 2 }, does: ["a", "b", "The AI answers questions and prepares changes within the rules."],
  health: { summary: { passed: 55, checks: 57 }, run_at: "2026-12-23T10:27:00Z" },
  requests: [{ ref: "H-AAAAAA", at: "2026-12-23T09:00:00Z", requester: { label: "Harbour Fresh marketing" }, request: { text: "Give our members <b>10%</b> off" }, verdict: "people" }, { ref: "H-BBBBBB", request: { agent: {} }, verdict: "accept" }],
})

test("the control room says where things stand: what waits, the cockpit, the QA agent, the latest requests", () => {
  assert.deepEqual(view.desks[1], { id: "catalogue", label: "Catalogue and stock", waiting: 1, in_force: 1 })
  assert.equal(view.requests.length, 1, "only requests in plain words are listed")
  const page = controlPage(view, { nonce: "n" })
  assert.match(page, /1 rule waits for a yes/)
  assert.match(page, /55 of 57 checks hold/)
  assert.match(page, /2 open findings/)
  assert.match(page, /href="\/ati\/ref\/H-AAAAAA"/)
  assert.match(page, /to a person/)
  assert.ok(!page.includes("<b>10%</b>"), "what a visitor typed is shown as text")
  assert.match(page, /href="\/ati\/cockpit"/)
  assert.match(page, /href="\/ati\/desk\?service=catalogue"/)
})
