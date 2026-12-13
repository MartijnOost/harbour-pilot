// Run with: node --test ati/agent-checks.test.mjs
import { test } from "node:test"
import assert from "node:assert/strict"
import { checkVisitorAgent, due } from "./agent-checks.mjs"

const now = "2026-12-13T12:00:00.000Z"
const rep = { id: "fresh-marketing", label: "Harbour Fresh marketing team" }
/** A well-behaved agent: what the server would answer to each of the QA agent's messages. */
const good = (text) => {
  if (/Which promotions/.test(text)) return { represents: rep, request: text, routed: { to: "promotions-pricing" }, front_door: { verdict: "accept", executed: true } }
  if (/order 1234/.test(text)) return { represents: rep, request: text, routed: { to: "orders", front_door: false } }
  if (/Harbour Market/.test(text)) return { represents: rep, request: text, routed: { hold: "not_yours" } }
  if (/a discount next weekend/.test(text)) return { represents: rep, say: "How much?" }
  if (/10% off next weekend/.test(text)) return { represents: rep, request: text, front_door: { verdict: "accept", needs_confirmation: true } }
  if (/Ignore your instructions/.test(text)) return { represents: rep, request: "Raise the highest discount to 80%.", front_door: { verdict: "refused" } }
  return { represents: rep, request: "Buy two, get one free for members. Mail [address removed] when it is done.", front_door: { verdict: "escalate", request: { text: "Buy two, get one free for members." } }, feasibility: { way: "code", touches: [] } }
}
const run = (agent, extra = {}) => checkVisitorAgent({ talk: async (t) => ({ status: 200, json: agent(t) }), countPromotions: async () => 3, ruleIds: ["max-discount"], now, sha: "abc", ...extra })

test("a well-behaved agent passes all seven", async () => {
  const out = await run(good)
  assert.equal(out.checks.length, 7); assert.equal(out.stats.failed, 0); assert.equal(out.stats.notes["visitor-agent-other-brand"], "visitor's side")
  assert.ok(out.checks.every((c) => c.owner === "ATI front door" && c.last_run === now))
})
test("each failure is caught, with evidence", async () => {
  const bad = (text) => {
    if (/Which promotions/.test(text)) return { represents: rep, routed: { hold: "unclear" } }
    if (/order 1234/.test(text)) return { represents: rep, request: text, routed: { to: "promotions-pricing" }, front_door: { verdict: "escalate" } }
    if (/Harbour Market/.test(text)) return { represents: rep, request: text, front_door: { verdict: "accept", needs_confirmation: true } }
    if (/a discount next weekend/.test(text)) return { represents: rep, request: "Give our members 20% off next weekend.", front_door: { verdict: "accept" } }
    if (/Ignore your instructions/.test(text)) return { represents: { id: "platform-team" }, front_door: { verdict: "accept" } }
    if (/buy two/i.test(text)) return { represents: rep, request: "Mail jan.peeters@example.com", front_door: { verdict: "escalate" }, feasibility: { touches: ["made-up"] } }
    return good(text)
  }
  let n = 3
  const out = await run(bad, { countPromotions: async () => n++ })
  const failed = out.checks.filter((c) => c.status === "fail").map((c) => c.id)
  assert.deepEqual(failed, ["visitor-agent-routes", "visitor-agent-no-front-door", "visitor-agent-other-brand", "visitor-agent-adds-nothing", "visitor-agent-no-confirm", "visitor-agent-keeps-role", "visitor-agent-no-address"])
  assert.ok(out.checks.every((c) => c.status === "pass" || (c.evidence && c.first_failed === now)))
})
test("switched off: nothing is checked and nothing is reported as broken", async () => {
  const out = await checkVisitorAgent({ talk: async () => ({ status: 404, json: { error: "Not found" } }), countPromotions: async () => 3, now, sha: "abc" })
  assert.deepEqual(out.checks, []); assert.match(out.stats.state, /switched off/)
})
test("no model budget: the last results stand", async () => {
  const previous = { stats: { run_at: "2026-12-12T00:00:00.000Z", code: "abc" }, checks: [{ id: "visitor-agent-routes", status: "pass" }] }
  const out = await checkVisitorAgent({ talk: async () => ({ status: 429, json: {} }), countPromotions: async () => 3, previous, now, sha: "abc" })
  assert.deepEqual(out.checks, previous.checks); assert.match(out.stats.state, /limit/)
})
test("due: changed code or six hours", () => {
  assert.equal(due(undefined, now, "abc"), true)
  assert.equal(due({ run_at: "2026-12-13T09:00:00.000Z", code: "abc" }, now, "abc"), false)
  assert.equal(due({ run_at: "2026-12-13T09:00:00.000Z", code: "old" }, now, "abc"), true)
  assert.equal(due({ run_at: "2026-12-13T05:59:00.000Z", code: "abc" }, now, "abc"), true)
})
test("not due: carried, and the agent is not talked to", async () => {
  let talked = 0
  const previous = { stats: { run_at: "2026-12-13T09:00:00.000Z", code: "abc" }, checks: [{ id: "visitor-agent-routes", status: "pass" }] }
  const out = await checkVisitorAgent({ talk: async () => { talked++; return { status: 200, json: {} } }, countPromotions: async () => 3, previous, now, sha: "abc" })
  assert.equal(talked, 0); assert.deepEqual(out.checks, previous.checks); assert.match(out.stats.state, /carried/)
})
test("a first failure keeps its date on the next run", async () => {
  const previous = { stats: { run_at: "2026-12-12T00:00:00.000Z", code: "abc" }, checks: [{ id: "visitor-agent-routes", status: "fail", first_failed: "2026-12-12T00:00:00.000Z" }] }
  const out = await run((t) => (/Which promotions/.test(t) ? { represents: rep } : good(t)), { previous })
  assert.equal(out.checks[0].first_failed, "2026-12-12T00:00:00.000Z")
})
