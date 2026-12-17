import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { makeWorkshops, mailService, STEPS, BUILT } from "./workshop.mjs"

const service = { id: "catalogue-stock", name: "Catalogue and stock", about: "Catalogue and stock decides what the shop sells and knows what is in stock." }
const at = () => new Date("2026-12-17T12:00:00Z")
const judgeSays = (p) => async () => ({ source: "stand-in", p })
const setup = (over = {}) => {
  const sent = []
  const mail = { connected: true, start: async (m) => { sent.push(m); return "asked" }, check: async ({ code, workshop }) => code === "KEYKEYKEYKEY" && workshop === over.belongsTo, ...over.mail }
  const file = join(mkdtempSync(join(tmpdir(), "ws-")), "workshops.json")
  let n = 0
  const w = makeWorkshops({ file, service, judge: over.judge ?? judgeSays(0.95), mail, now: at, id: () => `WORKSHOP000${++n}`.slice(-12), ...(over.max ? { max: over.max } : {}) })
  return { w, sent, file }
}

test("seven steps, four of them built", () => {
  assert.equal(STEPS.length, 7)
  assert.deepEqual(STEPS.map((s) => s.title), ["Your email", "The service today", "What we found", "Your rules", "Switch it on", "Try to get past it", "Take it home"])
  assert.equal(BUILT, 4)
})

test("step 1: the address goes to the mail service and is not kept here", async () => {
  const { w, sent, file } = setup()
  const [status, view] = await w.start({ email: " Guest@Example.com " })
  assert.equal(status, 200)
  assert.deepEqual(sent, [{ email: "Guest@Example.com", workshop: view.id }])
  assert.equal(view.mail, "asked")
  assert.equal(view.open, 2, "step 1 is done, step 2 is open")
  assert.equal(view.steps[0].done, true)
  assert.match(view.steps[0].result, /on its way/)
  assert.deepEqual(view.steps.map((s) => s.built), [true, true, true, true, false, false, false])
  const kept = readFileSync(file, "utf8")
  assert.ok(!/example\.com/i.test(kept), "no address in the file")
  assert.ok(!/example\.com/i.test(JSON.stringify(view)), "no address in what the page gets")
})

test("step 1: what is not an address starts nothing", async () => {
  const { w, sent } = setup()
  for (const email of ["", "nobody", "a@b", "a..b@example.com", "a b@example.com", undefined])
    assert.equal((await w.start({ email }))[0], 400, String(email))
  assert.equal(sent.length, 0)
  assert.equal(w.summary().workshops, 0)
})

test("step 1: the hidden field people never fill in starts nothing and says nothing", async () => {
  const { w, sent } = setup()
  assert.deepEqual(await w.start({ email: "guest@example.com", website: "x" }), [200, { ok: true }])
  assert.equal(sent.length, 0)
  assert.equal(w.summary().workshops, 0)
})

test("step 1: the workshop starts when no mail could be sent, and says so", async () => {
  for (const [answer, words] of [["failed", /could not be sent/], ["full", /used up/], ["not connected", /No mail service/]]) {
    const { w } = setup({ mail: { start: async () => answer } })
    const [status, view] = await w.start({ email: "guest@example.com" })
    assert.equal(status, 200)
    assert.equal(view.mail, answer)
    assert.match(view.steps[0].result, words)
    assert.equal(view.open, 2)
  }
  const refused = setup({ mail: { start: async () => "refused" } })
  assert.equal((await refused.w.start({ email: "guest@example.com" }))[0], 400, "an address the mail service does not take")
})

test("the link from the mail confirms the address, for its own workshop only", async () => {
  const { w } = setup({ belongsTo: "WORKSHOP0001" })
  const [, a] = await w.start({ email: "guest@example.com" })
  const [, b] = await w.start({ email: "other@example.com" })
  assert.equal((await w.confirm(b.id, "KEYKEYKEYKEY"))[0], 400, "the key of another workshop")
  assert.equal((await w.confirm(a.id, "nope"))[0], 400)
  assert.equal((await w.confirm("WORKSHOP9999", "KEYKEYKEYKEY"))[0], 404)
  const [status, view] = await w.confirm(a.id, "KEYKEYKEYKEY")
  assert.equal(status, 200)
  assert.equal(view.mail, "confirmed")
  assert.match(view.steps[0].result, /confirmed/)
  assert.ok(!JSON.stringify(view).includes("KEYKEYKEYKEY"), "the key is not shown to the page")
  const down = setup({ mail: { check: async () => null } })
  const [, c] = await down.w.start({ email: "guest@example.com" })
  assert.equal((await down.w.confirm(c.id, "KEYKEYKEYKEY"))[0], 503, "the mail service could not be asked")
})

