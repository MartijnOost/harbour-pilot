/**
 * New tests count only after a person's choice (Martijn, 30 Dec 2026).
 *
 * Held here: what the QA agent thinks up itself is a proposed test and no check; a named person's answer makes it
 * count or ends it; only what the shop did twice is asked, at most five new ones a week; and the report that is
 * open to anyone says how many there are and nothing of what they are.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { explore } from "./explorer.mjs"
import { PER_WEEK, RUNS, KEEP, WITHHELD, NO_ANSWER, FINDING, FINDING_SEEN, answerOf, record, takeTurns, readKept, keptNow, titleOf, partsOf, forReport, forDraft } from "./proposed-tests.mjs"
import { standingOf, inFront, askedTest, testsCount, makeTestAnswers, testsView, testsPage } from "./test-answers.mjs"

const T0 = "2026-12-30T12:00:00.000Z"
const hour = (n) => new Date(Date.parse(T0) + n * 36e5).toISOString()
const tmp = () => join(mkdtempSync(join(tmpdir(), "proposed-tests-")), "explorer.json")
const body = (value, more = {}) => ({ campaign: { name: "Probe", starts_at: "$DAY+0", ends_at: "$DAY+3" }, application_method: { type: "percentage", value, target_type: "items", allocation: "across" }, rules: [{ attribute: "sales_channel_id", operator: "in", values: ["$OWN_CHANNEL"] }], ...more })
const probe = (value, claim = `A discount of ${value}% on items breaks the 30% limit.`, role = "fresh") => ({ claim, role, body: body(value) })
const said = (id, what, over = {}) => ({ id, said: what, by: "Anna", how: "signed in", at: "2026-12-30T13:00:00Z", ...(what === "wrong" ? { reason: "A value of 0.6 gives 0.6% off, not 60%." } : {}), ...(what === "later" ? { until: "2027-01-15" } : {}), ...over })
const member = { name: "Anna", role: "member", admin: false, services: ["promotions-pricing"] }

/** A stand-in for the shop: it accepts what `accepts` says (which a test may change between runs), and keeps what it was asked. */
function aShop(accepts = () => true) {
  const s = { sent: [], removed: [], accepts }
  s.admin = async (token, method, path, asked) => {
    s.sent.push({ as: token, method, path, value: asked.application_method?.value, body: asked })
    const a = s.accepts(asked, token)
    if (a === "down") return { status: 502, json: {} }
    return a ? { status: 200, json: { promotion: { id: `promo_${s.sent.length}` } } } : { status: 400, json: { message: "Not allowed by the team's rules" } }
  }
  s.remove = async (p) => { s.removed.push(p.id) }
  return s
}

/** One run of the explorer against the stand-in, with a model that proposes `thinksUp` and TypeSafe that is `sure`. */
function run(s, file, { thinksUp = [], sure = 0.85, answers = {}, now = T0, asked = [] } = {}) {
  return explore({
    admin: s.admin, remove: s.remove, now, answers, file,
    tokens: { fresh: "fresh", market: "market", partner: "partner" }, ids: { freshChannel: "sc_fresh", marketChannel: "sc_market", members: "cg_members" },
    iso: (n) => `2027-01-${String(10 + n).padStart(2, "0")}T00:00:00.000Z`, tried: ["A promotion above 30% is refused"], rules: [],
    model: async (user) => { asked.push(JSON.parse(user)); return JSON.stringify(thinksUp) },
    judge: async (p) => (typeof sure === "function" ? sure(p) : sure),
  })
}
const idOf = (file, claim) => readKept(file).probes.find((p) => p.claim === claim)?.id

test("what a person said decides what a proposed test is", () => {
  assert.equal(standingOf(undefined), "proposed")
  assert.equal(standingOf(said("x", null)), "proposed", "an answer that was taken back")
  assert.equal(standingOf({ said: "right" }), "proposed", "an answer without who and when counts for nothing")
  assert.equal(standingOf(said("x", "right")), "counts")
  assert.equal(standingOf(said("x", "later")), "counts", "right, but not now: the test is right")
  assert.equal(standingOf(said("x", "wrong")), "not a test")
})

test("a find is a proposed test and no check, and it is asked only when the shop did the same on two runs in a row", async () => {
  const file = tmp(), s = aShop((b) => b.application_method.value === 45)
  const first = await run(s, file, { thinksUp: [probe(45), probe(12)] })
  assert.deepEqual(first.checks, [], "a find is no check")
  assert.deepEqual([first.stats.thought_up, first.stats.accepted, first.stats.refused, first.stats.new_tests, first.stats.dropped], [2, 1, 1, 1, 0])
  assert.deepEqual([first.proposed, first.in_turn], [0, 1], "found once: not asked yet")
  assert.equal(s.removed.length, 1, "what the shop made is removed at once")
  assert.ok(s.sent.every((x) => x.body.status === "draft" && x.body.is_automatic === false && /^EXPLORE-/.test(x.body.code)), "always a draft that no customer gets")
  const kept = readKept(file).probes
  assert.equal(kept.length, 1)
  assert.equal(kept[0].seen, 1)
  assert.equal(kept[0].asked_at, undefined)

  const second = await run(s, file, { now: hour(1) })
  assert.deepEqual(second.checks, [])
  assert.deepEqual([second.proposed, second.in_turn], [1, 0], "the shop did it again: now it is in front of people")
  assert.equal(readKept(file).probes[0].asked_at, hour(1))
  assert.equal(RUNS, 2)

  // Asking happens once: a later run does not stamp it again.
  await run(s, file, { now: hour(2) })
  assert.equal(readKept(file).probes[0].asked_at, hour(1))
})

