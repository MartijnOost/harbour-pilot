/** The page where a salesperson talks to the wholesaler's agent: who gets in, what is kept apart, and that every click shows. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createServer } from "node:net"
import { makeSalesDesk, salesPage } from "./sales-desk.mjs"
import { runPage } from "./page-harness.mjs"

const now = () => new Date("2026-12-29T15:00:00Z")
const PLAN = JSON.stringify({ say: "", plan: { customer: "C2", deal: "new", lines: [{ product: "P8", quantity: 20, discount: 10 }], note: "", task: null } })
const desk = (more = {}) => { const saved = []; return { saved, d: makeSalesDesk({ now, ask: async () => ({ text: PLAN }), check: async () => ({ asked: 0.9, person: 0 }), saved: (x) => saved.push(x), ...more }) } }

test("a plan is saved after a yes, in the practice account of that person only", async () => {
  const { d, saved } = desk()
  const [, a] = await d.act("anna", "Anna", "say", { text: "Restaurant group, 20 milk at 10%" })
  assert.equal(a.waiting, 1); assert.equal(a.inside.deals.length, 0)
  const [s, b] = await d.act("anna", "Anna", "yes", { n: 1 })
  assert.equal(s, 200); assert.equal(b.saved, true); assert.match(b.messages.at(-1).text, /^Saved in your practice account for/, "it was not saved in Salesforce, so it does not say so")
  assert.deepEqual(b.inside.deals.map((x) => x.lines), [["20 x Whole milk, 12 x 1 l, 10% off"]]); assert.equal(b.inside.tasks[0].whose, "the sales manager")
  assert.doesNotMatch(JSON.stringify(b), /00[1-9k][0-9]{6}/, "no ids of the account on the page"); assert.ok(!b.inside.customers.includes("Example Office Park"))
  assert.deepEqual(saved, [{ by: "Anna", what: ["a new deal", "the task for the sales manager"] }])
  assert.equal(d.view("ben", "Ben").inside.deals.length, 0); assert.equal(d.view("ben", "Ben").messages.length, 0)
  assert.equal((await d.act("anna", "Anna", "again"))[1].inside.deals.length, 0)
})

test("one thing at a time, a limit for a day, and nothing empty or endless", async () => {
  let go
  const { d } = desk({ perDay: 2, ask: () => new Promise((r) => { go = () => r({ text: PLAN }) }) })
  const first = d.act("a", "A", "say", { text: "Restaurant group, 20 milk at 10%" }); while (!go) await new Promise((r) => setImmediate(r))
  assert.equal((await d.act("a", "A", "yes", { n: 1 }))[0], 409); go(); await first
  for (const text of ["", " ", 5, "x".repeat(1001)]) assert.equal((await d.act("a", "A", "say", { text }))[0], 400)
  go = null; const second = d.act("b", "B", "say", { text: "x" }); while (!go) await new Promise((r) => setImmediate(r)); go(); await second
  assert.equal((await d.act("b", "B", "say", { text: "x" }))[0], 429)
  assert.equal((await d.act("a", "A", "yes", { n: 1 }))[0], 200, "a yes costs no message")
})

const inside = { customers: ["Example Lunch Rooms"], products: ["Eggs: €31.50"], deals: [], tasks: [] }
const talk = (more = {}) => ({ status: 200, body: { practice: true, messages: [{ who: "you", text: "hi" }, { who: "agent", text: "Is that right?" }], waiting: 1, inside, ...more } })
test("every click shows, also when the server refuses or does not answer", async () => {
  for (const [id, doing, good] of [["send", "Thinking…", talk()], ["yes", "Saving…", talk({ waiting: null, saved: true })], ["no", "One moment…", talk({ waiting: null })], ["again", "Emptying…", talk({ messages: [], waiting: null })]])
    for (const [answer, kind] of [[good, "said ok"], [{ status: 403, body: { error: "Talking takes a role." } }, "said no"], [talk({ failed: true }), "said no"], ["down", "said no"]]) {
      const page = runPage(salesPage({ nonce: "n" }), { answer: (p) => (p.endsWith("/talk") ? talk() : answer) }); await page.settle()
      page.$("text").value = "Restaurant group was closed"
      const r = await page.press(page.$(id))
      assert.notEqual(r.during, r.before, id); assert.notEqual(r.after, r.during, id); assert.ok(r.during.includes(doing), id); assert.equal(page.$("said").className, kind, id)
      assert.equal(page.$(id).disabled, false); if (id === "send") assert.equal(page.$("text").value, answer === good || answer.body?.failed ? "" : "Restaurant group was closed", "what was typed stays when it did not arrive")
      if (id === "yes") assert.deepEqual(page.calls.at(-1), ["/ati/wholesaler/yes", { n: 1 }])
    }
  const page = runPage(salesPage({ nonce: "n" }), { answer: () => talk() }); await page.settle(); await page.press(page.$("send")); assert.equal(page.$("said").className, "said no", "nothing typed"); assert.equal(page.calls.length, 1)
})

test("on a running server: nobody reads or talks without a sign-in", async () => {
  const port = await new Promise((r) => { const s = createServer().listen(0, () => { const { port } = s.address(); s.close(() => r(port)) }) }), here = `http://127.0.0.1:${port}/ati/wholesaler`
  const server = spawn(process.execPath, [new URL("./server.mjs", import.meta.url).pathname], { env: { PATH: process.env.PATH, ATI_PORT: String(port), JEV_KEY: "a-test-secret", HARBOUR_API: "http://127.0.0.1:1" }, stdio: "ignore" })
  try {
    for (let i = 0; ; i++) { try { await fetch(`${here}/talk`); break } catch (e) { if (i > 100) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    assert.equal((await fetch(`${here}/talk`)).status, 401)
    assert.notEqual((await fetch(here, { redirect: "manual" })).status, 200)
    for (const act of ["say", "yes", "no", "again"]) assert.equal((await fetch(`${here}/${act}`, { method: "POST", body: '{"text":"x"}' })).status, 403, act)
  } finally { server.kill() }
})
