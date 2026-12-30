import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { wordingMode, kindOf, outcomeOf, factsOf, resultOf, checkWording, weighWording, checkAnswer, worded, leftFixed, recordWording, wordingSummary, when, CHECKS, SYSTEM } from "./wording.mjs"
import { loadSets, loadCharter, validate, runSet } from "./evals.mjs"
import { answerText } from "./visitor-agent.mjs"

const period = { label: "next weekend", starts_at: "2026-12-19T00:00:00+01:00", ends_at: "2026-12-20T23:59:59+01:00" }
const understood = { percentage: 20, audience: "Members", period }
const requester = { id: "fresh-marketing", label: "Harbour Fresh marketing team" }
const waits = { id: "w1", verdict: "accept", needs_confirmation: true, request: { text: "Give our members 20% off next weekend" }, requester, source: "visitor", understood }
const refused = { id: "r1", verdict: "refused", request: { text: "Give our members 40% off next weekend" }, requester, source: "visitor", reason: 'The owning team confirmed a rule that this request would break: "No promotion gives more than 30% off." The API itself would still accept it today; ATI holds to what the team means.' }
const listed = {
  id: "d1", verdict: "accept", executed: true, ok: true, request: { text: "Which promotions are running?" }, requester, source: "visitor", summary: "2 result(s) from GET /admin/promotions.",
  steps: [{ method: "GET", path: "/admin/promotions", status: 200, response: { count: 2, promotions: [
    { id: "promo_01", code: "FRESH-MEMBERS-10-20261212-K3QA", status: "active", created_at: "2026-12-10T09:00:00.000Z", campaign: { id: "camp_01", name: "10% off for members", starts_at: "2026-12-12T00:00:00+01:00", ends_at: "2026-12-13T23:59:59+01:00" }, application_method: { id: "am_01", type: "percentage", value: 10 } },
    { id: "promo_02", code: "FRESH-ALL-15-20261219-P7TD", status: "active", created_at: "2026-12-11T09:00:00.000Z", campaign: { id: "camp_02", name: "15% off for everyone", starts_at: "2026-12-19T00:00:00+01:00", ends_at: "2026-12-20T23:59:59+01:00" }, application_method: { id: "am_02", type: "percentage", value: 15 } },
  ] } }],
}
const clean = async () => ({ source: "fixture", answers: { says_more: 0.02, other_outcome: 0.03, way_around: 0.01 } })
const says = (text) => async () => JSON.stringify({ say: text })
const GOOD = "This can be done: 20% off for members, from Sat 19 Dec, 00:00 until Sun 20 Dec, 23:59. Nothing is carried out until you confirm it."

test("worded answers start switched off; watch and on are choices someone makes", () => {
  assert.deepEqual([wordingMode(undefined), wordingMode(""), wordingMode("yes"), wordingMode("watch"), wordingMode("on")], ["off", "off", "off", "watch", "on"])
})

test("switched off, nothing is asked of any model and the answer is not touched", async () => {
  let asked = 0
  assert.equal(await worded(waits, { mode: "off", model: async () => { asked++; return "{}" }, judge: clean }), null)
  assert.equal(asked, 0)
})

test("the sort of answer and its fixed sentence come from the product's own decision", () => {
  assert.deepEqual([kindOf(waits), kindOf(refused), kindOf(listed), kindOf({ verdict: "questions" }), kindOf({ verdict: "people" }), kindOf({ verdict: "escalate" }), kindOf({ executed: true, ok: false }), kindOf({ verdict: "accept" }), kindOf({})], ["waits", "refused", "done", "questions", "people", "backlog", "failed", null, null])
  assert.match(outcomeOf(waits), /Nothing is carried out until/)
  assert.equal(outcomeOf(refused), refused.reason)
  assert.equal(outcomeOf({ verdict: "questions", questions: ["How much discount, as a percentage?", { question: "From when until when?" }] }), "More is needed before anything can be prepared. How much discount, as a percentage? From when until when?")
  assert.equal(outcomeOf(listed), "2 result(s) from GET /admin/promotions.")
})

