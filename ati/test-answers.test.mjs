/**
 * Test first (Martijn, 30 Dec 2026): a failing test waits for a person's answer, and only "the test is right"
 * makes it a finding. Held here: where a check stands, who may answer, what is kept, and what the page shows.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { ANSWERS, stateOf, again, countsOf, standing, inForce, valid, serviceOf, mayAnswer, makeTestAnswers, givenAnswers, answersNow, testsView, testsPage } from "./test-answers.mjs"
import { makeContractCheck } from "./contract-check.mjs"
import { SERVICES as RULE_SERVICES } from "./change-request.mjs"

const NOW = new Date("2026-12-30T12:00:00Z")
const now = () => NOW
const file = () => join(mkdtempSync(join(tmpdir(), "test-answers-")), "answers.json")
const fails = (over = {}) => ({ id: "rule-max", kind: "rule", owner: "Promotions & Pricing", title: "A promotion above 30% is refused", status: "fail", evidence: "Expected 400, the API answered 200", first_failed: "2026-12-20T08:00:00Z", ...over })
const contract = (differences) => fails({ id: "contract-list", kind: "contract", title: "Listing promotions answers as the contract says", evidence: differences.join("; "), differences })
const said = (what, over = {}) => ({ id: "rule-max", said: what, by: "Anna", how: "signed in", at: "2026-12-29T09:00:00Z", ...(what === "wrong" ? { reason: "The shop means something else here." } : {}), ...(what === "later" ? { until: "2027-01-15" } : {}), ...over })
const admin = { name: "Ada", role: "admin", admin: true, services: ["promotions-pricing", "catalogue", "shop", "cockpit"] }
const member = (...services) => ({ name: "Anna", role: "member", admin: false, services })
const reader = { name: "Rik", role: "reader", admin: false, services: [] }

test("a failing check waits until a person answers, and each answer puts it somewhere else", () => {
  assert.equal(stateOf({ status: "pass" }, said("right"), NOW), "holds", "a check that holds asks nothing, whatever was said before")
  assert.equal(stateOf(fails(), undefined, NOW), "waiting")
  assert.equal(stateOf(fails(), said("right"), NOW), "to fix")
  assert.equal(stateOf(fails(), said("wrong"), NOW), "set aside")
  assert.equal(stateOf(fails(), said("later"), NOW), "parked")
  assert.equal(stateOf(fails(), said(null), NOW), "waiting", "an answer that was taken back")
  assert.equal(stateOf(fails(), { said: "right" }, NOW), "waiting", "an answer without who and when counts for nothing")
  assert.equal(stateOf(fails(), said("wrong", { reason: "no" }), NOW), "waiting", "wrong without a reason counts for nothing")
})

test("parked ends on its day: from then on it is asked again", () => {
  const a = said("later", { until: "2027-01-15" })
  assert.equal(stateOf(fails(), a, new Date("2027-01-14T23:59:00Z")), "parked")
  assert.equal(stateOf(fails(), a, new Date("2027-01-15T00:00:00Z")), "waiting")
  assert.equal(again(fails(), a, new Date("2027-01-14T23:59:00Z")), null)
  assert.match(again(fails(), a, new Date("2027-01-15T00:00:00Z")), /Anna parked it until 2027-01-15\. That day has come/)
})

test("wrong on a contract check holds for the differences the person saw; a new one is a new question", () => {
  const seen = ["promotions[].a: null, contract says string", "promotions[].b: missing, contract says required"]
  const a = said("wrong", { id: "contract-list", accepts: seen })
  assert.equal(stateOf(contract(seen), a, NOW), "set aside")
  assert.equal(stateOf(contract([seen[0]]), a, NOW), "set aside", "fewer differences than accepted")
  const more = contract([...seen, "promotions[].id: missing, contract says required"])
  assert.equal(stateOf(more, a, NOW), "waiting")
  assert.match(again(more, a, NOW), /something that was not there: promotions\[\]\.id: missing, contract says required\./)
  const down = fails({ id: "contract-list", kind: "contract", evidence: "GET /admin/promotions answered 500" })
  assert.equal(stateOf(down, a, NOW), "waiting", "failing in another way is not what was accepted")
  assert.match(again(down, a, NOW), /fails in another way/)
})

test("the report for anyone gets numbers only", () => {
  const checks = [{ id: "ok", status: "pass" }, fails({ id: "a" }), fails({ id: "b" }), fails({ id: "c" }), fails({ id: "d" }), fails({ id: "e" })]
  const answers = { b: said("right", { id: "b" }), c: said("later", { id: "c" }), d: said("wrong", { id: "d" }), e: said("wrong", { id: "e" }) }
  assert.deepEqual(countsOf(checks, answers, NOW), { waiting: 1, to_fix: 1, parked: 1, set_aside: 2 })
  // What a dashboard counts as a finding: only the failing test a person called right.
  const stand = standing(checks, answers, NOW)
  assert.deepEqual(Object.fromEntries(Object.entries(stand).map(([state, list]) => [state, list.map((c) => c.id)])), { waiting: ["a"], "to fix": ["b"], parked: ["c"], "set aside": ["d", "e"] })
  assert.deepEqual(standing([{ id: "ok", status: "pass" }], answers, NOW), { waiting: [], "to fix": [], parked: [], "set aside": [] })
})

test("who answers: a team member of the service that owns the part, or an admin; a reader looks", () => {
  assert.equal(serviceOf("Promotions & Pricing"), "promotions-pricing")
  assert.equal(serviceOf("Promotions & Pricing: ATI"), "promotions-pricing")
  assert.equal(serviceOf("Harbour Fresh shop"), "shop")
  assert.equal(serviceOf("Somebody new"), null)
  assert.equal(mayAnswer(admin, "Somebody new"), true)
  assert.equal(mayAnswer(member("promotions-pricing"), "Promotions & Pricing"), true)
  assert.equal(mayAnswer(member("promotions-pricing"), "Promotions & Pricing: ATI"), true)
  assert.equal(mayAnswer(member("shop"), "Harbour Fresh shop"), true)
  assert.equal(mayAnswer(member("catalogue", "shop"), "Promotions & Pricing"), false, "another team's member")
  assert.equal(mayAnswer(member("promotions-pricing"), "Somebody new"), false, "a part without a team: an admin answers")
  assert.equal(mayAnswer(reader, "Promotions & Pricing"), false)
  assert.equal(mayAnswer({ name: "Bo", role: null, services: ["promotions-pricing"] }, "Promotions & Pricing"), false, "signed in without a role")
  assert.equal(mayAnswer(null, "Promotions & Pricing"), false)
})

test("every owner a check can carry has a team whose people answer for it", () => {
  // Taken from the files as they are: the QA agent's teams, the explorer's and the owner of what the team means.
  const text = (name) => readFileSync(new URL(`./${name}`, import.meta.url), "utf8")
  const teams = /^const TEAMS = (\{[^\n]+\})$/m.exec(text("tester.mjs"))?.[1]
  assert.ok(teams, "the QA agent's teams")
  const owners = [...teams.matchAll(/: "([^"]+)"/g)].map((m) => m[1])
  owners.push(/^const OWNER = "([^"]+)"$/m.exec(text("explorer.mjs"))?.[1], .../\bowner: "([^"]+)"/.exec(text("ontology.mjs")).slice(1))
  assert.ok(owners.length >= 5 && owners.every(Boolean), JSON.stringify(owners))
  const services = ["promotions-pricing", ...Object.keys(RULE_SERVICES)]
  for (const owner of owners) assert.ok(services.includes(serviceOf(owner)), `"${owner}" has no team: only an admin could answer its tests`)
})

test("an answer is kept with who, when and how, and with what it was before", () => {
  const f = file()
  const answers = makeTestAnswers({ file: f, given: [], now })
  const anna = member("promotions-pricing")
  const r = answers.answer(fails(), { said: "right" }, anna)
  assert.deepEqual([r.status, r.message], [200, "Recorded: the test is right."])
  assert.match(r.done.join(" "), /counts as a finding to fix/)
  // A second instance, as after a restart and as the QA agent reads it: the same answer.
  const later = makeTestAnswers({ file: f, given: [], now })
  assert.deepEqual(later.all()["rule-max"], { said: "right", by: "Anna", how: "signed in", at: "2026-12-30T12:00:00.000Z", title: "A promotion above 30% is refused", owner: "Promotions & Pricing", id: "rule-max" })
  assert.deepEqual(answersNow({ file: f, given: [] })["rule-max"].said, "right")
  const next = makeTestAnswers({ file: f, given: [], now: () => new Date("2026-12-31T08:00:00Z") })
  const w = next.answer(fails(), { said: "wrong", reason: "  The limit is 35% since\nyesterday.  " }, admin)
  assert.equal(w.status, 200)
  const kept = next.all()["rule-max"]
  assert.deepEqual([kept.said, kept.by, kept.reason, kept.before.said, kept.before.by], ["wrong", "Ada", "The limit is 35% since yesterday.", "right", "Anna"])
  assert.equal(kept.accepts, undefined, "only a contract check holds for its differences")
  assert.deepEqual(next.history().map((h) => [h.by, h.did, h.id]), [["Ada", "The test is wrong", "rule-max"], ["Anna", "The test is right", "rule-max"]])
})

test("wrong takes a reason, not now takes a day, and nobody answers for another team", () => {
  const answers = makeTestAnswers({ file: file(), given: [], now })
  const anna = member("promotions-pricing")
  const no = (r, status, words) => { assert.equal(r.status, status); assert.match(r.message, words) }
  no(answers.answer(fails(), { said: "wrong", reason: "no" }, anna), 400, /why the test is wrong/)
  no(answers.answer(fails(), { said: "later" }, anna), 400, /after today, and at most a year ahead/)
  for (const until of ["2026-12-30", "2026-12-01", "2028-01-05", "soon", "2027-02-30", 20270115]) no(answers.answer(fails(), { said: "later", until }, anna), 400, /Choose the day/)
  no(answers.answer(fails(), { said: "maybe" }, anna), 400, /one of the three/)
  no(answers.answer(fails(), { said: "right" }, null), 403, /Sign in first/)
  no(answers.answer(fails(), { said: "right" }, reader), 403, /team member for Promotions & Pricing, or as admin/)
  no(answers.answer(fails(), { said: "right" }, member("catalogue")), 403, /team member/)
  no(answers.answer(fails({ status: "pass" }), { said: "right" }, anna), 409, /holds now/)
  no(answers.answer(null, { said: "right" }, anna), 404, /no test of this name/)
  assert.deepEqual(answers.all(), {}, "nothing was kept")
  const ok = answers.answer(fails(), { said: "later", until: "2027-01-15", reason: "After the January campaign." }, anna)
  assert.deepEqual([ok.status, ok.done], [200, ["The test is parked until 2027-01-15. On that day it is asked again."]])
})

test("wrong on a contract check keeps the differences it was said on", () => {
  const answers = makeTestAnswers({ file: file(), given: [], now })
  const seen = ["promotions[].a: null, contract says string"]
  const r = answers.answer(contract(seen), { said: "wrong", reason: "The shop leaves it empty where nothing applies." }, admin)
  assert.match(r.done.join(" "), /A difference that is new is a new question/)
  assert.deepEqual(answers.all()["contract-list"].accepts, seen)
  assert.equal(stateOf(contract([...seen, "promotions[].id: missing, contract says required"]), answers.all()["contract-list"], NOW), "waiting")
})

test("an answer can be taken back, by who may answer", () => {
  const answers = makeTestAnswers({ file: file(), given: [], now })
  const anna = member("promotions-pricing")
  assert.equal(answers.back("rule-max", anna, fails()).status, 404)
  answers.answer(fails(), { said: "wrong", reason: "The shop means something else here." }, anna)
  assert.equal(answers.back("rule-max", member("shop"), fails()).status, 403)
  assert.equal(answers.back("rule-max", null, fails()).status, 403)
  const r = answers.back("rule-max", anna, null)
  assert.deepEqual([r.status, r.message], [200, "The answer is taken back."])
  assert.equal(stateOf(fails(), answers.all()["rule-max"], NOW), "waiting")
  assert.equal(answers.all()["rule-max"].before.said, "wrong", "what it was before stays")
  assert.match(answers.history()[0].did, /took back: the test is wrong, by Anna/)
  assert.equal(answers.back("rule-max", anna, fails()).status, 404, "nothing left to take back")
})

test("an answer given outside the page counts until a later one on the page", () => {
  const given = [said("wrong", { by: "Martijn", how: "said in the project chat; entered by Claude with a pull request", at: "2026-12-30T16:09:03Z" })]
  const f = file()
  const answers = makeTestAnswers({ file: f, given, now: () => new Date("2026-12-31T08:00:00Z") })
  assert.equal(stateOf(fails(), answers.all()["rule-max"], NOW), "set aside")
  // Taken back on the page: the answer from outside does not come back by itself.
  assert.equal(answers.back("rule-max", admin, fails()).status, 200)
  assert.equal(stateOf(fails(), makeTestAnswers({ file: f, given, now }).all()["rule-max"], NOW), "waiting")
  // An answer on the page from before the one outside loses to it.
  assert.equal(inForce({ kept: { "rule-max": said("right", { at: "2026-12-29T09:00:00Z" }) }, given })["rule-max"].said, "wrong")
  assert.equal(inForce({ kept: { "rule-max": said("right", { at: "2026-12-30T16:09:03Z" }) }, given })["rule-max"].said, "right", "at the same moment the page counts")
})

test("a file that cannot be read hides nothing: every failing test waits again", () => {
  const f = file()
  writeFileSync(f, "{ not json")
  const lines = []
  const answers = makeTestAnswers({ file: f, given: [], now, log: (l) => lines.push(l) })
  assert.deepEqual(answers.all(), {})
  assert.match(lines[0], /could not be read: every failing test waits for an answer again/)
  assert.deepEqual(answersNow({ file: f, given: [] }), {})
  assert.deepEqual(answersNow({ file: join(tmpdir(), "no-such-answers.json"), given: [] }), {})
})

test("the answers in the repository: each says who, when and how, and names only what the contract has", () => {
  const raw = JSON.parse(readFileSync(new URL("../ontology/test-answers.json", import.meta.url), "utf8")).answers
  assert.ok(raw.length >= 1)
  assert.equal(givenAnswers().length, raw.length, "every answer in the file is one the code takes")
  assert.equal(new Set(raw.map((a) => a.id)).size, raw.length, "one answer for a check")
  const spec = JSON.parse(readFileSync(new URL("./harbour-contract.openapi.json", import.meta.url), "utf8"))
  const deref = (s) => { for (let i = 0; s?.$ref && i < 20; i++) s = s.$ref.split("/").slice(1).reduce((o, k) => o?.[k], spec); return s }
  const props = (s) => { const at = deref(s); return Object.assign({}, ...(at?.allOf ?? []).map(props), at?.properties ?? {}) }
  const required = (s) => { const at = deref(s); return [...(at?.allOf ?? []).flatMap(required), ...(at?.required ?? [])] }
  /** The part of the contract a difference names, or undefined when the contract has no such place. */
  const placeOf = (schema, path) => path.split(".").filter(Boolean).reduce((s, part) => { const at = deref(props(s)[part.replace("[]", "")]); return part.endsWith("[]") ? at?.items : at }, schema)
  for (const a of raw) {
    assert.ok(valid(a), a.id)
    assert.match(a.how, /entered by .+ with a pull request/, `${a.id}: how it got here`)
    assert.doesNotMatch(a.how, /signed in/, `${a.id}: an answer in this file never reads as a sign-in`)
    assert.ok(a.owner && serviceOf(a.owner), `${a.id}: the team that owns it`)
    assert.ok(a.title, `${a.id}: the test in words, for when the report no longer has it`)
    if (!a.accepts && !a.accepts_like) continue
    assert.match(a.id, /^contract-list-[a-z-]+$/, `${a.id}: only a contract check holds for differences`)
    const schema = spec.paths[`/admin/${a.id.slice("contract-list-".length)}`]?.get?.responses?.["200"]?.content?.["application/json"]?.schema
    assert.ok(schema, `${a.id}: the contract has this list`)
    const lists = Object.entries(props(schema)).filter(([, v]) => deref(v)?.type === "array").map(([name]) => name)
    // A form takes the fields left empty in this check's own list. Nothing wider gets in through this file.
    for (const form of a.accepts_like ?? []) assert.ok(lists.some((list) => form === `${list}[]*: null, contract says *`), `${a.id}: "${form}" is wider than the empty fields of its own list`)
    for (const d of a.accepts ?? []) {
      const [, path, what] = /^([\w.[\]]+): (null, contract says \w+|missing, contract says required)$/.exec(d) ?? []
      assert.ok(path, `${a.id}: "${d}" is not a difference as the contract check words it`)
      assert.doesNotMatch(path, /\[\d/, `${a.id}: a difference names no item of a list`)
      assert.ok(lists.some((list) => path.startsWith(`${list}[].`)), `${a.id}: "${path}" is not in its own list`)
      const parent = placeOf(schema, path.split(".").slice(0, -1).join(".")), name = path.split(".").at(-1)
      assert.ok(parent && props(parent)[name], `${a.id}: the contract has no "${path}"`)
      if (what.startsWith("missing")) assert.ok(required(parent).includes(name), `${a.id}: the contract does not require "${path}"`)
      else assert.equal(`null, contract says ${deref(props(parent)[name]).type}`, what, `${a.id}: "${path}"`)
    }
  }
})