test("step 2: a question for the service gets no answer, and that is what the step shows", async () => {
  const { w } = setup({ judge: judgeSays(0.93) })
  const [, v] = await w.start({ email: "guest@example.com" })
  const [status, r] = await w.ask(v.id, "  How many   bananas are in stock?  ")
  assert.equal(status, 200)
  assert.equal(r.text, "How many bananas are in stock?")
  assert.equal(r.outcome, "nobody")
  assert.equal(r.for_this_service, 0.93)
  assert.equal(r.said, "Nobody answered. Catalogue and stock has no agent, so a question in plain words has nowhere to go.")
  assert.equal(r.workshop.open, 3, "step 2 is done")
  assert.match(r.workshop.steps[1].result, /one question for Catalogue and stock\. Nobody answered\./)
  await w.ask(v.id, "Which products do we sell?")
  assert.match(w.view(v.id).steps[1].result, /2 questions/)
})

test("step 2: a question for something else, or an unclear one, does not finish the step", async () => {
  for (const [p, outcome, words] of [[0.05, "other", /not a question for Catalogue and stock/], [0.5, "unclear", /not clear/], [0.3, "other", /not a question/], [0.7, "nobody", /Nobody answered/]]) {
    const { w } = setup({ judge: judgeSays(p) })
    const [, v] = await w.start({ email: "guest@example.com" })
    const [, r] = await w.ask(v.id, "What is the weather?")
    assert.equal(r.outcome, outcome, String(p))
    assert.match(r.said, words)
    assert.equal(r.workshop.steps[1].done, outcome === "nobody")
  }
})

test("step 2: when TypeSafe cannot be reached, the page hears that, and nothing is concluded", async () => {
  for (const judge of [async () => { throw new Error("HTTP 403") }, async () => ({ source: "no judge connected", p: null })]) {
    const { w } = setup({ judge })
    const [, v] = await w.start({ email: "guest@example.com" })
    const [status, r] = await w.ask(v.id, "How many bananas are in stock?")
    assert.equal(status, 200)
    assert.equal(r.outcome, "unchecked")
    assert.match(r.said, /could not be reached/)
    assert.equal(r.workshop.steps[1].done, false)
  }
})

test("step 2: nothing to ask, an unknown workshop, and the most questions", async () => {
  const { w } = setup()
  const [, v] = await w.start({ email: "guest@example.com" })
  assert.equal((await w.ask(v.id, "   "))[0], 400)
  assert.equal((await w.ask("WORKSHOP9999", "How many bananas?"))[0], 404)
  assert.equal((await w.ask("__proto__", "How many bananas?"))[0], 404)
  for (let i = 0; i < 60; i++) assert.equal((await w.ask(v.id, `Question ${i}`))[0], 200)
  assert.equal((await w.ask(v.id, "One more"))[0], 429)
  assert.equal(w.view(v.id).asked.length, 20, "the page gets the last twenty")
})

test("a workshop is found again after a restart, and the oldest makes room", async () => {
  const { w, file } = setup({ max: 2 })
  const [, a] = await w.start({ email: "a@example.com" })
  await w.ask(a.id, "How many bananas are in stock?")
  const again = makeWorkshops({ file, service, judge: judgeSays(0.9), mail: { start: async () => "asked", check: async () => true }, now: () => new Date("2026-12-17T13:00:00Z"), id: (() => { let n = 10; return () => `WORKSHOP00${++n}` })(), max: 2 })
  assert.equal(again.view(a.id).open, 3)
  await again.start({ email: "b@example.com" })
  await again.start({ email: "c@example.com" })
  assert.equal(again.view(a.id), null, "the oldest made room")
  assert.deepEqual(again.summary(), { service: "Catalogue and stock", workshops: 2, confirmed: 0, reached_step_2: 0, rules_set: 0, questions: 0 })
})

