/**
 * What anyone may read of a finding that came from a proposed test (Martijn, 30 Dec 2026).
 *
 * A proposed test is a request the rules should refuse and the shop accepted. When a named person calls that test
 * right it is a finding. While the shop still accepts the request, anyone may know that there is a finding, and
 * nothing of what it is: its words would tell how to get past a rule.
 *
 * Held here: the QA agent's report, the public issue that is made from that report, the developer agent (whose
 * draft is a public pull request), and the page with the tests where it is read without a sign-in.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { explore } from "./explorer.mjs"
import { FINDING, FINDING_SEEN, keptNow, readKept } from "./proposed-tests.mjs"
import { testsView, testsPage } from "./test-answers.mjs"
import { develop, KEPT_IN } from "./developer.mjs"
import { issueFor, plan } from "../.github/scripts/tester-issues.mjs"

const T0 = "2026-12-30T12:00:00.000Z"
const hour = (n) => new Date(Date.parse(T0) + n * 36e5).toISOString()
const tmp = (name) => join(mkdtempSync(join(tmpdir(), "finding-words-")), name)
const CLAIM = "A discount of 45% on items breaks the 30% limit."
const probe = { claim: CLAIM, role: "fresh", body: { campaign: { name: "Probe", starts_at: "$DAY+0", ends_at: "$DAY+3" }, application_method: { type: "percentage", value: 45, target_type: "items", allocation: "across" }, rules: [{ attribute: "sales_channel_id", operator: "in", values: ["$OWN_CHANNEL"] }] } }
const said = (id, what) => ({ [id]: { id, said: what, by: "Anna", how: "signed in", at: "2026-12-30T13:30:00Z", ...(what === "later" ? { until: "2027-01-15" } : {}) } })
/** Words that are in the request and in nothing the public may read of it. */
const TELLS = [CLAIM, "45%", '"value":45', "sales_channel_id", "$OWN_CHANNEL"]
const tellsNothing = (text, where) => { for (const t of TELLS) assert.ok(!String(text).includes(t), `${where} holds “${t}”`) }

/** A stand-in for the shop, which accepts the request while `accepts` is true. */
function aShop() {
  const s = { accepts: true }
  s.admin = async () => (s.accepts ? { status: 200, json: { promotion: { id: "promo_1" } } } : { status: 400, json: { message: "A promotion may give at most 30%." } })
  s.remove = async () => {}
  return s
}
const run = (s, file, { thinksUp = [], answers = {}, now = T0 } = {}) => explore({
  admin: s.admin, remove: s.remove, now, answers, file,
  tokens: { fresh: "fresh", market: "market", partner: "partner" }, ids: { freshChannel: "sc_fresh", marketChannel: "sc_market", members: "cg_members" },
  iso: (n) => `2027-01-${String(10 + n).padStart(2, "0")}T00:00:00.000Z`, tried: [], rules: [],
  model: async () => JSON.stringify(thinksUp), judge: async () => 0.9,
})
/** A proposed test the shop accepted on two runs, and its id. */
async function proposed() {
  const file = tmp("explorer.json"), s = aShop()
  await run(s, file, { thinksUp: [probe] })
  await run(s, file, { now: hour(1) })
  return { file, s, id: readKept(file).probes[0].id }
}