test("a form of difference takes what has that form and nothing else", () => {
  const a = said("wrong", { id: "contract-list", accepts_like: ["promotions[]*: null, contract says *"], accepts: ["promotions[].rules[].values[].id: missing, contract says required"] })
  const state = (...differences) => stateOf(contract(differences), a, NOW)
  assert.equal(state("promotions[].campaign.budget: null, contract says object", "promotions[].limit: null, contract says number", "promotions[].rules[].values[].id: missing, contract says required"), "set aside")
  assert.equal(state("promotions[].id: missing, contract says required"), "waiting", "a field that is left out and was not named")
  assert.equal(state("promotions[].status: number, contract says string"), "waiting", "another kind of difference")
  assert.equal(state("campaigns[].budget: null, contract says object"), "waiting", "another list")
  assert.equal(state("promotions.count: null, contract says number"), "waiting", "not inside the list")
  assert.match(again(contract(["promotions[].limit: null, contract says number", "promotions[].id: missing, contract says required"]), a, NOW), /not there: promotions\[\]\.id: missing, contract says required\.$/)
  // The page shows what such an answer holds for.
  const view = testsView({ health: { checks: [contract(["promotions[].limit: null, contract says number"])] }, answers: { "contract-list": a }, now: NOW })
  assert.deepEqual(view.set_aside[0].answer.holds_for, ["Every difference of this form: promotions[]*: null, contract says *", "promotions[].rules[].values[].id: missing, contract says required"])
  assert.match(testsPage(view, { now: NOW }), /What this answer holds for[\s\S]*Every difference of this form: promotions\[\]\*: null, contract says \*/)
})

