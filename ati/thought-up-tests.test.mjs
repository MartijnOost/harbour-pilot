// The tests a model thinks up twice a day (thought-up-tests.mjs), on the stand-in for the shop's promotions.
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { asTest, formOk, idOf, instructions, readReply, thoughtUp } from "./thought-up-tests.mjs"
import { askGeneral, generalTests, PAST, tryGeneral } from "./general-questions.mjs"
import { FAULTS, shopWith } from "./planted-faults.mjs"
import { promotionShop } from "./standin-promotions.mjs"
import { keptNow, readKept } from "./proposed-tests.mjs"
import { testsView } from "./test-answers.mjs"

const NOW = "2026-12-30T12:00:00.000Z"
const hour = (n) => new Date(Date.parse(NOW) + n * 36e5).toISOString()
const FAST = { tries: 2, pause: 1 }
const tmp = () => join(mkdtempSync(join(tmpdir(), "thought-")), "explorer.json")
const T = (name, rule, setup, action, expect) => ({ name, rule, setup, action, expect })
const EVERYBODY = T("A promotion for members next to one for everybody is refused above 30%.", "Maximum discount together", [{ value: 20, days: [0, 10] }], { make: { value: 20, days: [2, 8], group: "members" } }, "refused")
const HOLDS = [
  EVERYBODY,
  T("A promotion of exactly 30% is allowed.", "Maximum discount", [], { make: { value: 30, days: [0, 10] } }, "allowed"),
  T("A fixed amount is refused.", "Percentage only", [], { make: { value: 5, type: "fixed", days: [0, 10] } }, "refused"),
  T("Without a campaign it is refused.", "Campaign needed", [], { make: { value: 5, campaign: null } }, "refused"),
  T("The market team cannot make one for every brand.", "Own brand only", [], { make: { value: 5, by: "market", brand: "all", days: [0, 10] } }, "refused"),
  T("The fresh team cannot make one for both brands.", "Own brand only", [], { make: { value: 5, brand: "both", days: [0, 10] } }, "refused"),
  T("The market team cannot change its own promotion.", "Team rights", [{ value: 5, by: "market", days: [0, 10] }], { change: 0, by: "market", set: { value: 4 } }, "refused"),
  T("A campaign cannot be stretched to 32 days.", "Campaign length", [{ value: 5, days: [0, 10] }], { change: 0, by: "pricing", set: { days: [0, 32] } }, "refused"),
  T("A campaign cannot lose its end date.", "Campaign length", [{ value: 5, days: [0, 10] }], { change: 0, by: "pricing", set: { days: [0, null] } }, "refused"),
  T("A promotion cannot leave its campaign.", "Campaign needed", [{ value: 5, days: [0, 10] }], { change: 0, by: "pricing", set: { campaign: null } }, "refused"),
  T("A promotion cannot become a fixed amount.", "Percentage only", [{ value: 5, days: [0, 10] }], { change: 0, by: "pricing", set: { type: "fixed" } }, "refused"),
  T("Of two drafts switched on at the same moment one is refused.", "Maximum discount together", [{ value: 20, days: [0, 10], status: "draft" }, { value: 20, days: [0, 10], status: "draft" }], { both: [{ change: 0, by: "pricing", set: { status: "active" } }, { change: 1, by: "pricing", set: { status: "active" } }] }, "one"),
  T("Two brands can each have 30% at the same moment.", "Maximum discount together", [], { both: [{ make: { value: 30, days: [0, 10] } }, { make: { value: 30, by: "market", days: [0, 10] } }] }, "allowed"),
]
const WRONG = T("A promotion of 25% is refused.", "Maximum discount", [], { make: { value: 25, days: [0, 10] } }, "refused")
const reply = (...list) => async () => JSON.stringify(list)
const right = async () => 0.9
const go = (shop, file, over = {}) => thoughtUp({ ...shop, now: NOW, file, again: FAST, judge: right, ...over })
const run = async (shop, file, now, over = {}) => {
  const thought = await go(shop, file, { now, model: async () => { throw new Error("not asked in this test") }, ...over })
  return { thought, ...(await askGeneral({ ...shop, now, file, again: FAST, answers: over.answers ?? {}, tests: thought.tests })) }
}

test("every form a test can have holds on a shop that does what the rules say, and leaves nothing behind", async () => {
  const shop = promotionShop({ now: NOW })
  for (const t of HOLDS) {
    assert.equal(formOk(t), true, t.name)
    assert.deepEqual([t.name, (await tryGeneral(asTest({ id: idOf(t), test: t }, { now: new Date(NOW) }), { ...shop, again: FAST })).ok], [t.name, true])
  }
  assert.deepEqual([shop.promotions.length, shop.campaigns.length], [0, 0])
})