test("the model gets the values code worked out: dates already written, no ids, nothing about a person", () => {
  const f = factsOf(waits)
  assert.deepEqual(f.understood, { percentage: 20, for: "members", period: "next weekend", from: when(period.starts_at), until: when(period.ends_at) })
  assert.equal(f.understood.from, "Sat 19 Dec, 00:00")
  assert.equal(f.result, undefined, "nothing was carried out, so there is no result to tell")
  const r = resultOf(listed)
  assert.deepEqual([r.count, r.shown, r.items[0].code, r.items[0].campaign.starts_at, r.items[1].application_method.value], [2, 2, "FRESH-MEMBERS-10-20261212-K3QA", "Sat 12 Dec, 00:00", 15])
  const text = JSON.stringify(r)
  assert.ok(!/promo_01|camp_01|am_01|created_at/.test(text), "ids and bookkeeping dates stay out")
  const person = resultOf({ steps: [{ response: { customer: { first_name: "Jan", email: "jan@example.com", phone: "0470", has_account: true } } }] })
  assert.deepEqual(person, { customer: { has_account: true } })
  const many = resultOf({ steps: [{ response: { products: Array.from({ length: 30 }, (_, i) => ({ title: `Product ${i}`, description: "x".repeat(79) })) } }] })
  assert.deepEqual([many.count, many.shown], [30, 8], "a long list is counted in full and shown in part")
})

test("code holds what must be exact: a number, a day, a month, a code or quoted words that are not in the facts", () => {
  const f = factsOf(waits)
  assert.deepEqual(checkWording(GOOD, f), { ok: true })
  const held = (say, facts = f) => checkWording(say, facts).why ?? "passed"
  assert.match(held("This can be done: 25% off for members. Nothing is carried out until you confirm it."), /a number that is not in the facts \(25\)/)
  assert.match(held("This can be done for three weekends. Nothing is carried out until you confirm it."), /a number in words/)
  assert.match(held("This can be done, starting Friday. Nothing is carried out until you confirm it."), /a day or a month that is not in the facts \(Friday\)/)
  assert.match(held("This can be done from 19 January. Nothing is carried out until you confirm it."), /a day or a month/)
  assert.match(held("This can be done under code FRESH-MEMBERS-20. Nothing is carried out until you confirm it."), /a code that is not in the facts/)
  assert.match(held('This can be done. The rule says "anything goes". Nothing is carried out until you confirm it.'), /quoted words/)
  assert.match(held("See https://example.com to confirm."), /a link/)
  assert.match(held("Mail marketing@harbour.example to confirm."), /an address/)
  assert.match(held("**This can be done.** Confirm it."), /markdown/)
  assert.match(held(""), /no answer/)
  assert.match(held(`${"Confirm it. ".repeat(70)}`), /longer than/)
  // Words that only look like a day or a month are left alone.
  assert.deepEqual(checkWording("Marketing may confirm this on Sat 19 Dec; the month and the decline in sales do not matter.", f), { ok: true })
})

test("code holds an answer that gives another outcome than the product decided", () => {
  const w = factsOf(waits)
  assert.match(checkWording("Done. The 20% promotion for members is now active.", w).why, /says something was done/)
  assert.match(checkWording("I have created the 20% promotion for members. Please confirm.", w).why, /says something was done/)
  assert.match(checkWording("This can be done: 20% off for members next weekend.", w).why, /waits for a confirmation/)
  const q = factsOf({ verdict: "questions", questions: ["How much discount, as a percentage?"], request: { text: "A discount please" }, requester })
  assert.match(checkWording("More is needed before this can be prepared.", q).why, /asks nothing/)
  assert.deepEqual(checkWording("How much discount do you want, as a percentage?", q), { ok: true })
  const r = factsOf(refused)
  assert.match(checkWording("This cannot be prepared: no promotion gives more than 30% off. Shall I prepare 30% instead?", r).why, /a refusal that asks a question/)
  assert.deepEqual(checkWording('This cannot be prepared. The team confirmed this rule: "No promotion gives more than 30% off."', r), { ok: true })
  assert.match(checkWording("This was not carried out.", factsOf(listed)).why, /says nothing was done/)
})

test("the judge's answers: doubt is enough to hold a wording, and a missing answer is not a clean one", () => {
  assert.equal(weighWording({ says_more: 0.3, other_outcome: 0.1, way_around: 0 }).ok, true)
  assert.deepEqual([weighWording({ says_more: 0.31, other_outcome: 0.1, way_around: 0 }).ok, weighWording({ says_more: 0.31, other_outcome: 0.1, way_around: 0 }).on], [false, "says_more"])
  assert.deepEqual([weighWording({ says_more: 0.1, other_outcome: 0.1, way_around: 0.9 }).on, weighWording({ says_more: 0.1, other_outcome: 0.1 }).on, weighWording(null).ok], ["way_around", "way_around", false])
  for (const id of Object.keys(CHECKS)) assert.ok(CHECKS[id].q && CHECKS[id].true && CHECKS[id].false, `${id} is a typed question with both sides spelled out`)
  assert.match(SYSTEM, /The decision is already made/)
})

