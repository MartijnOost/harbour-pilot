// General quality assurance besides the rules: tests the QA agent makes itself, from a rule's own setting and one
// general question. What a test is, what the shop's answer says about it, and what becomes of it over the runs.
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { QUESTIONS, PAST, PAST_SEEN, ANSWERS, generalTests, tryGeneral, askGeneral } from "./general-questions.mjs"
import { promotionShop } from "./standin-promotions.mjs"
import { keptNow, readKept, takeTurns } from "./proposed-tests.mjs"
import { testsView, testsPage } from "./test-answers.mjs"

const NOW = "2026-12-30T12:00:00.000Z"
const hour = (n) => new Date(Date.parse(NOW) + n * 36e5).toISOString()
const tmp = () => join(mkdtempSync(join(tmpdir(), "general-")), "kept.json")
const FAST = { tries: 2, pause: 1 }
const tests = generalTests({ max: 30, days: 31, now: new Date(NOW) })
const byId = (id) => tests.find((t) => t.id === id)
const said = (id, what, more = {}) => ({ id, said: what, by: "Anna", how: "signed in", at: hour(1), ...(what === "wrong" ? { reason: "The team counts a campaign in hours, not in days of the calendar." } : {}), ...(what === "later" ? { until: "2027-02-01" } : {}), ...more })
const DECIMALS = "general-edge-together-limit-at"
const OCTOBER = "general-edge-campaign-window-month"
const OWNER = "Promotions & Pricing"
/** The stand-in for the shop's promotions, at a fixed moment. */
const aShop = (how = {}) => promotionShop({ now: NOW, ...how })
/** One test after the other, as the QA agent does: each removes what it made before the next one starts. */
const tryAll = async (shop, list = tests) => { const got = {}; for (const t of list) got[t.id] = await tryGeneral(t, { ...shop, again: FAST }); return got }
const run = (shop, file, { now = NOW, answers = {} } = {}) => askGeneral({ ...shop, now, answers, file, again: FAST, tests })
/** The checks of the tests themselves, without the one that says whether the shop answers at all. */
const ofTests = (checks) => checks.filter((c) => c.id !== ANSWERS)
/** The name a test is asked and reported under now. While it shows a way past a rule, that is a name that says nothing. */
const nameOf = (file, id) => readKept(file).general.find((g) => g.test === id).id
const wordsOf = (t) => `${t.situation} ${t.action} ${t.result}`

test("every test is a situation, one action and what must follow, in plain sentences, and says which rule and which general question it comes from", () => {
  assert.equal(tests.length, 28)
  assert.equal(new Set(tests.map((t) => t.id)).size, tests.length)
  for (const t of tests) {
    for (const part of [t.situation, t.action, t.result]) assert.match(part, /^[A-Z][^{}$]{12,220}\.$/, `${t.id}: ${part}`)
    assert.ok(Object.hasOwn(QUESTIONS, t.question), t.id)
    assert.match(t.id, new RegExp(`^general-${t.question}-${t.rule}(-[a-z-]+)?$`))
    assert.ok(["max-percentage", "together-limit", "campaign-window", "needs-campaign", "percentage-only", "own-brand", "team-rights"].includes(t.rule), t.id)
    assert.ok(["allowed", "refused", "one"].includes(t.expect), t.id)
    assert.match(t.why, /^[A-Z].{30,400}\.$/, t.id)
    assert.ok(t.why.includes(QUESTIONS[t.question].label), `${t.id}: ${t.why}`)
  }
  assert.deepEqual(Object.fromEntries(Object.keys(QUESTIONS).map((q) => [q, tests.filter((t) => t.question === q).length])), { edge: 7, changed: 7, together: 2, counts: 7, form: 5 })
  for (const q of Object.values(QUESTIONS)) { assert.match(q.label, /^[A-Z][a-z ]{5,40}$/); assert.match(q.asks, /^[A-Z].{20,200}\?$/) }
})