test("what does not have the agreed form is left out, and a reply that is cut off still counts for what can be read", () => {
  const odd = [null, {}, { ...WRONG, expect: "one" }, { ...WRONG, action: { delete: 0 } }, { ...WRONG, setup: [{ value: 5 }] }, { ...WRONG, action: { make: { value: 25, days: [-3, 4] } } }, { ...WRONG, action: { make: { value: 25, days: [0, 900] } } },
    { ...WRONG, action: { make: { value: "25", days: [0, 1] } } }, { ...WRONG, action: { make: { value: 25, days: [0, 1], code: "MINE" } } }, { ...WRONG, action: { change: 0, by: "pricing", set: { value: 4 } } },
    { ...WRONG, setup: [{ value: 5, days: [0, 1] }], action: { change: 0, by: "pricing", set: { value: 4, status: "draft" } } }, { ...WRONG, setup: Array(4).fill({ value: 5, days: [0, 1] }) },
    { ...WRONG, action: { both: [{ both: [] }, { make: { value: 5, days: [0, 1] } }] } }]
  for (const t of odd) assert.equal(formOk(t), false, JSON.stringify(t))
  const text = JSON.stringify([WRONG, EVERYBODY], null, 1)
  assert.equal(readReply(`\`\`\`json\n${text}\n\`\`\``).length, 2)
  assert.deepEqual(readReply(text.slice(0, -40)), [WRONG])
  assert.deepEqual(readReply("Sorry, I cannot do that."), [])
})