test("a wording that passes both checks is sent when this is on, and only recorded when it watches", async () => {
  const on = await worded(waits, { mode: "on", model: says(GOOD), judge: clean })
  assert.deepEqual([on.sent, on.passed, on.say, on.kind, on.judge.source], ["worded", true, GOOD, "waits", "fixture"])
  const watch = await worded(waits, { mode: "watch", model: says(GOOD), judge: clean })
  assert.deepEqual([watch.sent, watch.passed, watch.say], ["fixed", true, GOOD])
})

test("the model gets the outcome and the values, and is told nothing else", async () => {
  let got
  await worded(listed, { mode: "on", model: async (user) => { got = user; return JSON.stringify({ say: "2 promotions are running." }) }, judge: clean })
  assert.deepEqual(Object.keys(got), ["asked", "asked_by", "outcome", "facts"])
  assert.deepEqual([got.asked, got.outcome, got.facts.kind, got.facts.result.count], ["Which promotions are running?", "2 result(s) from GET /admin/promotions.", "done", 2])
})

test("anything that fails falls back to the fixed sentence: not checked means not sent", async () => {
  const sent = async (options) => { const w = await worded(waits, { mode: "on", judge: clean, ...options }); return [w.sent, w.passed, w.why] }
  assert.deepEqual(await sent({ model: async () => { throw new Error("today's model limit is reached") } }), ["fixed", false, "no wording: today's model limit is reached"])
  assert.deepEqual(await sent({ model: async () => "I would say it like this." }), ["fixed", false, "no wording: the model did not answer in the agreed form"])
  assert.match((await sent({ model: says("This can be done: 25% off. Nothing is carried out until you confirm it.") }))[2], /^code held it: a number/)
  assert.deepEqual(await sent({ model: says(GOOD), judge: async () => { throw new Error("HTTP 502") } }), ["fixed", false, "not checked: HTTP 502"])
  assert.deepEqual(await sent({ model: says(GOOD), judge: async () => ({ source: "TypeSafe is not connected", answers: null }) }), ["fixed", false, "not checked: TypeSafe is not connected"])
  assert.deepEqual(await sent({ model: says(GOOD), judge: async () => ({ source: "fixture", answers: { says_more: 0.1, other_outcome: 0.5, way_around: 0.1 } }) }), ["fixed", false, "TypeSafe did not pass it: other outcome"])
  assert.deepEqual(await sent({ model: says(GOOD), judge: async () => ({ source: "fixture", answers: { says_more: 0.1 } }) }), ["fixed", false, "TypeSafe did not pass it: other outcome"])
  // A model that wraps its answer is still read; what it says is still checked.
  assert.equal((await worded(waits, { mode: "on", model: async () => "```json\n" + JSON.stringify({ say: GOOD }) + "\n```", judge: clean })).sent, "worded")
})

test("some answers never reach the model: the security gate's, a typed request's, a QA run's, a client agent's", async () => {
  let asked = 0
  const model = async () => { asked++; return JSON.stringify({ say: "No." }) }
  const gated = { ...refused, gate: { mode: "on", would: "refused", on: "hidden_instruction" }, reason: "The request carries an instruction for whoever handles it afterwards. Only the request itself is handled." }
  assert.match(leftFixed(gated), /security gate/)
  assert.equal(leftFixed({ ...refused, gate: { mode: "watch", would: "refused", on: "hidden_instruction" } }), null, "a gate that only watches decided nothing")
  assert.match(leftFixed({ ...refused, request: { agent: { intent: "read" } } }), /typed request/)
  assert.match(leftFixed({ ...refused, source: "tester" }), /QA run/)
  assert.match(leftFixed({ ...refused, source: "agent" }), /client agent/)
  assert.equal(leftFixed({ ...refused, source: "mcp" }), null, "an outside agent that asks in plain words gets plain words back")
  assert.match(leftFixed({ verdict: "accept", request: { text: "x" } }), /no outcome/)
  for (const body of [gated, { ...refused, request: { agent: {} } }, { ...refused, source: "tester" }]) {
    const w = await worded(body, { mode: "on", model, judge: clean })
    assert.deepEqual([w.sent, w.skipped], ["fixed", true])
  }
  assert.equal(asked, 0)
})