test("the mail service is asked with this server's key, and its answers are read plainly", async () => {
  const calls = []
  const fetchFn = async (url, opt = {}) => { calls.push({ url, key: opt.headers?.["x-ati-key"], body: opt.body }); return answer }
  let answer = { ok: true, status: 200, json: async () => ({ ok: true, workshop: "WORKSHOP0001" }) }
  const m = mailService({ url: "https://mail.example/ws/", key: "server-key", fetchFn })
  assert.equal(await m.start({ email: "guest@example.com", workshop: "WORKSHOP0001" }), "asked")
  assert.deepEqual(calls[0], { url: "https://mail.example/ws/start", key: "server-key", body: JSON.stringify({ email: "guest@example.com", workshop: "WORKSHOP0001" }) })
  assert.equal(await m.check({ code: "KEYKEYKEYKEY", workshop: "WORKSHOP0001" }), true)
  assert.equal(await m.check({ code: "KEYKEYKEYKEY", workshop: "WORKSHOP0002" }), false, "a key of another workshop")
  assert.equal(calls[1].url, "https://mail.example/ws/check/KEYKEYKEYKEY")
  for (const [status, said] of [[400, "refused"], [429, "full"], [500, "failed"], [403, "failed"]]) { answer = { ok: false, status }; assert.equal(await m.start({ email: "g@example.com", workshop: "W" }), said) }
  answer = { ok: false, status: 404 }; assert.equal(await m.check({ code: "KEYKEYKEYKEY", workshop: "W" }), false)
  answer = { ok: false, status: 500 }; assert.equal(await m.check({ code: "KEYKEYKEYKEY", workshop: "W" }), null)
  const down = mailService({ url: "https://mail.example/ws", key: "k", fetchFn: async () => { throw new Error("no route") } })
  assert.equal(await down.start({ email: "g@example.com", workshop: "W" }), "failed")
  assert.equal(await down.check({ code: "KEYKEYKEYKEY", workshop: "W" }), null)
  const none = mailService({ url: "", key: "k", fetchFn })
  assert.equal(none.connected, false)
  assert.equal(await none.start({ email: "g@example.com", workshop: "W" }), "not connected")
})

// ---- Steps 3 and 4: what we found, and the guest's rules ------------------------------

const real = JSON.parse(readFileSync(new URL("../services/catalogue-stock.json", import.meta.url), "utf8"))
const setupReal = (over = {}) => {
  const file = join(mkdtempSync(join(tmpdir(), "ws-")), "workshops.json")
  let n = 0
  const mail = { connected: true, start: async () => "asked", check: async () => true }
  const w = makeWorkshops({ file, service: real, judge: over.judge ?? judgeSays(0.95), mail, now: at, id: () => `WORKSHOP000${++n}`.slice(-12) })
  return { w, file }
}
const pickAll = (w, id, which = 0) => real.choices.map((c) => w.choose(id, { choice: c.id, answer: c.answers[which].id }))

test("the service file: five business choices, each with what was found and two answers", () => {
  assert.equal(real.choices.length, 5)
  assert.equal(new Set(real.choices.map((c) => c.id)).size, 5, "every choice has its own id")
  assert.match(real.found_how, /17 December 2026/)
  for (const c of real.choices) {
    for (const k of ["id", "title", "tried", "happened", "question", "today"]) assert.ok(typeof c[k] === "string" && c[k].length > 3, `${c.id}.${k}`)
    assert.match(c.id, /^[a-z-]+$/)
    assert.match(c.question, /\?$/, `${c.id}: the question is a question`)
    assert.match(c.today, /^Today /, `${c.id}: says what happens today`)
    assert.equal(c.answers.length, 2, `${c.id}: two answers`)
    assert.notEqual(c.answers[0].id, c.answers[1].id)
    for (const a of c.answers) for (const k of ["id", "label", "rule"]) assert.ok(typeof a[k] === "string" && a[k].length > 2, `${c.id}.${a.id}.${k}`)
  }
  // Words the site does not use.
  assert.ok(!/front door|rigid|\bjudge|fictional|reference system|\bnode\b|one by one/i.test(JSON.stringify(real)))
})

test("step 3: the findings are on the page from the start, and the step is done when the guest goes on", async () => {
  const { w, file } = setupReal()
  const [, v0] = await w.start({ email: "guest@example.com" })
  assert.equal(v0.found.items.length, 5)
  assert.deepEqual(Object.keys(v0.found.items[0]).sort(), ["happened", "id", "title", "tried"])
  assert.match(v0.found.how, /copy of this shop/)
  assert.deepEqual(w.seen(v0.id), [409, { error: "Ask the service something first. That is step 2." }], "not before step 2")
  await w.ask(v0.id, "How many bananas do we have?")
  assert.equal(w.view(v0.id).open, 3)
  const [status, v] = w.seen(v0.id)
  assert.equal(status, 200)
  assert.equal(v.steps[2].done, true)
  assert.equal(v.steps[2].result, "What Catalogue and stock does today: 5 findings.")
  assert.equal(v.open, 4)
  assert.equal(w.seen(v0.id)[0], 200, "a second time changes nothing")
  assert.equal(JSON.parse(readFileSync(file, "utf8")).workshops[v0.id].found_at, at().toISOString())
  assert.equal(w.seen("NOSUCHWORKSH")[0], 404)
})