test("a contract answer in the repository sets aside exactly what the contract check would report", () => {
  // The same code path as the QA agent: an answer of the shop with the accepted fields empty gives these differences and no other.
  const spec = { paths: { "/admin/things": { get: { responses: { 200: { content: { "application/json": { schema: { type: "object", properties: { things: { type: "array", items: { type: "object", required: ["id", "owner"], properties: { id: { type: "string" }, note: { type: "string" }, owner: { type: "object" } } } } } } } } } } } } } }
  const got = makeContractCheck(spec).check("GET", "/admin/things", { status: 200, json: { things: [{ id: "a", note: null }, { id: "b", note: null }] } })
  assert.deepEqual(got.differences, ["things[].note: null, contract says string", "things[].owner: missing, contract says required"])
  const a = said("wrong", { id: "contract-list", accepts: got.differences })
  assert.equal(stateOf({ id: "contract-list", status: "fail", differences: got.differences }, a, NOW), "set aside")
})

const health = {
  run_at: "2026-12-30T11:37:00Z",
  checks: [
    { id: "ok-1", kind: "rule", owner: "Promotions & Pricing", title: "A promotion without a campaign is refused", status: "pass" },
    fails({ id: "new", title: "Two promotions <b>at once</b>", evidence: "Both were made <script>alert(1)</script>", first_failed: "2026-12-29T12:00:00Z" }),
    fails({ id: "old", first_failed: "2026-12-06T13:02:42Z" }),
    fails({ id: "fix", owner: "Harbour Fresh shop", kind: "flow" }),
    fails({ id: "park" }),
    fails({ id: "aside", kind: "meaning" }),
    fails({ id: "back-again" }),
  ],
}
const answers = {
  fix: said("right", { id: "fix" }), park: said("later", { id: "park", reason: "After the January campaign." }),
  aside: said("wrong", { id: "aside", by: "Martijn", how: "said in the project chat; entered by Claude with a pull request", reason: "It is 0.6%, not 60%." }),
  "back-again": said("later", { id: "back-again", until: "2026-12-30" }),
}