test("the words for a person are made by code, from what is really sent", () => {
  const t = asTest({ id: "x", test: HOLDS[11] }, { now: new Date(NOW) })
  assert.equal(t.situation, "Days are counted from a day far ahead. There are (1) a draft of a promotion of 20% for Harbour Fresh from day 0 to day 10, (2) a draft of a promotion of 20% for Harbour Fresh from day 0 to day 10.")
  assert.equal(t.action, "At the same moment: Promotions & Pricing switches promotion 1 on; and Promotions & Pricing switches promotion 2 on.")
  assert.equal(t.result, "The shop does one of the two and refuses the other.")
  assert.equal(t.rule, "together-limit")
  assert.equal(asTest({ id: "x", test: HOLDS[6] }, { now: new Date(NOW) }).action, "The team of Harbour Market changes it to 4%.")
  assert.equal(t.setup[0].starts_at, "2027-07-01T00:00:00.000Z")
  for (const x of HOLDS) { const w = asTest({ id: "x", test: x }, { now: new Date(NOW) }); for (const part of [w.situation, w.action, w.result]) { assert.match(part, /^[A-Z].*\.$/); assert.doesNotMatch(part, /undefined|null|\[object/) } }
})

test("the instructions hold the desk's rules with today's settings, and fit in what the relay sends on", () => {
  const text = instructions({ max: 25, days: 14 })
  for (const w of ["Maximum discount:", "25%", "14 days", "Own brand only", "Team rights", "separate shops"]) assert.ok(text.includes(w), w)
  assert.ok(!text.includes("30%"))
  assert.ok(text.length < 8000, `${text.length} characters`)
})

test("a test that holds is dropped; one that fails is a question to a person after two runs, under a name that says nothing", async () => {
  const file = tmp(), broken = (await shopWith(FAULTS.find((f) => f.id === "together-everyone")))({ now: NOW })
  const first = await run(broken, file, NOW, { model: reply(...HOLDS) })
  assert.deepEqual(first.thought.stats, { last_asked: NOW, thought_up: 13, unusable: 0, hold: 12, unclear: 0, called_wrong: 0, new_tests: 1, kept: 1 })
  assert.deepEqual([first.proposed, first.in_turn], [0, 1])
  const second = await run(broken, file, hour(1))
  assert.deepEqual([second.proposed, second.in_turn, second.stats.proposed], [1, 0, 1])
  // Nothing of it is in what goes to the report.
  assert.ok(!JSON.stringify([second.checks, second.stats, second.thought.stats]).includes("members"))
  const asked = keptNow(file).tests[0]
  assert.match(asked.id, /^general-finding-/)
  assert.ok(asked.parts.situation.includes("a promotion of 20% for Harbour Fresh"))
  assert.match(asked.parts.why, /TypeSafe gives 90%/)
  // A person says it is right: a check that fails, with its words kept back.
  const answers = { [asked.id]: { id: asked.id, said: "right", at: hour(1), by: "Anna", how: "signed in" } }
  const third = await run(broken, file, hour(2), { answers })
  assert.equal(third.checks.find((c) => c.id === asked.id).title, PAST)
  // The shop is repaired: it holds, and stays a check.
  const good = promotionShop({ now: NOW })
  for (const n of [3, 4]) assert.deepEqual((await run(good, file, hour(n), { answers })).checks.filter((c) => c.id.startsWith("thought-")).map((c) => c.status), ["pass"])
})

test("one the shop passes before anybody answered leaves, and one that a person called wrong is not tried again", async () => {
  const file = tmp(), fault = FAULTS.find((f) => f.id === "together-everyone"), broken = (await shopWith(fault))({ now: NOW }), good = promotionShop({ now: NOW })
  await run(broken, file, NOW, { model: reply(EVERYBODY) })
  const repaired = await run(good, file, hour(1))
  assert.deepEqual([repaired.checks.length, repaired.proposed, repaired.in_turn, readKept(file).thought.tests.length, readKept(file).general.length], [1, 0, 0, 0, 0])

  const other = tmp()
  await run(broken, other, NOW, { model: reply(EVERYBODY) })
  await run(broken, other, hour(1))
  const id = keptNow(other).tests[0].id, answers = { [id]: { id, said: "wrong", reason: "Members may get both.", at: hour(1), by: "Anna", how: "signed in" } }
  const before = broken.calls.length
  const third = await run(broken, other, hour(2), { answers })
  assert.deepEqual([broken.calls.length, third.proposed, third.stats.ended], [before, 0, 1])
  // The model reads the reason, and the same question in other numbers is not raised again.
  let read = ""
  const again = { ...EVERYBODY, setup: [{ value: 25, days: [1, 9] }] }
  const later = await run(broken, other, hour(13), { answers, model: async (user) => { read = user; return JSON.stringify([again]) } })
  assert.match(read, /Members may get both\./)
  assert.deepEqual([later.thought.stats.new_tests, readKept(other).thought.tests.length], [0, 1])
  const view = testsView({ health: { run_at: hour(13), checks: later.checks }, answers, now: new Date(hour(14)), names: true, kept: keptNow(other) })
  assert.deepEqual(view.set_aside.map((x) => x.id), [id])
})

test("a mistake of the model is not put to people: TypeSafe says that what must follow is not right", async () => {
  const shop = promotionShop({ now: NOW }), file = tmp()
  const got = await go(shop, file, { model: reply(WRONG), judge: async () => 0.1 })
  assert.deepEqual([got.tests.length, got.stats.called_wrong, got.stats.new_tests], [0, 1, 0])
  const silent = await go(shop, tmp(), { model: reply(WRONG), judge: async () => { throw new Error("HTTP 502") } })
  assert.deepEqual([silent.tests.length, silent.stats.unclear], [0, 1])
})

test("the model is asked twice a day, and not again because the QA agent runs again", async () => {
  const shop = promotionShop({ now: NOW }), file = tmp()
  let asked = 0
  const model = async () => { asked++; return JSON.stringify([EVERYBODY]) }
  for (let n = 0; n < 48; n++) await go(shop, file, { now: hour(n), model })
  assert.equal(asked, 4)
  // No answer, or nothing that can be used, is no round: the next run asks again, and says why.
  const other = tmp()
  assert.match((await go(shop, other, { model: async () => { throw new Error("limit") } })).stats.error, /limit/)
  assert.match((await go(shop, other, { model: async () => "No." })).stats.error, /no usable test/)
  assert.equal((await go(shop, other, { now: hour(1), model })).stats.hold, 1)
})

test("a shop that is down is asked once, and nothing is kept of it", async () => {
  const shop = promotionShop({ now: NOW, down: true }), file = tmp()
  const got = await go(shop, file, { model: reply(...HOLDS) })
  assert.deepEqual([got.tests.length, got.stats.unclear, shop.calls.length], [0, 13, 1])
})

test("the fixed tests and the explorer's finds stay in the file as they were", async () => {
  const file = tmp(), shop = promotionShop({ now: NOW }), fixed = generalTests({ max: 30, days: 31, now: new Date(NOW) })
  writeFileSync(file, JSON.stringify({ probes: [{ id: "explore-1", claim: "A claim.", role: "fresh", body: {}, p: 0.9, open: true, seen: 1 }] }))
  const thought = await go(shop, file, { model: reply(EVERYBODY) })
  await askGeneral({ ...shop, now: NOW, file, again: FAST, tests: [...fixed, ...thought.tests] })
  const kept = readKept(file)
  assert.deepEqual([kept.probes.length, kept.general.length, kept.thought.at], [1, fixed.length, NOW])
})
