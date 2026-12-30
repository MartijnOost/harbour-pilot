// Every call in the contract, and wrong input (contract-questions.mjs): which requests the QA agent makes from the
// contract, what an answer of the shop says about them, and how the outcome on a copy of the shop reaches the report.
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { CONTRACT, contractTests, copyOutcomes, forAsking, partsOf, placesOf, right, tryContract } from "./contract-questions.mjs"
import { develop, themeOf } from "./developer.mjs"
import { askGeneral } from "./general-questions.mjs"
import { makeContractCheck } from "./contract-check.mjs"
import { keptNow, readKept } from "./proposed-tests.mjs"
import { isTrial } from "./trials.mjs"

const NOW = "2026-12-30T12:00:00.000Z", now = new Date(NOW)
const later = (n) => new Date(Date.parse(NOW) + n * 36e5).toISOString()
const tests = contractTests({ now })
const byId = (id) => tests.find((t) => t.id === id)
const FAST = { pause: 1, tries: 2 }
const tmp = () => join(mkdtempSync(join(tmpdir(), "contract-")), "kept.json")
const refusal = { status: 400, json: { type: "invalid_data", message: "Invalid request: that is wrong." } }
/** A shop that answers every request the same, or by a function of it. */
const shop = (answer) => { const asked = []; return { asked, call: async (method, path, how) => { asked.push({ method, path, ...how }); return typeof answer === "function" ? answer(method, path, how) : answer } } }

test("every call in the contract is asked, once without a sign-in and at least once as the contract says", () => {
  const ops = Object.entries(CONTRACT.paths).flatMap(([path, item]) => Object.keys(item).filter((m) => ["get", "post", "put", "patch", "delete"].includes(m)).map((m) => `${m.toUpperCase()} ${path}`))
  assert.ok(ops.length >= 12)
  assert.deepEqual(byId("contract-call-closed").cases.map((c) => c.what), ops)
  const asked = ["contract-call-lists", "contract-call-single", "contract-call-make"].flatMap((id) => byId(id).cases.map((c) => c.what))
  for (const op of ops) assert.ok(asked.some((a) => a.replace("nothing-has-this-id", "{id}").startsWith(op)), `${op} is never asked as the contract says`)
})

test("a call that is new in the contract gets its requests by itself, and one that makes something asks for a right request", () => {
  const spec = structuredClone(CONTRACT)
  spec.paths["/admin/stores"] = { get: { parameters: [{ name: "limit", in: "query", schema: { type: "number" } }], responses: {} } }
  const more = contractTests({ spec, now })
  assert.ok(more.find((t) => t.id === "contract-wrong-range").cases.some((c) => c.what === "GET /admin/stores?limit=-1"))
  spec.paths["/admin/stores"].post = { requestBody: { content: { "application/json": { schema: { type: "object", properties: {} } } } }, responses: {} }
  assert.throws(() => contractTests({ spec, now }), /POST \/admin\/stores, and there is no right request/)
})

test("the right requests hold what the contract asks for, and carry the QA agent's own names", () => {
  for (const [path, make] of Object.entries(right(now))) {
    const schema = CONTRACT.paths[path].post.requestBody.content["application/json"].schema
    assert.deepEqual(makeContractCheck(CONTRACT).differences(make(), schema), [], path)
    assert.deepEqual(placesOf(CONTRACT, schema, make()).filter((p) => p.required && !p.there).map((p) => p.place.join(".")), [], path)
    assert.equal(placesOf(CONTRACT, schema, make()).length > 4, true)
  }
  assert.ok(isTrial(right(now)["/admin/promotions"]()), "a promotion that stays behind is removed at the next run")
  assert.notEqual(right(now)["/admin/campaigns"]().campaign_identifier, right(now)["/admin/campaigns"]().campaign_identifier)
})