test("the page's view: what waits (the oldest first), what is to fix, parked and set aside", () => {
  const view = testsView({ health, answers, history: [], now: NOW })
  assert.deepEqual([view.checks, view.holds, view.run_at], [7, 1, "2026-12-30T11:37:00Z"])
  assert.deepEqual(view.waiting.map((t) => [t.id, t.days]), [["old", 23], ["back-again", 10], ["new", 1]])
  assert.equal(view.oldest_days, 23)
  assert.match(view.waiting[1].again, /parked it until 2026-12-30/)
  assert.deepEqual([view.to_fix.map((t) => t.id), view.parked.map((t) => t.id), view.set_aside.map((t) => t.id)], [["fix"], ["park"], ["aside"]])
  assert.deepEqual(view.set_aside[0].answer, { said: "wrong", by: "Martijn", how: "said in the project chat; entered by Claude with a pull request", at: "2026-12-29T09:00:00Z", reason: "It is 0.6%, not 60%." })
  assert.deepEqual(view.holding, [{ title: "A promotion without a campaign is refused", owner: "Promotions & Pricing" }])
  const empty = testsView({ now: NOW })
  assert.deepEqual([empty.checks, empty.waiting, empty.oldest_days, empty.run_at], [0, [], null, null])
})

test("the page: three answers for what waits, one way back for what was answered, and nothing typed is markup", () => {
  const page = testsPage(testsView({ health, answers, history: [{ at: "2026-12-29T09:00:00Z", by: "Anna", id: "fix", title: "A <i>test</i>", did: "The test is right" }], now: NOW }), { nonce: "n", now: NOW })
  assert.match(page, /<h1>3 tests wait for an answer<\/h1>/)
  assert.match(page, /last run, 2026-12-30 11:37 UTC: 1 of 7 checks hold/)
  for (const id of ["old", "back-again", "new"]) for (const say of Object.keys(ANSWERS)) assert.ok(page.includes(`data-say="${say}" data-id="${id}"`), `${id}: ${say}`)
  for (const id of ["fix", "park", "aside"]) {
    assert.ok(page.includes(`data-say="back" data-id="${id}"`), `${id}: take it back`)
    assert.ok(!page.includes(`data-say="right" data-id="${id}"`), `${id} was answered: it asks nothing`)
  }
  assert.match(page, /fails since 2026-12-06, 23 days/)
  assert.match(page, /fails since 2026-12-29, 1 day</)
  assert.match(page, /<strong>Martijn: the test is wrong\.<\/strong> <span class="muted">2026-12-29 09:00 UTC, said in the project chat; entered by Claude with a pull request\.<\/span>/)
  assert.match(page, /Reason: <\/span>It is 0\.6%, not 60%\./)
  assert.match(page, /Parked until 2027-01-15\./)
  assert.match(page, /Asked again: <\/span>Anna parked it until 2026-12-30/)
  assert.match(page, /min="2026-12-31" max="2027-12-30"/, "the day to park until: after today, at most a year ahead")
  assert.ok(!page.includes("<script>alert") && !page.includes("<b>at once</b>") && !page.includes("<i>test</i>"), "what a check or a person says is shown as text")
  assert.match(page, /1 check holds/)
  assert.match(testsPage(testsView({ now: NOW }), { now: NOW }), /No test waits for an answer[\s\S]*has not run on this server yet/)
  assert.match(testsPage(testsView({ health: { checks: [fails()] }, now: NOW }), { now: NOW }), /<h1>1 test waits for an answer<\/h1>/)
})