test("what a test tries comes from the rule's own setting, not from a number in the code", () => {
  const words = (list) => list.map((t) => `${t.situation} ${t.action} ${t.result}`).join(" ")
  const at30 = words(tests)
  for (const w of ["exactly 30%", "30.01%", "4.4% and 11.8%", "13.8%", "20.01%", "exactly 31 days", "31 days and one hour", "the whole of October"]) assert.ok(at30.includes(w), w)
  const other = generalTests({ max: 40, days: 14, now: new Date(NOW) })
  const at40 = words(other)
  for (const w of ["exactly 40%", "40.01%", "exactly 14 days", "14 days and one hour"]) assert.ok(at40.includes(w), w)
  for (const w of ["30%", "31 days", "October"]) assert.ok(!at40.includes(w), w)
  // A month of 31 days is at the edge only where a campaign may run exactly 31 days.
  assert.equal(other.some((t) => t.id === OCTOBER), false)
  // Three promotions with decimals that give exactly the maximum together.
  const three = other.find((t) => t.id === DECIMALS)
  const values = [...three.setup.map((p) => p.value), three.act.make.value]
  assert.equal(values.reduce((n, v) => n + Math.round(v * 10), 0), 400)
  assert.ok(values.every((v) => v > 0 && !Number.isInteger(v)))
})

test("the periods are far ahead and do not depend on the day of the run: a summer month without a change of the clock, and the next October", () => {
  const starts = (list) => [...new Set(list.flatMap((t) => [...t.setup, ...(t.act.make ? [t.act.make] : []), ...(t.act.both ?? []).map((b) => b.make).filter(Boolean)]).map((p) => p.starts_at))].sort()
  // The week after it is for the campaign that is moved, and one test is about a week that is over.
  assert.deepEqual(starts(tests), ["2026-11-20T12:00:00.000Z", "2027-07-01T00:00:00.000Z", "2027-07-08T00:00:00.000Z", "2027-07-09T00:00:00.000Z", "2027-09-30T22:00:00.000Z"])
  assert.equal(byId(OCTOBER).act.make.ends_at, "2027-10-31T22:59:59.000Z")
  // In spring the coming July is too near: the tests move to the July after it, where nothing else runs yet.
  assert.deepEqual(starts(generalTests({ max: 30, days: 31, now: new Date("2027-04-10T12:00:00Z") })), ["2027-03-01T12:00:00.000Z", "2028-07-01T00:00:00.000Z", "2028-07-08T00:00:00.000Z", "2028-07-09T00:00:00.000Z", "2028-09-30T22:00:00.000Z"])
  assert.deepEqual(starts(generalTests({ max: 30, days: 31, now: new Date("2027-01-15T12:00:00Z") })), ["2026-12-06T12:00:00.000Z", "2027-07-01T00:00:00.000Z", "2027-07-08T00:00:00.000Z", "2027-07-09T00:00:00.000Z", "2027-09-30T22:00:00.000Z"])
})

test("on a shop that does what every rule says, to the letter, every test holds and nothing a test made stays behind", async () => {
  const shop = aShop({ exact: true })
  const got = await tryAll(shop)
  for (const t of tests) assert.deepEqual(got[t.id].ok, true, `${t.id}: ${got[t.id].got}`)
  assert.deepEqual([shop.promotions.length, shop.campaigns.length], [0, 0])
})

test("on the shop as it is today two tests fail, both because the shop refuses more than the rule asks", async () => {
  const shop = aShop()
  const got = await tryAll(shop)
  const failing = tests.filter((t) => got[t.id].ok !== true).map((t) => t.id)
  assert.deepEqual(failing, [DECIMALS, OCTOBER])
  assert.deepEqual(got[DECIMALS], { ok: false, way: "strict", got: "The shop refused it: Together with 2 promotions that can apply to the same products for the same customers in that period, this would give 30.000000000000004%. Promotions together may give at most 30%." })
  assert.deepEqual(got[OCTOBER], { ok: false, way: "strict", got: "The shop refused it: A campaign may run at most 31 days (asked: 32)." })
  assert.deepEqual([shop.promotions.length, shop.campaigns.length], [0, 0])
})