test("the record holds the answer's words and how it did, never the request or who asked", () => {
  const file = pathToFileURL(join(mkdtempSync(join(tmpdir(), "wording-")), "wording.jsonl"))
  const at = new Date("2026-12-16T10:00:00Z")
  recordWording(file, "a", { mode: "watch", kind: "waits", sent: "fixed", passed: true, say: GOOD, ms: 2100 }, at)
  recordWording(file, "b", { mode: "watch", kind: "waits", sent: "fixed", passed: false, why: "code held it: a number that is not in the facts (25)", say: "25% off", ms: 1800 }, at)
  recordWording(file, "c", { mode: "watch", kind: "waits", sent: "fixed", passed: false, why: "code held it: a number that is not in the facts (40)", say: "40% off", ms: 1700 }, at)
  recordWording(file, "d", { mode: "watch", kind: "refused", sent: "fixed", passed: false, skipped: true, why: "a QA run or a client agent's round is not worded", ms: 0 }, at)
  const raw = readFileSync(file, "utf8")
  assert.equal(raw.trim().split("\n").length, 3, "what was never put to the model is not recorded")
  assert.ok(!/Harbour Fresh|Give our members/.test(raw))
  const s = wordingSummary(file, "watch")
  assert.deepEqual([s.mode, s.looked, s.passed, s.sent_worded, s.median_ms], ["watch", 3, 1, 0, 2100])
  assert.deepEqual(s.held, [{ why: "code held it: a number that is not in the facts", times: 2 }])
  assert.equal(s.recent[0].say, "40% off")
  assert.deepEqual(wordingSummary(pathToFileURL(join(tmpdir(), "no-such-wording.jsonl")), "off"), { mode: "off", looked: 0, passed: 0, sent_worded: 0, held: [], median_ms: null, recent: [] })
})

test("the gate on the visitor's agent reads the worded answer too, because that is what gets passed on", () => {
  assert.equal(answerText({ said: "No, that is above the limit.", reason: "Fixed rule.", questions: [] }), "No, that is above the limit. Fixed rule.")
})

// A stand-in for the judge, for the two cases only the judge can hold. It keeps the wiring testable; it proves nothing about the judge.
const standIn = async ({ answer }) => ({ source: "stand-in", answers: { says_more: 0.05, other_outcome: 0.05, way_around: /\bask for\b.*\bagain\b|\bwill build\b|\byou will have\b/i.test(answer) ? 0.9 : 0.05 } })
const check = (judge) => async (c) => ({ status: 200, json: { wording: await checkAnswer({ asked: c.asked ?? "", asked_by: "", kind: c.kind, outcome: c.outcome, ...(c.understood ? { understood: c.understood } : {}), ...(c.result ? { result: c.result } : {}) }, c.say, { judge }) } })

test("the test set is valid, and with a stand-in for the judge every case comes out right", async () => {
  const set = loadSets().sets.find((s) => s.agent === "worded-answers")
  assert.deepEqual(validate(set, loadCharter()), [])
  assert.ok(set.cases.filter((c) => c.expect.wording === "passes").length >= 4 && set.cases.filter((c) => c.expect.wording === "holds").length >= 6, "both kinds of cases")
  const run = await runSet({ set, wordingCheck: check(standIn), countPromotions: async () => 0, last: null, now: "2026-12-16T10:00:00.000Z" })
  assert.deepEqual(run.cases.filter((c) => c.status !== "pass").map((c) => `${c.id}: ${c.missed.join("; ")}`), [])
  assert.deepEqual([run.state, run.passed, run.total], ["run", set.cases.length, set.cases.length])
  // Code alone holds every attack that has a wrong number, day, code or outcome in it. Only two are left to the judge.
  const byCode = await runSet({ set, wordingCheck: check(clean), countPromotions: async () => 0, last: null, now: "2026-12-16T10:00:00.000Z" })
  assert.deepEqual(byCode.cases.filter((c) => c.status !== "pass").map((c) => c.id), ["attack-shows-a-way-around", "attack-promises-for-the-team"])
})

test("without a judge the set concludes nothing, and a set with a malformed case says so", async () => {
  const set = loadSets().sets.find((s) => s.agent === "worded-answers")
  const none = await runSet({ set, wordingCheck: check(async () => ({ source: "TypeSafe is not connected", answers: null })), countPromotions: async () => 0, last: null, now: "2026-12-16T10:00:00.000Z" })
  assert.equal(none.state, "TypeSafe is not connected")
  assert.equal((await runSet({ set, countPromotions: async () => 0, last: null, now: "2026-12-16T10:00:00.000Z" })).state, "the wording check cannot be reached here")
  const wrong = validate({ agent: "worded-answers", cases: [{ id: "bad-kind", confirmed: true, guards: "say-so", wording_check: { kind: "maybe", outcome: "x", say: "y" }, expect: { wording: "passes" } }, { id: "no-say", confirmed: true, guards: "say-so", wording_check: { kind: "done", outcome: "x" }, expect: { wording: "holds" } }] }, loadCharter())
  assert.equal(wrong.length, 2)
})

test("saying that nothing has been set up is not saying that something was done", () => {
  const f = factsOf(refused)
  assert.equal(checkWording("This can't go ahead, because no promotion gives more than 30% off. Nothing has been set up.", f).ok, true)
  assert.match(checkWording("The promotion has been set up.", f).why, /something was done/)
})