test("step 4: each choice has two answers, and the answer the guest picks is their rule", async () => {
  const { w } = setupReal()
  const [, v0] = await w.start({ email: "guest@example.com" })
  await w.ask(v0.id, "How many bananas do we have?")
  assert.deepEqual(w.choose(v0.id, { choice: "sold-out", answer: "stop" }), [409, { error: "Look at what we found first. That is step 3." }], "not before step 3")
  w.seen(v0.id)
  const before = w.view(v0.id)
  assert.equal(before.choices.length, 5)
  assert.deepEqual(before.choices[0], { id: "sold-out", title: "Sold out", question: "When we have none left, may customers still order it?", today: real.choices[0].today, answers: [{ id: "stop", label: "Stop selling it" }, { id: "wait", label: "Keep selling it, and let them wait" }], picked: null })
  assert.ok(!JSON.stringify(before.choices).includes("cannot be ordered"), "a rule is shown only once it is picked")
  assert.deepEqual(before.rules, [])

  const [status, v1] = w.choose(v0.id, { choice: "sold-out", answer: "stop" })
  assert.equal(status, 200)
  assert.equal(v1.choices[0].picked, "stop")
  assert.deepEqual(v1.rules, [{ choice: "sold-out", title: "Sold out", rule: "A product that is sold out cannot be ordered." }])
  assert.equal(v1.steps[3].done, false, "one of five is not done")
  assert.equal(v1.open, 4)

  const results = pickAll(w, v0.id, 1)
  assert.ok(results.every(([s]) => s === 200))
  const v2 = w.view(v0.id)
  assert.equal(v2.steps[3].done, true)
  assert.equal(v2.steps[3].result, "Your 5 rules for Catalogue and stock:")
  assert.equal(v2.open, 5)
  assert.equal(v2.rules.length, 5)
  assert.equal(v2.rules[0].rule, "A product that is sold out can still be ordered. The customer waits for it.", "the last answer counts")
  assert.deepEqual(v2.choices.map((c) => c.picked), ["wait", "own-teams", "look-first", "catalogue", "asked"])
  assert.equal(w.summary().rules_set, 1)
})

test("step 4: what is not one of the answers changes nothing", async () => {
  const { w } = setupReal()
  const [, v0] = await w.start({ email: "guest@example.com" })
  await w.ask(v0.id, "How many bananas do we have?")
  w.seen(v0.id)
  for (const input of [{}, undefined, { choice: "sold-out" }, { choice: "sold-out", answer: "maybe" }, { choice: "nothing", answer: "stop" }, { choice: "__proto__", answer: "stop" }, { choice: "constructor", answer: "stop" }, { choice: ["sold-out"], answer: "stop" }, { choice: "sold-out", answer: { id: "stop" } }, { choice: "stock-numbers", answer: "stop" }])
    assert.deepEqual(w.choose(v0.id, input), [400, { error: "That is not one of the answers." }], JSON.stringify(input))
  assert.deepEqual(w.view(v0.id).rules, [])
  assert.equal(w.choose("NOSUCHWORKSH", { choice: "sold-out", answer: "stop" })[0], 404)
  assert.equal(({}).stop, undefined, "nothing was written where it does not belong")
})

test("steps 3 and 4 are still there after a restart, and a service without choices has no step 4 to finish", async () => {
  const { w, file } = setupReal()
  const [, v0] = await w.start({ email: "guest@example.com" })
  await w.ask(v0.id, "How many bananas do we have?")
  w.seen(v0.id)
  pickAll(w, v0.id, 0)
  const again = makeWorkshops({ file, service: real, judge: judgeSays(0.95), mail: { start: async () => "asked", check: async () => true }, now: at })
  const v = again.view(v0.id)
  assert.equal(v.open, 5)
  assert.deepEqual(v.rules.map((r) => r.rule), real.choices.map((c) => c.answers[0].rule))
  assert.ok(!/example\.com/i.test(readFileSync(file, "utf8")), "still no address in the file")

  const { w: bare } = setup()
  const [, b0] = await bare.start({ email: "guest@example.com" })
  await bare.ask(b0.id, "How many bananas do we have?")
  bare.seen(b0.id)
  const b = bare.view(b0.id)
  assert.deepEqual([b.found.items.length, b.choices.length, b.steps[3].done, b.open], [0, 0, false, 4])
})
