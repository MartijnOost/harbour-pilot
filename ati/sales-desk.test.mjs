/** The page where a salesperson talks to the wholesaler's agent: who gets in, what is kept apart, and that every click shows. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createServer } from "node:net"
import { makeSalesDesk, salesPage } from "./sales-desk.mjs"
import { makeStandin, PEOPLE } from "./standin-salesforce.mjs"
import { runPage } from "./page-harness.mjs"

const now = () => new Date("2026-12-29T15:00:00Z")
const PLAN = JSON.stringify({ say: "", plan: { customer: "C2", deal: "new", lines: [{ product: "P8", quantity: 20, discount: 10 }], note: "", task: null } })
const desk = (more = {}) => { const saved = []; return { saved, d: makeSalesDesk({ now, ask: async () => ({ text: PLAN }), check: async () => ({ customer: 0.9, price: 0.8, note: 0.9, task: 0.9, missing: 0.1, person: 0 }), saved: (x) => saved.push(x), ...more }) } }

test("a plan is saved after a yes, in the practice account of that person only", async () => {
  const { d, saved } = desk()
  const [, a] = await d.act("anna", "Anna", "say", { text: "Restaurant group, 20 milk at 10%" })
  assert.equal(a.waiting, 1); assert.equal(a.inside.deals.length, 0)
  const [s, b] = await d.act("anna", "Anna", "yes", { n: 1 })
  assert.equal(s, 200); assert.equal(b.saved, true); assert.match(b.messages.at(-1).text, /^Saved in your practice account for/, "it was not saved in Salesforce, so it does not say so")
  assert.deepEqual(b.inside.deals.map((x) => x.lines), [["20 x Whole milk, 12 x 1 l, 10% off"]]); assert.equal(b.inside.tasks[0].whose, "the sales manager")
  assert.doesNotMatch(JSON.stringify(b), /00[1-9k][0-9]{6}/, "no ids of the account on the page"); assert.ok(!b.inside.customers.includes("Example Office Park"))
  assert.deepEqual(saved, [{ by: "Anna", what: ["a new deal", "the task for the sales manager"], real: false }])
  const [, ben] = await d.view("ben", "Ben"); assert.equal(ben.inside.deals.length, 0); assert.equal(ben.messages.length, 0)
  assert.equal((await d.act("anna", "Anna", "again"))[1].inside.deals.length, 0)
})

/** The real account is played by a second stand-in, through the same door as wholesaler.mjs has. */
const account = () => { const crm = makeStandin(); return { crm, real: { call: crm.call, people: async () => ({ sales: PEOPLE.sales, manager: PEOPLE.manager }), link: (id) => `https://made-up.my.salesforce.com/${id}` } } }
test("in the real account it is saved there, said so, and kept apart from the practice account", async () => {
  const { crm, real } = account(), { d, saved } = desk({ real }), R = { real: true }
  await d.act("m", "M", "say", { text: "Restaurant group, 20 milk at 10%" }, R)
  assert.equal((await d.act("m", "M", "yes", { n: 1 }))[1].saved, undefined, "a yes in the practice account is not one for the real account"); assert.equal(crm.db.Opportunity.length, 0)
  const [, a] = await d.act("m", "M", "yes", { n: 1 }, R)
  assert.equal(a.practice, false); assert.match(a.messages.at(-1).text, /^Saved in Salesforce for/); assert.equal(crm.db.Opportunity.length, 1); assert.deepEqual(saved.map((x) => x.real), [true])
  assert.equal(a.inside.deals[0].link, `https://made-up.my.salesforce.com/${crm.db.Opportunity[0].Id}`); assert.equal(a.inside.tasks[0].whose, "the sales manager"); assert.ok(!a.inside.customers.includes("Example Office Park"))
  crm.byHand("Opportunity", crm.db.Opportunity[0].Id, { Approved_discount__c: 10 })
  const [, b] = await d.act("m", "M", "again", {}, R)
  assert.equal(b.messages.length, 0); assert.deepEqual(b.inside.deals[0].lines, ["20 x Whole milk, 12 x 1 l, 10% off", "the manager said yes to 10%"], "a new conversation takes nothing out of Salesforce")
  assert.equal((await d.view("m", "M"))[1].inside.deals.length, 0)
})
test("a real account that is not there or does not answer: nothing is done, and what was saved stays said", async () => {
  assert.equal((await desk().d.view("m", "M", { real: true }))[0], 404)
  const shut = desk({ real: { ...account().real, people: async () => { throw new Error("refused") } } }); const [s, no] = await shut.d.act("m", "M", "say", { text: "x" }, { real: true }); assert.equal(s, 503); assert.match(no.error, /Nothing was done/)
  const { real } = account(), { d } = desk({ real: { ...real, call: (m, p, b) => (p.includes("Task") ? { ok: false, status: 500 } : real.call(m, p, b)) } })
  await d.act("m", "M", "say", { text: "Restaurant group, 20 milk at 10%" }, { real: true }); const [, a] = await d.act("m", "M", "yes", { n: 1 }, { real: true })
  assert.equal(a.saved, true); assert.equal(a.inside, null)
})