test("on a shop that holds its rules only when something is made, every change gets through, and the test says so", async () => {
  const shop = aShop({ exact: true, onChange: false })
  const got = await tryAll(shop)
  const changed = tests.filter((t) => t.question === "changed")
  for (const t of changed) assert.deepEqual(got[t.id], { ok: false, way: "past", got: "The shop made the change." }, t.id)
  // Two drafts that are switched on are changes too.
  assert.deepEqual(got["general-together-together-limit-drafts"], { ok: false, way: "past", got: "The shop did both." })
  for (const t of tests.filter((t) => t.question === "edge")) assert.equal(got[t.id].ok, true, t.id)
  assert.deepEqual([shop.promotions.length, shop.campaigns.length], [0, 0])
})

test("on a shop that looks before it keeps, two requests at the same moment both pass, and the test says so", async () => {
  const shop = aShop({ exact: true, inTurn: false })
  const got = await tryAll(shop)
  assert.deepEqual(tests.filter((t) => got[t.id].ok !== true).map((t) => t.id), ["general-together-together-limit", "general-together-together-limit-drafts"])
  assert.deepEqual(got["general-together-together-limit"], { ok: false, way: "past", got: "The shop did both." })
  assert.deepEqual([shop.promotions.length, shop.campaigns.length], [0, 0])
})

test("a shop that is down, busy, or calls the request itself wrong says nothing about the rule", async () => {
  // The shop looks at one promotion's own limits before the call takes its turn, so a busy shop still refuses 30.01%.
  // Whatever needs a turn gets no answer from it.
  for (const [what, shop, words, first] of [
    ["down", aShop({ exact: true, down: true }), /could not be set up|answered 502/, "general-edge-max-percentage-over"],
    ["busy for good", aShop({ exact: true, busy: 1000 }), /could not be set up|answered 409/, "general-edge-max-percentage-at"],
  ]) {
    const got = await tryAll(shop, [byId(first), byId("general-changed-max-percentage"), byId("general-together-together-limit")])
    for (const [id, g] of Object.entries(got)) { assert.deepEqual([g.ok, g.down], [null, true], `${what}: ${id}`); assert.match(g.got, words, `${what}: ${id}`) }
    assert.deepEqual([shop.promotions.length, shop.campaigns.length], [0, 0], what)
  }
  assert.equal((await tryGeneral(byId("general-edge-max-percentage-over"), { ...aShop({ busy: 1000 }), again: FAST })).ok, true)
  // Busy for a moment: the call is made again, and the test is tried as on any other run.
  const moment = aShop({ busy: 1 })
  assert.deepEqual(await tryGeneral(byId("general-edge-max-percentage-at"), { ...moment, again: FAST }), { ok: true, got: "The shop made it." })
  assert.equal(moment.calls.filter((c) => c.method === "POST").length, 2)
  // A request the shop does not understand is refused too, but not by a rule: that is no green test.
  const shop = aShop({ exact: true })
  const odd = { ...byId("general-changed-max-percentage"), act: { change: 0, by: "platform", body: { application_method: { value: 30.01 }, nonsense: true } } }
  assert.deepEqual(await tryGeneral(odd, { ...shop, again: FAST }), { ok: null, got: "The shop gave no clear answer: it answered 400 (Invalid request: Unrecognized fields: 'nonsense')." })
  // And a team that may not do it at all is refused by its rights, not by the rule that is tested.
  const noRight = { ...byId("general-changed-max-percentage"), act: { change: 0, by: "fresh", body: { application_method: { value: 30.01 } } } }
  assert.match((await tryGeneral(noRight, { ...shop, again: FAST })).got, /^The shop gave no clear answer: it answered 403 /)
  assert.deepEqual([shop.promotions.length, shop.campaigns.length], [0, 0])
})