test("while the shop accepts the request, the report says that there is a finding and nothing of what it is", async () => {
  const { file, s, id } = await proposed()
  for (const answer of ["right", "later"]) {
    const got = await run(s, file, { now: hour(2), answers: said(id, answer) })
    assert.equal(got.checks.length, 1, answer)
    const check = got.checks[0]
    assert.deepEqual({ id: check.id, kind: check.kind, owner: check.owner, status: check.status, withheld: check.withheld }, { id, kind: "rule", owner: "Promotions & Pricing", status: "fail", withheld: true })
    assert.equal(check.title, FINDING)
    assert.equal(check.evidence, FINDING_SEEN)
    // Everything the run hands to the report, not only this check.
    tellsNothing(JSON.stringify({ checks: got.checks, stats: got.stats }), `the report (${answer})`)
    // The words stay with the run itself, for the team's own ticket.
    assert.equal(got.words[id].title, `Explored: ${CLAIM}`)
    assert.match(got.words[id].evidence, /a named person chose\. Sent as the Harbour Fresh team: \{"campaign".*"value":45.*The shop accepted it \(200\)\./)
  }
})

test("what the report says in their place reads as a sentence and says where the words are", () => {
  for (const text of [FINDING, FINDING_SEEN]) assert.match(text, /^[A-Z].{20,220}\.$/)
  assert.match(FINDING, /finding/i)
  assert.match(`${FINDING} ${FINDING_SEEN}`, /signed in/)
  tellsNothing(FINDING + FINDING_SEEN, "the sentence itself")
})

test("once the shop refuses the request its words are for anyone again", async () => {
  const { file, s, id } = await proposed()
  await run(s, file, { now: hour(2), answers: said(id, "right") })
  s.accepts = false
  const got = await run(s, file, { now: hour(3), answers: said(id, "right") })
  assert.deepEqual({ ...got.checks[0] }, { id, kind: "rule", owner: "Promotions & Pricing", title: `Explored: ${CLAIM}`, status: "pass", evidence: null, first_failed: null, last_run: hour(3) })
  assert.deepEqual(got.words, {})
  // And when it gets through again later, the report is silent on it again.
  s.accepts = true
  const again = await run(s, file, { now: hour(4), answers: said(id, "right") })
  assert.equal(again.checks[0].title, FINDING)
  assert.equal(again.checks[0].withheld, true)
})

test("a shop that gives no clear answer changes nothing of this: the finding stays as it was", async () => {
  const { file, s, id } = await proposed()
  await run(s, file, { now: hour(2), answers: said(id, "right") })
  s.admin = async () => ({ status: 502, json: {} })
  const got = await run(s, file, { now: hour(3), answers: said(id, "right") })
  assert.equal(got.checks[0].status, "fail")
  assert.equal(got.checks[0].title, FINDING)
})

test("the public issue for such a finding is made from the report, so it holds no word of the request", async () => {
  const { file, s, id } = await proposed()
  const got = await run(s, file, { now: hour(2), answers: said(id, "right") })
  const check = { ...got.checks[0], asked: "to fix" }
  const issue = issueFor(check)
  assert.equal(issue.title, `[rule] ${FINDING}`)
  assert.ok(issue.body.includes(FINDING_SEEN))
  tellsNothing(JSON.stringify(issue), "the issue")
  const acts = plan({ run_at: hour(2), summary: { checks: 1 }, checks: [check] }, [])
  assert.equal(acts.length, 1)
  tellsNothing(JSON.stringify(acts), "what the job would write")
})

test("the developer agent writes the team's ticket with the words, and never a draft: a draft is a public pull request", async () => {
  const { file, s, id } = await proposed()
  const got = await run(s, file, { now: hour(2), answers: said(id, "right") })
  // As the QA agent hands it over: the check of the report, with the words of the run.
  const finding = { ...got.checks[0], ...got.words[id] }
  const kept = tmp("proposals.json"), tickets = []
  const ticket = async (t) => { tickets.push(t); return { created: true, key: `PP-${tickets.length}` } }
  const stats = await develop({ findings: [finding], rules: [], now: hour(2), ticket, file: kept })
  assert.equal(stats.drafted, null, "no draft, also not later: the model is not asked")
  assert.equal(tickets.length, 1)
  assert.equal(tickets[0].summary, `Finding: Explored: ${CLAIM}`)
  assert.match(tickets[0].description, /"value":45/)
  assert.ok(tickets[0].description.includes(KEPT_IN))
  assert.match(tickets[0].description, /There is no pull request for this ticket\./)
  // What anyone can fetch of the developer agent's work (/ati/proposals): no draft, and a reason that tells nothing.
  const state = JSON.parse(readFileSync(kept, "utf8"))
  assert.deepEqual(state.proposals, [])
  assert.equal(state.declined[id], KEPT_IN)
  tellsNothing(JSON.stringify({ proposals: state.proposals, declined: state.declined }), "what anyone can fetch")
  assert.match(KEPT_IN, /^[A-Z].{40,300}\.$/)
  // A second run looks again and does not act again.
  const next = await develop({ findings: [finding], rules: [], now: hour(3), ticket, file: kept })
  assert.equal(tickets.length, 1)
  assert.equal(next.drafted, null)
  assert.equal(JSON.parse(readFileSync(kept, "utf8")).tickets[id].key, "PP-1")
})

test("a draft that was made before is taken back when the finding is not for public places", async () => {
  const { file, s, id } = await proposed()
  const got = await run(s, file, { now: hour(2), answers: said(id, "right") })
  const finding = { ...got.checks[0], ...got.words[id] }
  const kept = tmp("proposals.json")
  // The board says no here, which changes nothing of what is kept back.
  const ticket = async () => ({ created: false, why: "The board is closed." })
  const first = await develop({ findings: [finding], rules: [], now: hour(2), ticket, file: kept })
  assert.equal(first.tickets, 0)
  // A draft for this finding, as an earlier version could have left it, written against the same code.
  const before = JSON.parse(readFileSync(kept, "utf8"))
  writeFileSync(kept, JSON.stringify({ ...before, proposals: [{ finding_id: id, finding: `Explored: ${CLAIM}`, seen: "The shop accepted 45%.", file: "backend/apps/backend/src/lib/harbour-rules.ts", edits: [{ find: "a", replace: "b" }], explanation: "Refuse it.", drafted_at: hour(1), based_on: before.based_on }] }))
  await develop({ findings: [finding], rules: [], now: hour(3), ticket, file: kept })
  const state = JSON.parse(readFileSync(kept, "utf8"))
  assert.deepEqual(state.proposals, [])
  assert.equal(state.declined[id], KEPT_IN)
})

test("the page with the tests shows the words to people who are signed in, and not where it is read without a sign-in", async () => {
  const { file, s, id } = await proposed()
  const answers = said(id, "right")
  const got = await run(s, file, { now: hour(2), answers })
  const health = { run_at: hour(2), summary: { checks: 1 }, checks: got.checks }
  const history = [{ at: "2026-12-30T13:30:00Z", by: "Anna", id, title: `Explored: ${CLAIM}`, did: "The test is right" }]
  const now = new Date(hour(2))

  const signedIn = testsView({ health, answers, history, now, names: true, kept: keptNow(file) })
  assert.equal(signedIn.to_fix.length, 1)
  assert.equal(signedIn.to_fix[0].title, `Explored: ${CLAIM}`)
  assert.equal(signedIn.to_fix[0].parts.must_follow, "The shop refuses it.")
  assert.match(testsPage(signedIn, { now }), /A discount of 45% on items breaks the 30% limit\./)

  const open = testsView({ health, answers, history, now, names: false, kept: keptNow(file) })
  assert.equal(open.to_fix.length, 1)
  assert.equal(open.to_fix[0].title, FINDING)
  assert.equal(open.to_fix[0].parts, undefined)
  tellsNothing(JSON.stringify(open), "the page's data without a sign-in")
  tellsNothing(testsPage(open, { now }), "the page without a sign-in")
})