test("what the agent may not read is refused, and the page says so in Salesforce's words", async () => {
  const { crm, real } = account(), no = await crm.call("GET", `/query?q=${encodeURIComponent("SELECT Id, Description FROM Account WHERE OwnerId = 'x'")}`)
  assert.equal(no.status, 400); assert.equal(no.json[0].errorCode, "INVALID_FIELD")
  const { d } = desk({ real: { ...real, call: async () => no } }), [, a] = await d.view("m", "M", { real: true }); assert.equal(a.inside, null); assert.match(a.why, /^INVALID_FIELD: No such column 'Description'/)
  assert.match((await d.act("m", "M", "say", { text: "x" }, { real: true }))[1].messages.at(-1).text, /refused what I asked it, so nothing was saved/)
  const page = runPage(salesPage({ nonce: "n" }), { answer: () => talk({ inside: null, why: a.why }) }); await page.settle(); assert.match(page.$("deals").children[0].textContent, /refused it: INVALID_FIELD/)
})

test("the page says how sure TypeSafe was, and says it when it could not check", async () => {
  const [, a] = await desk().d.act("a", "A", "say", { text: "Restaurant group, 20 milk at 10%" }); assert.deepEqual(a.sure.find((x) => x.part === "the price request"), { part: "the price request", sure: 80 })
  for (const [sure, says] of [[[{ part: "the task", sure: 90 }, { part: "whether something is missing", sure: 80 }], /the task 90%, nothing is missing 80%/], [null, /could not check/]]) { const page = runPage(salesPage({ nonce: "n" }), { answer: () => talk({ sure }) }); await page.settle(); assert.match(page.$("sure").textContent, says); assert.equal(page.$("sure").hidden, false) }
  const none = runPage(salesPage({ nonce: "n" }), { answer: () => talk() }); await none.settle(); assert.equal(none.$("sure").hidden, true)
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
  for (const [id, doing, good] of [["send", "Thinking…", talk()], ["yes", "Saving…", talk({ waiting: null, saved: true })], ["no", "One moment…", talk({ waiting: null })], ["again", "One moment…", talk({ messages: [], waiting: null })]])
    for (const [answer, kind] of [[good, "said ok"], [{ status: 403, body: { error: "Talking takes a role." } }, "said no"], [talk({ failed: true }), "said no"], ["down", "said no"]]) {
      const page = runPage(salesPage({ nonce: "n" }), { answer: (p) => (p.endsWith("/talk") ? talk() : answer) }); await page.settle()
      page.$("text").value = "Restaurant group was closed"
      const r = await page.press(page.$(id))
      assert.notEqual(r.during, r.before, id); assert.notEqual(r.after, r.during, id); assert.ok(r.during.includes(doing), id); assert.equal(page.$("said").className, kind, id)
      assert.equal(page.$(id).disabled, false); if (id === "send") assert.equal(page.$("text").value, answer === good || answer.body?.failed ? "" : "Restaurant group was closed", "what was typed stays when it did not arrive")
      if (id === "yes") assert.deepEqual(page.calls.at(-1), ["/ati/wholesaler/yes", { n: 1, account: "practice" }])
    }
  const page = runPage(salesPage({ nonce: "n" }), { answer: () => talk() }); await page.settle(); await page.press(page.$("send")); assert.equal(page.$("said").className, "said no", "nothing typed"); assert.equal(page.calls.length, 1)
})

test("going to the real account and back shows, and what is said then goes there", async () => {
  const there = talk({ practice: false, mayReal: true, waiting: null, inside: { ...inside, deals: [{ name: "Milk", stage: "Prospecting", lines: [], link: "https://made-up.my.salesforce.com/1" }] } })
  for (const [answer, kind] of [[there, "said ok"], [{ status: 503, body: { error: "Not now." } }, "said no"], ["down", "said no"]]) {
    const page = runPage(salesPage({ nonce: "n" }), { answer: (p) => (p.endsWith("/talk") ? talk({ mayReal: true }) : answer) }); await page.settle()
    const r = await page.press(page.$("real")); assert.ok(r.during.includes("Opening…")); assert.notEqual(r.after, r.before); assert.equal(page.$("said").className, kind)
    assert.match(page.$("where").textContent, kind === "said ok" ? /real Salesforce account/ : /practice account of your own/, "it never says the real account when it is not there")
    page.$("text").value = "x"; await page.press(page.$("send")); assert.equal(page.calls.at(-1)[1].account, kind === "said ok" ? "real" : "practice")
    if (kind === "said ok") { const back = await page.press(page.$("practice")); assert.notEqual(back.after, back.before); assert.match(page.$("where").textContent, /practice account of your own/) }
  }
  const none = runPage(salesPage({ nonce: "n" }), { answer: () => talk({ inside: null }) }); await none.settle(); assert.equal(none.$("which").hidden, true, "only for who may"); assert.match(none.$("deals").children[0].textContent, /did not answer/)
})

test("on a running server: nobody reads or talks without a sign-in", async () => {
  const port = await new Promise((r) => { const s = createServer().listen(0, () => { const { port } = s.address(); s.close(() => r(port)) }) }), here = `http://127.0.0.1:${port}/ati/wholesaler`
  const server = spawn(process.execPath, [new URL("./server.mjs", import.meta.url).pathname], { env: { PATH: process.env.PATH, ATI_PORT: String(port), JEV_KEY: "a-test-secret", HARBOUR_API: "http://127.0.0.1:1" }, stdio: "ignore" })
  try {
    for (let i = 0; ; i++) { try { await fetch(`${here}/talk`); break } catch (e) { if (i > 100) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    assert.equal((await fetch(`${here}/talk`)).status, 401)
    assert.equal((await fetch(`${here}/talk?account=real`)).status, 401)
    assert.notEqual((await fetch(here, { redirect: "manual" })).status, 200)
    for (const act of ["say", "yes", "no", "again"]) assert.equal((await fetch(`${here}/${act}`, { method: "POST", body: '{"text":"x"}' })).status, 403, act)
  } finally { server.kill() }
})