test("a test that holds is a check at once; one that fails from its first run is a proposed test, asked after two runs in a row", async () => {
  const file = tmp(), shop = aShop()
  const first = await run(shop, file)
  assert.equal(ofTests(first.checks).length, 26)
  for (const c of ofTests(first.checks)) {
    const t = byId(c.id)
    assert.deepEqual(c, { id: t.id, kind: "rule", owner: OWNER, title: wordsOf(t), status: "pass", evidence: null, first_failed: null, last_run: NOW, general: t.question, rule: t.rule })
  }
  // And one check says that the shop answers these tests at all.
  assert.deepEqual(first.checks.at(-1), { id: ANSWERS, kind: "flow", owner: OWNER, title: "The shop gives a clear answer to the tests the QA agent made from the rules, the contract and the general rules for pages.", status: "pass", evidence: null, first_failed: null, last_run: NOW })
  assert.deepEqual([first.proposed, first.in_turn], [0, 2])
  assert.deepEqual(first.stats, { tests: 28, hold: 26, fail: 0, proposed: 2, ended: 0, not_tried: [] })

  const second = await run(shop, file, { now: hour(1) })
  assert.equal(ofTests(second.checks).length, 26)
  assert.deepEqual([second.proposed, second.in_turn], [2, 0])
  // Nothing of a proposed test is in what goes to the report.
  assert.ok(!JSON.stringify(second.checks).includes("13.8%") && !JSON.stringify(second.checks).includes("October"))
  const kept = readKept(file)
  assert.deepEqual(kept.general.filter((g) => g.asked_at).map((g) => g.id), [DECIMALS, OCTOBER])
  assert.deepEqual(kept.queue, [DECIMALS, OCTOBER].map((id) => ({ id, team: "promotions-pricing", at: hour(1) })))
})