test("a wrong request is wrong in one thing only", () => {
  const plain = JSON.stringify(Object.keys(right(now)["/admin/promotions"]()).sort())
  const one = byId("contract-wrong-missing").cases.find((c) => c.what === "POST /admin/promotions without campaign.name").makes()
  assert.equal(JSON.stringify(Object.keys(one).sort()), plain)
  assert.deepEqual(Object.keys(one.campaign), ["campaign_identifier", "starts_at", "ends_at"])
  const typed = byId("contract-wrong-type").cases.find((c) => c.what === 'POST /admin/promotions with application_method.value: "ten"').makes()
  assert.equal(typed.application_method.value, "ten")
  assert.equal(typed.application_method.type, "percentage")
  assert.deepEqual(byId("contract-wrong-empty").cases.map((c) => c.what.replace(/^POST \/admin\//, "")).sort(), ["campaigns with an empty campaign_identifier", "campaigns with an empty name", "price-lists with an empty title", "promotions with an empty campaign.campaign_identifier", "promotions with an empty campaign.name", "promotions with an empty code"])
})

test("only what reads is asked of the shop itself", async () => {
  for (const t of tests.filter((x) => x.reads)) for (const c of t.cases) assert.ok(c.method === "GET" || c.signed === false, `${t.id}: ${c.what}`)
  const s = shop(refusal)
  for (const t of forAsking(tests, { call: s.call, ...FAST })) await t.run()
  assert.ok(s.asked.length > 100)
  assert.deepEqual(s.asked.filter((a) => a.method !== "GET" && a.signed).length, 0)
})

test("wrong input that is taken, an error of the shop itself, and a refusal that says nothing all fail", async () => {
  const t = byId("contract-wrong-range")
  assert.equal((await tryContract(t, { call: shop(refusal).call, ...FAST })).ok, true)
  const error = await tryContract(t, { call: shop({ status: 500, json: { type: "unknown_error", message: "An unknown error occurred." } }).call, ...FAST })
  assert.deepEqual([error.ok, error.way, error.fails.length], [false, "error", t.cases.length])
  assert.match(error.got, /answered 500 "An unknown error occurred\."/)
  const taken = await tryContract(t, { call: shop({ status: 200, json: {} }).call, ...FAST })
  assert.deepEqual([taken.ok, taken.way], [false, "taken"])
  assert.match((await tryContract(t, { call: shop({ status: 400, json: null }).call, ...FAST })).got, /without saying what is wrong/)
  assert.match((await tryContract(t, { call: shop({ status: 403, json: refusal.json }).call, ...FAST })).got, /answered 403/)
})

test("a shop that is down, busy or does not know the sender says nothing about a request", async () => {
  const t = byId("contract-wrong-range")
  for (const status of [502, 503, 409, 429, 401]) {
    const got = await tryContract(t, { call: shop({ status, json: null }).call, ...FAST })
    assert.deepEqual([got.ok, got.down], [null, true], String(status))
  }
  assert.equal((await tryContract(t, { call: async () => { throw new Error("refused") }, ...FAST })).ok, null)
  let n = 0
  assert.equal((await tryContract(t, { call: async () => (n++ ? refusal : { status: 502, json: null }), ...FAST })).ok, true, "asked again, it answers")
})

test("without a sign-in every call is refused, and only a missing item is a 404", async () => {
  const closed = (path) => (path.startsWith("/store/") ? { status: 400, json: { type: "not_allowed", message: "Publishable API key required." } } : { status: 401, json: null })
  assert.equal((await tryContract(byId("contract-call-closed"), { call: shop((m, p) => closed(p)).call, ...FAST })).ok, true)
  assert.equal((await tryContract(byId("contract-call-closed"), { call: shop((m, p) => (m === "POST" ? refusal : closed(p))).call, ...FAST })).ok, false, "a body that is read before the sign-in is a finding")
  assert.equal((await tryContract(byId("contract-call-single"), { call: shop({ status: 404, json: { type: "not_found", message: "Not found." } }).call, ...FAST })).ok, true)
  assert.equal((await tryContract(byId("contract-call-single"), { call: shop(refusal).call, ...FAST })).ok, false)
})

test("what a test made is removed again, also when it should have been refused", async () => {
  const gone = [], call = shop({ status: 200, json: { promotion: { id: "promo_1" } } }).call
  await tryContract(byId("contract-wrong-points"), { call, remove: async (json) => gone.push(json.promotion.id), ...FAST })
  assert.equal(gone.length, 3)
})

test("the file with the outcomes on a copy names every test that makes something, and no other", () => {
  const file = copyOutcomes()
  assert.deepEqual(Object.keys(file.tests), tests.filter((t) => !t.reads).map((t) => t.id))
  assert.match(file.on, /^harbour-shop [0-9a-f]{7,}$/)
  assert.ok(Number.isFinite(Date.parse(file.at)))
  for (const [id, o] of Object.entries(file.tests)) {
    assert.equal(typeof o.ok, "boolean", id)
    const known = new Set(byId(id).cases.map((c) => c.what))
    for (const f of o.fails ?? []) assert.ok(known.has(f.what), `${id}: "${f.what}" is no request of this test any more`)
  }
  assert.equal(copyOutcomes(new URL("./there-is-no-such-file.json", import.meta.url)), null)
  assert.equal(contractTests({ now, copy: null }).find((t) => !t.reads).known.ok, null)
})

test("one that holds is a check at once; one that fails is a proposed test with its requests, and the report has no word of it", async () => {
  const file = tmp(), s = shop((m, p, { signed }) => (!signed ? (p.startsWith("/store/") ? refusal : { status: 401, json: null }) : { status: 500, json: { type: "unknown_error", message: "An unknown error occurred." } }))
  const copy = { at: "2026-12-29T10:00:00.000Z", on: "harbour-shop abc1234", tests: Object.fromEntries(tests.filter((t) => !t.reads).map((t) => [t.id, { ok: true, got: "Fine.", fails: [] }])) }
  copy.tests["contract-wrong-points"] = { ok: false, way: "taken", got: "1 of 3 requests did not go as they must.", fails: [{ what: "POST /admin/promotions on a product that does not exist", wrong: "the shop took it" }] }
  const run = (at) => askGeneral({ admin: null, tokens: {}, channels: {}, now: at, file, tests: forAsking(contractTests({ now, copy }), { call: s.call, ...FAST }) })
  await run(NOW)
  const second = await run(later(1))
  const held = second.checks.find((c) => c.id === "contract-wrong-type")
  assert.deepEqual([held.kind, held.status, held.general, held.last_run, "rule" in held], ["contract", "pass", "wrong", copy.at, false])
  assert.ok(second.checks.some((c) => c.id === "contract-call-closed" && c.status === "pass" && c.last_run === later(1)))
  assert.ok(second.checks.every((c) => c.status === "pass"), "what fails is no check yet")
  assert.equal(second.checks.some((c) => c.id === "contract-wrong-points"), false)
  assert.deepEqual([second.proposed, second.in_turn], [3, 2], "a team starts with room for three")
  const asked = keptNow(file).tests.find((t) => t.id === "contract-wrong-points")
  assert.equal(asked.kind, "contract")
  assert.equal(asked.parts.request, "POST /admin/promotions on a product that does not exist")
  assert.match(asked.parts.happened, /on a fresh copy of the shop \(harbour-shop abc1234\), on 2026-12-29\. What was made for it was removed at once\./)
  assert.match(asked.parts.why, /wrong input refused/)
  // Wrong input that is taken goes before an error of the shop.
  const kept = readKept(file).general
  assert.ok(kept.find((g) => g.test === "contract-wrong-points").rank > kept.find((g) => g.test === "contract-wrong-range").rank)
})

test("a shop that is down does not hold back the outcomes from the copy, and one that held and fails is a failing check that names its requests", async () => {
  const file = tmp(), copy = { at: NOW, on: "harbour-shop abc1234", tests: Object.fromEntries(tests.filter((t) => !t.reads).map((t) => [t.id, { ok: true, got: "Fine." }])) }
  const run = (at) => askGeneral({ admin: null, tokens: {}, channels: {}, now: at, file, tests: forAsking(contractTests({ now, copy }), { call: async () => ({ status: 502, json: null }), pause: 1, tries: 1 }) })
  const first = await run(NOW)
  assert.equal(first.stats.hold, tests.filter((t) => !t.reads).length)
  copy.tests["contract-wrong-type"] = { ok: false, way: "taken", got: "1 of 45.", fails: [{ what: "a", wrong: "the shop took it" }] }
  const failing = (await run(later(1))).checks.find((c) => c.id === "contract-wrong-type")
  assert.deepEqual([failing.status, failing.differences, failing.evidence], ["fail", ["a: the shop took it"], "1 of 45."])
})

test("the words for people say what happened, and a long list of requests is cut", () => {
  const t = byId("contract-wrong-range"), p = partsOf(t, { got: "It failed.", fails: Array.from({ length: 50 }, (_, i) => ({ what: `GET /${i}` })) }, NOW)
  assert.match(p.request, /GET \/39\nand 10 more$/)
  assert.equal(p.happened, "It failed. Tried last on 2026-12-30 12:00 UTC. The QA agent only read.")
  for (const x of tests) for (const words of [x.situation, x.action, x.result, x.why]) assert.match(words, /^[A-Z].*[.]$/)
})

test("the developer agent takes a finding from these tests, and still none from the other contract checks", async () => {
  const written = [], finding = { kind: "contract", owner: "Promotions & Pricing", status: "fail", title: "Wrong input is refused.", evidence: "The shop took it.", withheld: true }
  const file = tmp()
  await develop({ findings: [{ ...finding, id: "contract-wrong-empty", general: "wrong" }, { ...finding, id: "contract-list-campaigns" }], rules: [], now: NOW, file, ticket: async (t) => { written.push(t.theme); return { created: true, key: "PP-1" } } })
  assert.deepEqual(written, [themeOf("contract-wrong-empty")])
})