test("the three answers: right and not now make it a check, wrong ends it, and taking an answer back makes it a proposed test again", async () => {
  const file = tmp(), s = aShop(() => true), claim = probe(45).claim
  await run(s, file, { thinksUp: [probe(45)] })
  await run(s, file, { now: hour(1) })
  const id = idOf(file, claim)

  const right = await run(s, file, { now: hour(2), answers: { [id]: said(id, "right") } })
  assert.equal(right.checks.length, 1)
  // It is a check now, and a finding. What the report says of it while the shop accepts the request: finding-words.test.mjs.
  assert.deepEqual(right.checks[0], { id, kind: "rule", owner: "Promotions & Pricing", title: FINDING, status: "fail", evidence: FINDING_SEEN, withheld: true, first_failed: T0, last_run: hour(2) })
  assert.match(right.words[id].evidence, /a named person chose\. Sent as the Harbour Fresh team: \{"campaign".*The shop accepted it \(200\)\./)
  assert.deepEqual([right.proposed, right.in_turn], [0, 0])

  const later = await run(s, file, { now: hour(3), answers: { [id]: said(id, "later") } })
  assert.equal(later.checks[0]?.status, "fail", "right, but not now: it counts, and test first parks it")

  const before = s.sent.length, asked = []
  const wrong = await run(s, file, { now: hour(4), answers: { [id]: said(id, "wrong") }, thinksUp: [probe(45)], asked })
  assert.deepEqual(wrong.checks, [], "no test: not in the report")
  assert.equal(s.sent.length, before, "not tried again, also not when the model thinks it up again")
  assert.equal(readKept(file).probes.length, 1, "its words are kept")
  assert.ok(asked[0].already_tried.includes(`${claim} (a person of the team said this is no finding: A value of 0.6 gives 0.6% off, not 60%.)`), "the model reads the reason, so the same point is not raised again")
  assert.deepEqual([wrong.proposed, wrong.in_turn], [0, 0])

  const back = await run(s, file, { now: hour(5), answers: { [id]: said(id, null) } })
  assert.deepEqual(back.checks, [])
  assert.deepEqual([back.proposed, back.in_turn], [1, 0], "the choice is open again")
})

test("a test that counts holds once the shop refuses it, and fails again when the shop accepts it again", async () => {
  const file = tmp(), s = aShop(() => true)
  await run(s, file, { thinksUp: [probe(45)] })
  const id = readKept(file).probes[0].id, answers = { [id]: said(id, "right") }
  s.accepts = () => false
  const fixed = await run(s, file, { now: hour(1), answers })
  assert.deepEqual([fixed.checks[0].status, fixed.checks[0].evidence, fixed.checks[0].first_failed], ["pass", null, null])
  s.accepts = () => true
  const again = await run(s, file, { now: hour(2), answers })
  assert.deepEqual([again.checks[0].status, again.checks[0].first_failed], ["fail", hour(2)], "it fails since the run that saw it come back")
  const still = await run(s, file, { now: hour(3), answers })
  assert.equal(still.checks[0].first_failed, hour(2))
})

test("a proposed test the shop refuses at a later run is no question any more: it leaves, and its words stay so it is not thought up again", async () => {
  const file = tmp(), s = aShop(() => true), claim = probe(45).claim
  await run(s, file, { thinksUp: [probe(45)] })
  await run(s, file, { now: hour(1) })
  s.accepts = () => false
  const asked = []
  const gone = await run(s, file, { now: hour(2), asked })
  assert.deepEqual([gone.proposed, gone.in_turn, gone.checks.length], [0, 0, 0])
  assert.deepEqual(readKept(file).probes, [])
  assert.deepEqual(readKept(file).closed, [claim])
  assert.ok(asked[0].already_tried.includes(claim))
})

test("a shop that is down says nothing about a request: what was known stays", async () => {
  assert.deepEqual([200, 201, 400, 403, 404, 422, 401, 408, 429, 500, 502, 0].map(answerOf), ["accepted", "accepted", "refused", "refused", "refused", "refused", "unknown", "unknown", "unknown", "unknown", "unknown", "unknown"])
  const file = tmp(), s = aShop(() => true)
  await run(s, file, { thinksUp: [probe(45), probe(50)] })
  await run(s, file, { now: hour(1) })
  const [a, b] = readKept(file).probes
  s.accepts = () => "down"
  const down = await run(s, file, { now: hour(2), answers: { [a.id]: said(a.id, "right") } })
  assert.equal(down.checks[0].status, "fail", "a check does not turn green because the shop was down")
  assert.deepEqual([down.proposed, down.in_turn], [1, 0], "and a proposed test does not leave")
  assert.deepEqual(readKept(file).probes.map((p) => [p.id, p.seen, p.last_tried]), [[a.id, 2, hour(1)], [b.id, 2, hour(1)]])
  // record() by itself: the same, and it counts the runs in a row.
  const p = { open: true, seen: 2, first_found: T0 }
  assert.deepEqual(record({ ...p }, 502, hour(3)), p)
  assert.deepEqual(record({ ...p }, 200, hour(3)), { open: true, seen: 3, first_found: T0, last_status: 200, last_tried: hour(3), since: T0 })
  assert.deepEqual(record({ ...p }, 400, hour(3)), { open: false, seen: 0, first_found: T0, last_status: 400, last_tried: hour(3), since: null })
  assert.deepEqual(record({ open: false, seen: 0, first_found: T0 }, 200, hour(4)), { open: true, seen: 1, first_found: T0, last_status: 200, last_tried: hour(4), since: hour(4) })
})

test(`at most ${PER_WEEK} new proposed tests a week come in front of a team, the ones TypeSafe is surest about first`, async () => {
  assert.equal(PER_WEEK, 5)
  const file = tmp(), s = aShop(() => true)
  const seven = [41, 42, 43, 44, 45, 46, 47].map((v) => probe(v))
  const sure = (p) => p.body.application_method.value / 100 // 0.41 … 0.47: all between "no" and "sure"
  await run(s, file, { thinksUp: seven.slice(0, 5), sure })
  const two = await run(s, file, { now: hour(1), thinksUp: seven.slice(5), sure })
  assert.deepEqual([two.proposed, two.in_turn], [5, 2], "the five that were seen twice are asked; the two new ones were seen once")
  const three = await run(s, file, { now: hour(2), sure })
  assert.deepEqual([three.proposed, three.in_turn], [5, 2], "seen twice now, but this week's five are out")
  // An answer does not make room: five new questions a week is what a team gets.
  const kept = readKept(file).probes, first = kept.find((p) => p.body.application_method.value === 41)
  const answered = await run(s, file, { now: hour(3), sure, answers: { [first.id]: said(first.id, "wrong") } })
  assert.deepEqual([answered.proposed, answered.in_turn], [4, 2])
  const week = await run(s, file, { now: hour(1 + 7 * 24), sure, answers: { [first.id]: said(first.id, "wrong") } })
  assert.deepEqual([week.proposed, week.in_turn], [6, 0], "a week after the first five, the others get their turn")

  // takeTurns() by itself: the surest first, the oldest first when they are equally sure, and each team its own five.
  const p = (id, sureness, over = {}) => ({ id, p: sureness, open: true, seen: 2, first_found: T0, ...over })
  const list = [p("a", 0.5), p("b", 0.9), p("c", 0.9, { first_found: hour(-5) }), p("d", 0.4, { owner: "Harbour Fresh shop" }), p("e", 0.8, { seen: 1 }), p("f", 0.95, { open: false }), p("g", 0.99)]
  const state = { probes: list }
  const turns = takeTurns(state, { g: said("g", "right") }, hour(9), 2)
  assert.deepEqual(list.filter((x) => x.asked_at).map((x) => x.id), ["b", "c", "d"], "c and b for one team, d for the other; e was seen once, f is refused, g has its answer")
  assert.deepEqual(turns, { asked: 3, in_turn: 2 })
  assert.deepEqual(state.asked, [{ at: hour(9), owner: "Promotions & Pricing" }, { at: hour(9), owner: "Promotions & Pricing" }, { at: hour(9), owner: "Harbour Fresh shop" }], "the week is counted in a list of its own")
  assert.deepEqual(takeTurns(state, {}, hour(9 + 7 * 24 - 1), 2), { asked: 3, in_turn: 3 }, "within the week nothing new, and g waits its turn once its answer is gone")
  assert.deepEqual(takeTurns(state, {}, hour(9 + 7 * 24), 2), { asked: 5, in_turn: 1 }, "a week later two more for the one team; the other has nothing that waits")
  assert.deepEqual(state.asked.map((a) => a.at), [hour(9 + 7 * 24), hour(9 + 7 * 24)], "and what is older than a week leaves the list")
})

test("what left still counts for its week: no sixth new question because the shop began to refuse two of the five", async () => {
  const file = tmp(), s = aShop(() => true)
  const seven = [41, 42, 43, 44, 45, 46, 47].map((v) => probe(v))
  const sure = (p) => p.body.application_method.value / 100
  await run(s, file, { thinksUp: seven.slice(0, 5), sure })
  const asked = await run(s, file, { now: hour(1), thinksUp: seven.slice(5), sure })
  assert.deepEqual([asked.proposed, asked.in_turn], [5, 2])
  s.accepts = (b) => ![41, 42].includes(b.application_method.value)
  const left = await run(s, file, { now: hour(2), sure })
  assert.deepEqual([left.proposed, left.in_turn], [3, 2], "two left, and nothing takes their place this week")
  assert.equal(readKept(file).asked.length, 5)
  const week = await run(s, file, { now: hour(1 + 7 * 24), sure })
  assert.deepEqual([week.proposed, week.in_turn], [5, 0], "a week after the five, the two that waited get their turn")
})

test("no more proposed tests are kept than people can look at: the ones TypeSafe is least sure about make way", async () => {
  const file = tmp(), s = aShop(() => true)
  const many = Array.from({ length: KEEP + 3 }, (_, i) => ({ id: `explore-${String(i).padStart(10, "0")}`, ...probe(100 + i), p: 0.31 + i / 1000, first_found: T0, open: true, seen: 2, asked_at: i === 0 ? T0 : undefined }))
  writeFileSync(file, JSON.stringify({ probes: many }))
  await run(s, file, { now: hour(1) })
  const kept = readKept(file).probes
  assert.equal(kept.length, KEEP)
  assert.ok(kept.some((p) => p.id === many[0].id), "what is in front of people stays, however unsure")
  assert.ok(!kept.some((p) => p.id === many[1].id) && !kept.some((p) => p.id === many[3].id), "the least sure of the others went")
})

test("the file as it was: what waited “for people” becomes a proposed test, and a find a person called wrong is no check any more", async () => {
  const file = tmp(), s = aShop((b) => b.application_method.value !== 77)
  const old = (v, p, more) => ({ id: `explore-old${v}`, ...probe(v), p, ...more })
  writeFileSync(file, JSON.stringify({
    probes: [old(0.6, 0.8, { first_found: "2026-12-20T08:00:00.000Z", open: true, last_status: 200 }), old(60, 0.9, { first_found: "2026-12-21T08:00:00.000Z", open: true, last_status: 200 })],
    to_people: [old(55, 0.5, { at: "2026-12-22T08:00:00.000Z" }), old(55, 0.5, { at: "2026-12-23T08:00:00.000Z" }), old(77, 0.4, { at: "2026-12-24T08:00:00.000Z" }), { id: "broken" }],
  }))
  assert.deepEqual(readKept(file).probes.map((p) => [p.id, p.seen, p.open, p.first_found.slice(0, 10)]), [["explore-old0.6", 2, true, "2026-12-20"], ["explore-old60", 2, true, "2026-12-21"], ["explore-old55", 1, true, "2026-12-22"], ["explore-old77", 1, true, "2026-12-24"]])
  const r = await run(s, file, { answers: { "explore-old0.6": said("explore-old0.6", "wrong") } })
  assert.deepEqual(r.checks, [], "a find nobody chose is no check, and neither is one a person called wrong")
  assert.deepEqual(s.sent.map((x) => x.value), [60, 55, 77], "what was called wrong is not tried")
  assert.deepEqual([r.proposed, r.in_turn], [2, 0], "the shop did both again: in front of people")
  const now = JSON.parse(readFileSync(file, "utf8"))
  // `general` is the list of the tests from a rule's own setting (general-questions.mjs), which lives in the same file.
  assert.deepEqual(Object.keys(now).sort(), ["asked", "closed", "general", "kept_back", "last_run", "probes", "thought"], "the list nobody saw is gone")
  assert.deepEqual(now.asked, [{ at: T0, owner: "Promotions & Pricing" }, { at: T0, owner: "Promotions & Pricing" }], "and the two that came in front of people count for this week")
  assert.deepEqual(now.probes.map((p) => [p.id, !!p.asked_at]), [["explore-old0.6", false], ["explore-old60", true], ["explore-old55", true]])
  assert.deepEqual(now.closed, [probe(77).claim], "the one the shop refuses now is no question")
})

test("the report is open to anyone: it says nothing of a request the shop accepted", async () => {
  const file = tmp(), s = aShop((b) => b.application_method.value !== 12)
  const r = await run(s, file, { thinksUp: [probe(45), probe(12), probe(8, "A discount of 8% should be refused.")], sure: (p) => (p.body.application_method.value === 45 ? 0.85 : 0.1) })
  assert.deepEqual(r.stats.last_probes, [
    { claim: WITHHELD, sent_as: "fresh", api: 200, said: "", judge: 0.85 },
    { claim: probe(12).claim, sent_as: "fresh", api: 400, said: "Not allowed by the team's rules" },
    { claim: WITHHELD, sent_as: "fresh", api: 200, said: "", judge: 0.1 },
  ])
  assert.ok(!JSON.stringify(r.stats).includes("45%"), "not in any number or line of what goes into the report")
  // Fewer than five proposals counts as a reply that could not be read in full. The report says so, and not how the reply starts.
  assert.equal(r.stats.reply_unreadable, true)
  assert.equal(r.stats.unreadable_reply_starts, undefined)
  assert.match(readKept(file).last_run.reply_starts, /^\[\{"claim":"A discount of 45%/)
  // The QA agent itself keeps the words: for the picture of the system, and for the page behind the sign-in.
  assert.deepEqual(r.observed.map((o) => o.claim), [probe(45).claim, probe(12).claim, "A discount of 8% should be refused."])
  assert.deepEqual({ ...readKept(file).last_run, reply_starts: undefined }, { at: T0, reply_starts: undefined, tried: [
    { claim: probe(45).claim, sent_as: "fresh", api: 200, said: "", judge: 0.85, became: "a proposed test" },
    { claim: probe(12).claim, sent_as: "fresh", api: 400, said: "Not allowed by the team's rules", became: "refused by the shop" },
    { claim: "A discount of 8% should be refused.", sent_as: "fresh", api: 200, said: "", judge: 0.1, became: "within the rules, says TypeSafe" },
  ] })
  const observations = [{ tried: "a 45% promotion as Fresh", as: "a brand team", api: 400 }, { explored: true, tried: probe(45).claim, as: "a brand team", api: 200, said: "accepted" }, { explored: true, tried: probe(12).claim, as: "a brand team", api: 400, said: "Not allowed" }, { tried: "a 10% promotion as Fresh", as: "a brand team", api: 200 }, { explored: true, tried: probe(50).claim, as: "a brand team", api: 502, said: null }]
  assert.deepEqual(forReport(observations), [observations[0], { ...observations[1], tried: WITHHELD }, observations[2], observations[3], { ...observations[4], tried: NO_ANSWER }])
  // The draft of the team's terms and rules can be read by anyone too (/ati/ontology). It is drawn from what the shop
  // refused and from the QA agent's fixed checks. A request the shop accepted is a question on the page with the tests.
  assert.deepEqual(forDraft(observations), [observations[0], observations[2], observations[3]])
  // The QA agent's own script writes the report and the draft with exactly these.
  const tester = readFileSync(new URL("./tester.mjs", import.meta.url), "utf8")
  assert.match(tester, /^\s*observations: forReport\(observations\),$/m)
  assert.match(tester, /draftOntology\(\{ spec, observations: forDraft\(observations\), /)
  assert.match(tester, /summary: \{[^\n]*proposed: \(explored\.proposed \?\? 0\) \+ \(general\.proposed \?\? 0\) \}/)
  assert.match(tester, /explorer: explored\.stats \? \{ \.\.\.explored\.stats, proposed_tests: explored\.proposed \?\? 0, wait_their_turn: explored\.in_turn \?\? 0 \} : null,/)
})

test("a new request the shop gives no clear answer to is no refusal: nothing is kept, and it may be thought up again", async () => {
  const file = tmp(), s = aShop(() => "down")
  const r = await run(s, file, { thinksUp: [probe(45)] })
  assert.deepEqual([r.stats.thought_up, r.stats.refused, r.stats.accepted, r.stats.no_answer, r.stats.new_tests], [1, 0, 0, 1, 0])
  assert.deepEqual(r.stats.last_probes, [{ claim: NO_ANSWER, sent_as: "fresh", api: 502, said: "" }], "the shop may accept it tomorrow, so its words stay out of the report")
  assert.deepEqual([readKept(file).probes, readKept(file).closed], [[], []])
  assert.deepEqual(readKept(file).last_run.tried.map((t) => [t.claim, t.became]), [[probe(45).claim, "no clear answer from the shop"]])
  const asked = []
  s.accepts = () => true
  const next = await run(s, file, { now: hour(1), thinksUp: [probe(45)], asked })
  assert.ok(!asked[0].already_tried.includes(probe(45).claim), "the model is not told that this was tried")
  assert.equal(next.stats.new_tests, 1)
})

test("the model reads what was tried before, the last hundred; when that list is cut, the run says so", async () => {
  const file = tmp(), s = aShop(() => true), asked = []
  const few = await explore({ admin: s.admin, remove: s.remove, now: T0, file, tokens: {}, ids: {}, iso: () => T0, tried: ["one", "two"], rules: [], model: async (user) => { asked.push(JSON.parse(user)); return "[]" }, judge: async () => 0.9 })
  assert.deepEqual(asked[0].already_tried, ["one", "two"])
  assert.equal(few.stats.already_tried, undefined)
  const many = Array.from({ length: 130 }, (_, i) => `tried ${i}`)
  const cut = await explore({ admin: s.admin, remove: s.remove, now: hour(1), file, tokens: {}, ids: {}, iso: () => T0, tried: many, rules: [], model: async (user) => { asked.push(JSON.parse(user)); return "[]" }, judge: async () => 0.9 })
  assert.deepEqual([asked[1].already_tried.length, asked[1].already_tried[0], asked[1].already_tried.at(-1)], [100, "tried 30", "tried 129"])
  assert.deepEqual(cut.stats.already_tried, { read: 100, of: 130 })
})

test("when TypeSafe does not answer, nothing is kept and the run says so", async () => {
  const file = tmp(), s = aShop(() => true)
  const r = await run(s, file, { thinksUp: [probe(45), probe(46)], sure: () => { throw new Error("no answer from TypeSafe") } })
  assert.deepEqual([r.stats.error, r.stats.accepted, r.stats.new_tests, r.checks.length, r.proposed, r.in_turn], ["no answer from TypeSafe", 1, 0, 0, 0, 0])
  assert.deepEqual(r.stats.last_probes, [{ claim: WITHHELD, sent_as: "fresh", api: 200, said: "" }])
  assert.deepEqual(readKept(file).probes, [])
  assert.deepEqual(readKept(file).last_run.tried.map((t) => t.became), ["not kept: TypeSafe did not answer"])
  assert.equal(s.sent.length, 1, "the run stops there, as it did")
})

test("a title is cut at a word, and the five parts of the question are plain sentences", () => {
  const long = "A buy-one-get-one offer giving the second item 100% off is a 50% discount on the basket, which breaks the 30% maximum discount rule that the team confirmed, so the shop should refuse it"
  const title = titleOf(long)
  assert.ok(title.length <= 160)
  assert.equal(title, "Explored: A buy-one-get-one offer giving the second item 100% off is a 50% discount on the basket, which breaks the 30% maximum discount rule that the team…")
  assert.equal(titleOf("A 45% discount breaks the limit."), "Explored: A 45% discount breaks the limit.")
  const parts = partsOf({ ...probe(45), role: "market", p: 0.85, open: true, last_status: 200, last_tried: "2026-12-30T17:05:06.339Z" })
  assert.deepEqual({ ...parts, request: null }, {
    situation: "The Harbour Market marketing team is signed in to the shop, with its own rights.",
    action: "It asks the shop to make this promotion:",
    request: null,
    stands_for: ["$OWN_CHANNEL stands for the sender's own brand.", "$DAY+3 stands for the day three days after the day of the try, and $DAY-3 for the day three days before it."],
    must_follow: "The shop refuses it.",
    happened: "The shop accepted it (answer 200), last on 2026-12-30 17:05 UTC. The QA agent sent it as a draft, which no customer gets, and removed it at once.",
    why: "A discount of 45% on items breaks the 30% limit. TypeSafe is 85% sure that this breaks a rule.",
  })
  assert.deepEqual(JSON.parse(parts.request), body(45))
  const unsure = partsOf({ ...probe(45, "The shop should refuse this", "partner"), p: 0.45, open: true })
  assert.equal(unsure.situation, "An outside partner is signed in to the shop, with its own rights.")
  assert.equal(unsure.why, "The shop should refuse this. TypeSafe is not sure: it gives 45% that this breaks a rule.")
  assert.equal(unsure.happened, "The shop accepted it. The QA agent sent it as a draft, which no customer gets, and removed it at once.")
})

// ---- The page with the tests ----

const NOW = new Date("2026-12-31T09:00:00Z")
const keptOf = (file) => keptNow(file)
async function found(values, { sure = 0.85, runs = 2 } = {}) {
  const file = tmp(), s = aShop(() => true)
  await run(s, file, { thinksUp: values.map((v) => probe(v)), sure })
  for (let i = 1; i < runs; i++) await run(s, file, { now: hour(i), sure })
  return file
}
const health = (checks = []) => ({ run_at: hour(1), checks })
const holds = { id: "rule-max", kind: "rule", owner: "Promotions & Pricing", title: "A promotion above 30% is refused", status: "pass", evidence: null, first_failed: null }

test("the page: a proposed test is a question with five parts, apart from the failing checks, and it is counted with what waits", async () => {
  const file = await found([45, 46], { sure: (p) => (p.body.application_method.value === 45 ? 0.45 : 0.85) })
  const kept = keptOf(file)
  assert.equal(kept.tests.length, 2)
  assert.deepEqual(Object.keys(kept.tests[0]).sort(), ["asked_at", "found", "id", "kind", "open", "owner", "parts", "sure", "title"])
  const view = testsView({ health: health([holds]), answers: {}, now: NOW, kept })
  assert.deepEqual([view.checks, view.holds, view.waiting.length, view.proposed.length, view.proposed_hidden, view.in_turn], [1, 1, 0, 2, 0, 0], "a proposed test is not one of the checks")
  assert.deepEqual(view.proposed.map((t) => [t.state, t.sure, t.owner, t.kind, t.since, t.days]), [["proposed", 0.85, "Promotions & Pricing", "rule", hour(1), 0], ["proposed", 0.45, "Promotions & Pricing", "rule", hour(1), 0]], "the surest first")
  assert.equal(view.proposed[0].parts.must_follow, "The shop refuses it.")
  assert.equal(view.oldest_days, 0)
  assert.equal(testsView({ health: health([holds]), answers: {}, now: new Date("2027-01-08T13:00:00Z"), kept }).oldest_days, 9, "a proposed test nobody answers ages like a failing one")

  const page = testsPage(view, { nonce: "n", now: NOW })
  assert.match(page, /<h1>2 tests wait for an answer<\/h1>/)
  assert.match(page, /<h2>Proposed tests<\/h2>/)
  const item = page.slice(page.indexOf(`id="t-${view.proposed[0].id}"`), page.indexOf(`id="t-${view.proposed[1].id}"`))
  assert.match(item, /<span class="pill amber">Proposed test<\/span>/)
  assert.match(item, /Promotions &amp; Pricing · about a rule · proposed on 2026-12-30/)
  for (const part of ["Situation", "Action", "Must follow", "What happened", "Why this must hold"]) assert.match(item, new RegExp(`<dt>${part}</dt>`))
  assert.match(item, /<pre tabindex="0">\{\n &quot;campaign&quot;/, "the request itself, readable and reachable with the keyboard")
  assert.match(item, /\$OWN_CHANNEL stands for the sender&#39;s own brand\./)
  assert.match(item, /TypeSafe is 85% sure that this breaks a rule\./)
  for (const say of ["right", "wrong", "later"]) assert.match(item, new RegExp(`data-say="${say}" data-id="${view.proposed[0].id}"`))
  assert.doesNotMatch(item, /What the QA agent saw/)
  // Nothing proposed: the part says so.
  assert.match(testsPage(testsView({ health: health([holds]), answers: {}, now: NOW, kept: { tests: [], last_run: null } }), { nonce: "n", now: NOW }), /<h2>Proposed tests<\/h2>[\s\S]*?<p class="muted">Nothing is proposed\.<\/p>/)
  assert.match(testsPage(testsView({ health: health([holds]), answers: {}, now: NOW }), { nonce: "n", now: NOW }), /<h1>No test waits for an answer<\/h1>/, "a server without an explorer shows the page as before")
})

test("the page: what waits its turn is counted and not shown, and the page says why", async () => {
  const file = await found([45], { runs: 1 })
  const view = testsView({ health: health([holds]), answers: {}, now: NOW, kept: keptOf(file) })
  assert.deepEqual([view.proposed.length, view.in_turn], [0, 1])
  const page = testsPage(view, { nonce: "n", now: NOW })
  assert.match(page, /<h1>No test waits for an answer<\/h1>/)
  assert.match(page, /<strong>1 more waits its turn\.<\/strong> A proposed test is shown once the shop did the same on two runs in a row, and at most 5 new ones a week\./)
  const part = page.slice(page.indexOf("<h2>Proposed tests</h2>"), page.indexOf("<h2>To fix</h2>"))
  assert.doesNotMatch(part, /A discount of 45%/, "it is no question yet")
})

test("the page: an answer on a proposed test shows where it goes, before the QA agent ran again", async () => {
  const file = await found([45])
  const kept = keptOf(file), id = kept.tests[0].id
  const at = (answer, over = {}) => testsView({ health: health([holds]), answers: { [id]: answer }, now: NOW, kept, ...over })
  const right = at(said(id, "right"))
  assert.deepEqual([right.proposed.length, right.to_fix.map((t) => [t.id, t.note])], [0, [[id, "It counts from the QA agent's next run."]]])
  assert.equal(right.to_fix[0].answer.by, "Anna")
  const later = at(said(id, "later"))
  assert.deepEqual([later.proposed.length, later.parked.map((t) => t.id)], [0, [id]])
  const wrong = at(said(id, "wrong"))
  assert.deepEqual([wrong.proposed.length, wrong.set_aside.map((t) => [t.id, t.note, t.answer.reason])], [0, [[id, "A proposed test that a person called wrong is not tried again.", "A value of 0.6 gives 0.6% off, not 60%."]]])
  const page = testsPage(wrong, { nonce: "n", now: NOW })
  assert.match(page, new RegExp(`data-say="back" data-id="${id}"`), "an answer can be taken back, also on a test that is not tried any more")
  assert.match(page, /<dt>Why this must hold<\/dt>/)
  assert.equal(at(said(id, null)).proposed.length, 1, "taken back: proposed again")
  // Where the page is read without a sign-in, a test that is not in the report yet is not on the page either.
  assert.deepEqual(at(said(id, "right"), { names: false }).to_fix, [])
  // Once the QA agent ran again, the test is one of its checks: the report says where it stands, and the five parts stay.
  const check = { id, kind: "rule", owner: "Promotions & Pricing", title: kept.tests[0].title, status: "fail", evidence: "A test the QA agent proposed and a named person chose.", first_failed: T0 }
  const counted = testsView({ health: health([holds, check]), answers: { [id]: said(id, "right") }, now: NOW, kept })
  assert.deepEqual([counted.checks, counted.proposed.length, counted.to_fix.length, counted.to_fix[0].note, counted.to_fix[0].parts.must_follow], [2, 0, 1, undefined, "The shop refuses it."])
  // The control room: a proposed test waits for an answer like a failing check, and "of the others" counts the report's checks only.
  const fails = { id: "rule-other", kind: "rule", owner: "Promotions & Pricing", title: "Another rule", status: "fail", evidence: "Expected 400", first_failed: T0 }
  const room = (answers, checks = [holds, fails]) => testsCount(testsView({ health: health(checks), answers, now: NOW, kept }))
  assert.deepEqual(room({}), { waiting: 2, oldest_days: 0, to_fix: 0, parked: 0, set_aside: 0, wavers: 0 })
  assert.deepEqual(room({ [id]: said(id, "right") }), { waiting: 1, oldest_days: 0, to_fix: 0, parked: 0, set_aside: 0, wavers: 0 }, "chosen, and not one of the report's checks yet")
  assert.deepEqual(room({ [id]: said(id, "wrong"), "rule-other": said("rule-other", "wrong") }), { waiting: 0, oldest_days: null, to_fix: 0, parked: 0, set_aside: 1, wavers: 0 }, "a proposed test that ended is none of the checks")
  assert.deepEqual(room({ [id]: said(id, "right") }, [holds, check]), { waiting: 0, oldest_days: null, to_fix: 1, parked: 0, set_aside: 0, wavers: 0 }, "after the next run it is one of them")
  assert.deepEqual(testsCount(testsView({ health: health([holds, fails]), answers: {}, now: NOW, kept, names: false })), { waiting: 2, oldest_days: 0, to_fix: 0, parked: 0, set_aside: 0, wavers: 0 }, "read without a sign-in: counted, not shown")
  assert.deepEqual(testsCount(null), { waiting: 0, oldest_days: null, to_fix: 0, parked: 0, set_aside: 0, wavers: 0 })
  // A proposed test that the shop refuses now is no question, whatever the file still says.
  const closed = { tests: kept.tests.map((t) => ({ ...t, open: false })), last_run: null }
  assert.deepEqual([testsView({ health: health([holds]), answers: {}, now: NOW, kept: closed }).proposed.length, inFront(closed, {}).length, inFront(kept, {}).length, inFront(kept, {}, new Set([id])).length], [0, 0, 1, 0])
})

test("a page that is read without a sign-in says how many tests are proposed, and nothing of what they are", async () => {
  const file = await found([45, 46])
  const kept = keptOf(file), [a, b] = kept.tests.map((t) => t.id)
  const check = { id: "explore-counted", kind: "rule", owner: "Promotions & Pricing", title: "Explored: A counted one.", status: "fail", evidence: "In the report.", first_failed: T0 }
  const more = { ...kept, tests: [...kept.tests, { ...kept.tests[0], id: "explore-counted" }, { ...kept.tests[0], id: "explore-waits", asked_at: null }] }
  const view = testsView({ health: health([holds, check]), answers: { [b]: said(b, "wrong") }, now: NOW, kept: more, names: false })
  assert.deepEqual([view.proposed, view.proposed_hidden, view.in_turn, view.set_aside, view.explored], [[], 1, 1, [], null])
  assert.equal(view.waiting[0].parts, undefined, "a check of the report shows what the report holds")
  const page = testsPage(view, { nonce: "n", now: NOW })
  assert.match(page, /<h1>2 tests wait for an answer<\/h1>/, "the failing check and the proposed test")
  assert.match(page, /<p class="muted">1 proposed test waits for an answer\. What a proposed test is shows only to people who are signed in, and this page is read without a sign-in\.<\/p>/)
  for (const words of [/A discount of 4[56]%/, /<dt>/, /<pre/, /What the QA agent tried/, new RegExp(a), new RegExp(b)]) assert.doesNotMatch(page, words)
  // Signed in, the same server shows them.
  const signedIn = testsView({ health: health([holds, check]), answers: { [b]: said(b, "wrong") }, now: NOW, kept: more })
  assert.deepEqual([signedIn.proposed.map((t) => t.id), signedIn.proposed_hidden, signedIn.in_turn, signedIn.set_aside.map((t) => t.id)], [[a], 0, 1, [b]])
})

test("the page: what the QA agent tried in its last run, for who is signed in", async () => {
  const file = tmp(), s = aShop((b) => b.application_method.value !== 12)
  await run(s, file, { thinksUp: [probe(45), probe(12), probe(8)], sure: (p) => (p.body.application_method.value === 45 ? 0.85 : 0.1) })
  const view = testsView({ health: health([holds]), answers: {}, now: NOW, kept: keptOf(file) })
  assert.deepEqual({ at: view.explored.at, tried: view.explored.tried }, { at: T0, tried: [
    { claim: probe(45).claim, as: "the Harbour Fresh team", api: 200, became: "a proposed test", sure: 0.85 },
    { claim: probe(12).claim, as: "the Harbour Fresh team", api: 400, became: "refused by the shop" },
    { claim: probe(8).claim, as: "the Harbour Fresh team", api: 200, became: "within the rules, says TypeSafe", sure: 0.1 },
  ] })
  const page = testsPage(view, { nonce: "n", now: NOW })
  assert.match(page, /<summary>What the QA agent tried in its last run<\/summary>/)
  assert.match(page, /<li>A discount of 12% on items breaks the 30% limit\. <span class="muted">· as the Harbour Fresh team · answer 400 · refused by the shop<\/span><\/li>/)
  assert.match(page, /answer 200 · within the rules, says TypeSafe \(10% that it breaks a rule\)<\/span>/)
  // Three proposals where five were asked: the reply could not be read in full, and who is signed in sees how it starts.
  assert.match(page, /The model's reply could not be read in full\. It starts: <\/span>\[\{&quot;claim&quot;:&quot;A discount of 45%/)
  const five = tmp()
  await run(aShop(() => false), five, { thinksUp: [41, 42, 43, 44, 45].map((v) => probe(v)) })
  assert.doesNotMatch(testsPage(testsView({ health: health([holds]), answers: {}, now: NOW, kept: keptOf(five) }), { nonce: "n", now: NOW }), /could not be read in full/)
})

test("answering a proposed test: the same people, the same three answers, and it says what happens to a proposed test", async () => {
  const file = await found([45])
  const kept = keptOf(file), id = kept.tests[0].id
  const view = testsView({ health: health([holds]), answers: {}, now: NOW, kept })
  assert.equal(askedTest("rule-max", health([holds]), view), holds, "a check of the report is the check itself")
  assert.deepEqual(askedTest(id, health([holds]), view), { id, kind: "rule", owner: "Promotions & Pricing", title: kept.tests[0].title, status: "fail", proposed: true })
  assert.equal(askedTest("explore-none", health([holds]), view), null)
  assert.equal(askedTest(id, health([holds]), testsView({ health: health([holds]), answers: {}, now: NOW, kept: { tests: kept.tests.map((t) => ({ ...t, asked_at: null })) } })), null, "what is not in front of people cannot be answered")

  const answers = makeTestAnswers({ file: join(mkdtempSync(join(tmpdir(), "proposed-answers-")), "answers.json"), given: [], now: () => NOW })
  const test_ = askedTest(id, health([holds]), view)
  assert.equal(answers.answer(test_, { said: "right" }, null).status, 403)
  assert.equal(answers.answer(test_, { said: "right" }, { name: "Rik", role: "reader", admin: false, services: [] }).status, 403)
  assert.equal(answers.answer(test_, { said: "right" }, { ...member, services: ["shop"] }).status, 403, "a member of another team")
  assert.equal(answers.answer(test_, { said: "wrong", reason: "no" }, member).status, 400)
  assert.deepEqual(answers.answer(test_, { said: "right" }, member), { status: 200, message: "Recorded: the test is right.", done: ["The test counts from the QA agent's next run.", "What it found is then a finding to fix."] })
  assert.deepEqual(answers.answer(test_, { said: "later", until: "2027-01-15" }, member).done, ["The test counts from the QA agent's next run, and is parked until 2027-01-15.", "On that day it is asked again."])
  assert.deepEqual(answers.answer(test_, { said: "wrong", reason: "A value of 0.6 gives 0.6% off, not 60%." }, member).done, ["The test is dropped: it is not tried again and not proposed again.", "Your reason is kept with it."])
  assert.equal(standingOf(answers.all()[id]), "not a test")
  assert.equal(answers.all()[id].title, kept.tests[0].title)
  assert.equal(answers.back(id, member).status, 200, "taking it back needs no check of the report")
  assert.equal(standingOf(answers.all()[id]), "proposed")
})