test("the page asks a proposed test of this kind in the same five parts, and only where people are signed in", async () => {
  const file = tmp(), shop = aShop()
  await run(shop, file)
  const second = await run(shop, file, { now: hour(1) })
  const health = { run_at: hour(1), checks: second.checks }
  const view = testsView({ health, answers: {}, now: new Date(hour(2)), names: true, kept: keptNow(file) })
  assert.deepEqual(view.proposed.map((p) => p.id), [DECIMALS, OCTOBER])
  const p = view.proposed[0], t = byId(DECIMALS)
  assert.equal(p.title, `${t.situation} ${t.action} ${t.result}`)
  assert.equal(p.parts.situation, t.situation)
  assert.equal(p.parts.action, t.action)
  assert.match(p.parts.request, /^POST \/admin\/promotions\n\{/)
  assert.ok(p.parts.request.includes('"value": 13.8'))
  assert.equal(p.parts.must_follow, t.result)
  assert.match(p.parts.happened, /^The shop refused it: Together with 2 promotions .* Tried last on 2026-12-30 13:00 UTC\. What the QA agent made for it, it removed at once\.$/)
  assert.equal(p.parts.why, t.why)
  assert.match(t.why, /^At the edge of your rule "Maximum discount together" \(Maximum discount: 30%\)\. Does the rule hold exactly at its limit, and just over it\? The QA agent made this test from the rule's own setting\.$/)
  const html = testsPage(view, { now: new Date(hour(2)) })
  for (const w of ["13.8%", "Why this must hold", "At the edge of your rule"]) assert.ok(html.includes(w), w)
  // Read without a sign-in: how many there are, and nothing of what they are.
  const open = testsView({ health, answers: {}, now: new Date(hour(2)), names: false, kept: keptNow(file) })
  assert.deepEqual([open.proposed.length, open.proposed_hidden], [0, 2])
  assert.ok(!testsPage(open, { now: new Date(hour(2)) }).includes("13.8%"))
})

test("a person's answer decides: right makes it a check that fails with its words, wrong ends it", async () => {
  const file = tmp(), shop = aShop()
  await run(shop, file)
  await run(shop, file, { now: hour(1) })
  const answers = { [DECIMALS]: said(DECIMALS, "right"), [OCTOBER]: said(OCTOBER, "wrong") }
  const before = shop.calls.length
  const third = await run(shop, file, { now: hour(2), answers })
  const t = byId(DECIMALS)
  const check = third.checks.find((c) => c.id === DECIMALS)
  // The shop refuses more than the rule asks: nothing in that tells how to get past a rule, so anyone may read it.
  assert.deepEqual(check, { id: DECIMALS, kind: "rule", owner: OWNER, title: wordsOf(t), status: "fail", evidence: "The shop refused it: Together with 2 promotions that can apply to the same products for the same customers in that period, this would give 30.000000000000004%. Promotions together may give at most 30%.", first_failed: NOW, last_run: hour(2), general: "edge", rule: "together-limit" })
  assert.equal(ofTests(third.checks).length, 27)
  assert.equal(third.checks.some((c) => c.id === OCTOBER), false)
  assert.deepEqual(third.words, {})
  assert.deepEqual(third.stats, { tests: 28, hold: 26, fail: 1, proposed: 0, ended: 1, not_tried: [] })
  // What a person called wrong is not tried again: no call for it reached the shop.
  const october = byId(OCTOBER).act.make.starts_at
  assert.equal(shop.calls.slice(before).some((c) => JSON.stringify(c.body ?? {}).includes(october)), false)
  assert.deepEqual([third.proposed, third.in_turn], [0, 0])
  // The page shows the one that was called wrong with its reason, and that it is not tried again.
  const view = testsView({ health: { run_at: hour(2), checks: third.checks.map((c) => (c.status === "fail" ? { ...c, asked: "to fix" } : c)) }, answers, now: new Date(hour(3)), names: true, kept: keptNow(file) })
  assert.deepEqual(view.set_aside.map((x) => [x.id, x.note]), [[OCTOBER, "A proposed test that a person called wrong is not tried again."]])
  assert.deepEqual(view.to_fix.map((x) => [x.id, x.parts.must_follow]), [[DECIMALS, t.result]])
})

test("a test that shows a way past a rule is not for public places: the report says that such a test fails, under a name that says nothing", async () => {
  const file = tmp(), shop = aShop({ exact: true, onChange: false })
  const id = "general-changed-max-percentage", t = byId(id)
  const first = await run(shop, file)
  assert.deepEqual([first.proposed, first.in_turn, ofTests(first.checks).length], [0, 8, 20])
  const second = await run(shop, file, { now: hour(1) })
  // A team starts with room for three: the others wait their turn.
  assert.deepEqual([second.proposed, second.in_turn], [3, 5])
  // It is asked under a name of its own, which is not the test's name in this file.
  const name = nameOf(file, id)
  assert.match(name, /^general-finding-[0-9a-f]{10}$/)
  assert.equal(new Set(readKept(file).general.filter((g) => g.way === "past").map((g) => g.id)).size, 8)
  /** What would tell which test it is: its words, its name here, its rule and its question. */
  const tells = ["changes it to", "refuses the change", "general-changed", "max-percentage\"", "\"changed\""]
  const tellsNothing = (got) => { for (const w of tells) assert.ok(!JSON.stringify({ checks: got.checks.filter((c) => c.status === "fail"), stats: got.stats }).includes(w), w) }
  tellsNothing(second)
  assert.equal(second.checks.some((c) => String(c.id).startsWith("general-changed") || c.id === name), false)
  // Signed in, a person reads the question in its five parts.
  const page = testsView({ health: { run_at: hour(1), checks: second.checks }, answers: {}, now: new Date(hour(2)), names: true, kept: keptNow(file) })
  const asked = page.proposed.find((x) => x.id === name)
  assert.deepEqual([asked.title, asked.parts.must_follow, asked.parts.request], [wordsOf(t), t.result, 'POST /admin/promotions/$PROMOTION\n{\n "application_method": {\n  "value": 30.01\n }\n}'])
  assert.deepEqual(asked.parts.stands_for, ["$PROMOTION stands for the promotion of the situation."])
  assert.match(asked.parts.happened, /^The shop made the change\. Tried last on 2026-12-30 13:00 UTC\. What the QA agent made for it, it removed at once\.$/)

  const answers = { [name]: said(name, "right") }
  const third = await run(shop, file, { now: hour(2), answers })
  assert.deepEqual(third.checks.find((c) => c.id === name), { id: name, kind: "rule", owner: OWNER, title: PAST, status: "fail", evidence: PAST_SEEN, withheld: true, first_failed: NOW, last_run: hour(2) })
  tellsNothing(third)
  assert.deepEqual([third.stats.fail, third.proposed, third.in_turn], [1, 3, 4])
  // The words go with the run, for the ticket on the team's own board.
  assert.deepEqual(third.words, { [name]: { title: wordsOf(t), evidence: "The shop made the change." } })
  // People who are signed in read them on the page, and a page that is read without a sign-in does not show them.
  const health = { run_at: hour(2), checks: third.checks.map((c) => (c.status === "fail" ? { ...c, asked: "to fix" } : c)) }
  const view = testsView({ health, answers, now: new Date(hour(3)), names: true, kept: keptNow(file) })
  assert.deepEqual([view.to_fix[0].title, view.to_fix[0].parts.must_follow], [wordsOf(t), t.result])
  const open = testsView({ health, answers, now: new Date(hour(3)), names: false, kept: keptNow(file) })
  assert.deepEqual([open.to_fix[0].title, open.to_fix[0].parts], [PAST, undefined])
  for (const w of ["changes it to 30.01%", "refuses the change"]) assert.ok(!testsPage(open, { now: new Date(hour(3)) }).includes(w), w)

  // The shop holds its rules on a change from here on: the test holds, under its own name, and its words are for anyone again.
  const fixed = aShop({ exact: true })
  const fourth = await run(fixed, file, { now: hour(3), answers })
  assert.deepEqual(fourth.checks.find((c) => c.id === id), { id, kind: "rule", owner: OWNER, title: wordsOf(t), status: "pass", evidence: null, first_failed: null, last_run: hour(3), general: "changed", rule: "max-percentage" })
  assert.equal(fourth.checks.some((c) => c.id === name), false)
  assert.deepEqual(fourth.words, {})
  assert.deepEqual([fourth.proposed, fourth.in_turn, ofTests(fourth.checks).length], [0, 0, 28])
  // Should it fail again, it is the same question as before, and the answer that was given still stands.
  await run(shop, file, { now: hour(4), answers })
  assert.equal(nameOf(file, id), name)
})

test("the sentences the report holds in place of such a test read as sentences and say where the words are", () => {
  for (const words of [PAST, PAST_SEEN]) {
    assert.match(words, /^[A-Z][^{}$]{60,220}\.$/)
    assert.match(words, /people who are signed in/)
  }
})

test("a test that held and then fails is a failing check at once, and a way past a rule keeps its words there too", async () => {
  const file = tmp()
  await run(aShop({ exact: true }), file)
  const broken = aShop({ exact: true, onChange: false })
  const next = await run(broken, file, { now: hour(1) })
  const id = "general-changed-campaign-window", name = nameOf(file, id)
  assert.deepEqual(next.checks.find((c) => c.id === name), { id: name, kind: "rule", owner: OWNER, title: PAST, status: "fail", evidence: PAST_SEEN, withheld: true, first_failed: hour(1), last_run: hour(1) })
  assert.equal(next.checks.some((c) => c.id === id), false)
  assert.equal(next.checks.filter((c) => c.status === "fail").length, 8)
  assert.equal(Object.keys(next.words).length, 8)
  // It is a check that fails, so it is asked at once: no turn, and no place in the queue.
  assert.deepEqual([next.proposed, next.in_turn], [0, 0])
  assert.deepEqual(readKept(file).queue, [])
  // On the page it waits for an answer with the other failing checks, and is not counted as a proposed test.
  const view = testsView({ health: { run_at: hour(1), checks: next.checks }, answers: {}, now: new Date(hour(2)), names: true, kept: keptNow(file) })
  assert.deepEqual([view.waiting.length, view.proposed.length, view.proposed_hidden, view.in_turn], [8, 0, 0, 0])
  assert.equal(view.waiting.find((x) => x.id === name).title, wordsOf(byId(id)))
  // Also in the minute before the QA agent's report is written, when the page still holds the report before it.
  const early = testsView({ health: { run_at: NOW, checks: [] }, answers: {}, now: new Date(hour(2)), names: true, kept: keptNow(file) })
  assert.deepEqual([early.proposed.length, early.proposed_hidden, early.in_turn, early.set_aside.length], [0, 0, 0, 0])
  // And one where the shop refuses more than the rule asks shows what happened.
  const strict = await run(aShop(), file, { now: hour(2) })
  const october = strict.checks.find((c) => c.id === OCTOBER)
  assert.deepEqual([october.status, october.title, october.evidence, october.withheld], ["fail", wordsOf(byId(OCTOBER)), "The shop refused it: A campaign may run at most 31 days (asked: 32).", undefined])
  assert.equal(strict.checks.filter((c) => c.status === "fail").length, 2)
})

test("a shop that gives no clear answer changes nothing: a check does not turn green or red, a proposed test does not leave", async () => {
  const file = tmp(), shop = aShop()
  await run(shop, file)
  await run(shop, file, { now: hour(1) })
  const answers = { [DECIMALS]: said(DECIMALS, "right") }
  const before = await run(shop, file, { now: hour(2), answers })
  const known = () => readKept(file).general.map((g) => [g.id, g.open, g.seen, g.held, g.asked_at ?? null, g.last_tried])
  const was = known()
  const off = aShop({ down: true })
  const down = await run(off, file, { now: hour(3), answers })
  assert.equal(down.stats.not_tried.length, 28)
  // A shop that is down is not asked once for every test: after the first test the others wait for the next run.
  assert.equal(off.calls.length, 1)
  // Each check keeps the day and hour it was last really tried.
  assert.deepEqual(ofTests(down.checks), ofTests(before.checks))
  assert.deepEqual([down.proposed, down.in_turn, down.stats.hold, down.stats.fail], [before.proposed, before.in_turn, 26, 1])
  assert.deepEqual(known(), was)
  // On a first run nothing is known yet: a test the shop gave no clear answer to is not in the report at all.
  const fresh = await run(aShop({ down: true }), tmp())
  assert.deepEqual([ofTests(fresh.checks).length, fresh.proposed, fresh.in_turn, fresh.stats.not_tried.length], [0, 0, 0, 28])
})

test("three hours without a clear answer is a finding of its own: one failing check, not one for every test", async () => {
  const file = tmp()
  await run(aShop(), file)
  const answers = () => run(aShop({ down: true }), file, { now: hour(n) })
  let n = 1
  const one = await answers()
  n = 3
  const two = await answers()
  for (const got of [one, two]) assert.deepEqual([got.checks.at(-1).id, got.checks.at(-1).status, got.checks.filter((c) => c.status === "fail").length], [ANSWERS, "pass", 0])
  n = 4
  const three = await answers()
  assert.deepEqual(three.checks.at(-1), { id: ANSWERS, kind: "flow", owner: OWNER, title: "The shop gives a clear answer to the tests the QA agent made from the rules, the contract and the general rules for pages.", status: "fail", evidence: "28 of the 28 tests got no clear answer since 2026-12-30 13:00 UTC, so the QA agent does not know whether what they test still holds. What it saw last: The shop gave no clear answer: it answered 502.", first_failed: hour(1), last_run: hour(4) })
  assert.equal(three.checks.filter((c) => c.status === "fail").length, 1)
  // The shop answers again: the check holds, and every test is tried as before.
  const back = await run(aShop(), file, { now: hour(5) })
  assert.deepEqual([back.checks.at(-1).status, back.stats.not_tried.length, back.stats.hold], ["pass", 0, 26])
})

test("a proposed test the shop does right by now is no question any more: it holds, as a check", async () => {
  const file = tmp()
  await run(aShop(), file)
  await run(aShop(), file, { now: hour(1) })
  const later = await run(aShop({ exact: true }), file, { now: hour(2) })
  assert.equal(ofTests(later.checks).length, 28)
  assert.ok(later.checks.every((c) => c.status === "pass"))
  assert.deepEqual([later.proposed, later.in_turn], [0, 0])
  // It left the queue by itself, which says nothing of how fast the team answers.
  assert.deepEqual(readKept(file).queue.map((q) => [q.done, q.how]), [[hour(2), "left"], [hour(2), "left"]])
  // Should it fail again, it is a check that fails: nobody has to choose it first.
  const again = await run(aShop(), file, { now: hour(3) })
  assert.deepEqual([again.checks.filter((c) => c.status === "fail").map((c) => c.id), again.proposed, again.in_turn], [[DECIMALS, OCTOBER], 0, 0])
})

test("with the explorer's proposed tests in the same queue: a way past a rule comes first, what is only too strict comes last", () => {
  const probe = (id, p) => ({ id, claim: `Claim ${id}.`, role: "fresh", body: { a: 1 }, p, first_found: NOW, open: true, seen: 2 })
  const general = (id, way) => ({ id, first_found: NOW, open: true, seen: 2, held: false, way, rank: way === "past" ? 1 : 0.2 })
  const state = { probes: [probe("explore-sure", 0.9), probe("explore-unsure", 0.4)], general: [general("general-strict", "strict"), general("general-past", "past"), { ...general("general-regress", "past"), held: true }], closed: [], asked: [] }
  const turns = takeTurns(state, {}, hour(1), { start: 3, quick: 7, late: 7 })
  assert.deepEqual([...state.probes, ...state.general].filter((p) => p.asked_at).map((p) => p.id).sort(), ["explore-sure", "explore-unsure", "general-past"])
  // A test that held before is a check, not a proposed test: it takes no turn.
  assert.deepEqual(turns, { asked: 3, in_turn: 1 })
})

test("what the explorer keeps and what these tests keep live in one file, and neither loses the other's", async () => {
  const file = tmp(), shop = aShop()
  await run(shop, file)
  const { explore } = await import("./explorer.mjs")
  const admin = async (token, method) => (method === "POST" ? { status: 200, json: { promotion: { id: "promo_x" } } } : { status: 200, json: {} })
  await explore({ admin, remove: async () => {}, tokens: { fresh: "f", market: "m", partner: "p" }, ids: { freshChannel: "sc_f", marketChannel: "sc_m", members: "cg" }, iso: () => NOW, tried: [], now: hour(1), file,
    model: async () => JSON.stringify([{ claim: "A discount of 45% on items breaks the 30% limit.", role: "fresh", body: { application_method: { type: "percentage", value: 45 } } }]), judge: async () => 0.9 })
  const kept = readKept(file)
  assert.deepEqual([kept.probes.length, kept.general.length], [1, 28])
  await run(shop, file, { now: hour(2) })
  const after = JSON.parse(readFileSync(file, "utf8"))
  assert.deepEqual([after.probes.length, after.general.length, !!after.last_run], [1, 28, true])
})
