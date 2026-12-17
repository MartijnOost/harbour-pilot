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

test("seven steps, two of them built", () => {
  assert.equal(STEPS.length, 7)
  assert.deepEqual(STEPS.map((s) => s.title), ["Your email", "The service today", "What we found", "Your rules", "Switch it on", "Try to get past it", "Take it home"])
  assert.equal(BUILT, 2)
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
  assert.deepEqual(view.steps.map((s) => s.built), [true, true, false, false, false, false, false])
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
  assert.deepEqual(again.summary(), { service: "Catalogue and stock", workshops: 2, confirmed: 0, reached_step_2: 0, questions: 0 })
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