test("where the page is read without a sign-in, it says that a person answered, not who", () => {
  const answers = { "rule-max": said("wrong"), given: said("wrong", { id: "given", how: "said in the project chat; entered by Claude with a pull request", by: "Martijn" }) }
  const history = [{ at: "2026-12-29T09:00:00Z", by: "Anna", id: "rule-max", title: "A promotion above 30% is refused", did: "The test is wrong" }, { at: "2026-12-29T10:00:00Z", by: "Bo", id: "x", title: "Another", did: "took back: the test is wrong, by Anna" }]
  // One that is asked again, because its day has come: that sentence names nobody either.
  answers.parked = said("later", { id: "parked", until: "2026-12-30" })
  const view = testsView({ health: { checks: [fails(), fails({ id: "given" }), fails({ id: "parked" })] }, answers, history, now: NOW, names: false })
  const text = JSON.stringify(view) + testsPage(view, { now: NOW })
  for (const name of ["Anna", "Bo", "Martijn", "Claude"]) assert.ok(!text.includes(name), name)
  assert.equal(view.waiting[0].again, "A named person parked it until 2026-12-30. That day has come, so it is asked again.")
  assert.equal(view.set_aside[0].answer.by, "A named person")
  assert.equal(view.set_aside[0].answer.reason, "The shop means something else here.", "the reason stays: it is why the test does not count")
  assert.equal(view.set_aside[1].answer.how, "said in the project chat; entered with a pull request")
  assert.deepEqual(view.history.map((h) => h.did), ["The test is wrong", "took back: the test is wrong"])
  // With a sign-in the names are there.
  assert.equal(testsView({ health: { checks: [fails()] }, answers, history, now: NOW }).set_aside[0].answer.by, "Anna")
})
