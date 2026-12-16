import { test } from "node:test"
import assert from "node:assert/strict"
import { makeTriage, needsPerson, checkDrafts, mailFor, page, LABELS } from "./triage.mjs"

const body = { id: "r1", verdict: "people", reason: "The judge is not sure whether this stays within a rule.", request: { text: "Give our members 20% off next weekend" }, requester: { label: "Harbour Fresh marketing team" }, source: "visitor" }
const drafts = { reworded: "Give Harbour Fresh members 20% off next weekend", answer: "Which members do you mean?", ticket: "A discount for a part of the members", advice: "send-on", why: "The request is clear once the brand is named." }
const acts = (log = []) => ({ "send-on": async (i, t) => { log.push(["send-on", t]); return { message: `Sent on as "${t}".` } }, answer: async (i, t) => { log.push(["answer", t]); return { message: `Answered: ${t}` } }, ticket: async (i, t) => { log.push(["ticket", t]); return { message: "On the team's board as PP-9." } } })
const setup = (model = async () => JSON.stringify(drafts)) => { const mails = []; const t = makeTriage({ base: "https://ati.example", model, mail: async (m) => { mails.push(m); return { sent: true } }, now: () => new Date("2026-12-16T12:00:00Z") }); return { t, mails } }
const keyOf = (mails) => mails[0].text.match(/\/ati\/triage\/([\w-]+)\?do=send-on/)[1]

test("only doubt about a request in plain words waits for a person", () => {
  assert.equal(needsPerson(body), true)
  for (const other of [{ verdict: "refused" }, { verdict: "accept" }, { proposal: true }, { request: { agent: {} } }, { source: "tester" }, { source: "agent" }, { source: "sandbox" }, { source: "team" }]) assert.equal(needsPerson({ ...body, ...other }), false, JSON.stringify(other))
})

test("the person gets a mail with the request, the doubt, the advice and three links", async () => {
  const { t, mails } = setup()
  const item = await t.open(body, { role: "fresh-marketing" })
  assert.equal(item.key, undefined, "the key travels in the mail only")
  assert.deepEqual([mails.length, mails[0].kind, t.waiting()], [1, "triage", 1])
  const text = mails[0].text
  assert.match(text, /Harbour Fresh marketing team asked Promotions & Pricing:\n"Give our members 20% off next weekend"/)
  assert.match(text, /Why it is with you: The judge is not sure/)
  assert.match(text, /Advice: send it on, reworded\. The request is clear once the brand is named\./)
  assert.equal((text.match(/https:\/\/ati\.example\/ati\/triage\/[\w-]+\?do=(send-on|answer|ticket)/g) ?? []).length, 3)
  assert.match(text, /Nothing happens until you press the button/)
  assert.deepEqual(Object.keys(LABELS), ["send-on", "answer", "ticket"], "three choices and no more")
})

test("code holds the drafts: no number the request did not hold, no link, no address", () => {
  const d = checkDrafts({ ...drafts, reworded: "Give members 25% off next weekend", answer: "Mail jan@example.com", ticket: "See https://example.com", advice: "approve" }, { request: body.request.text })
  assert.deepEqual([d.reworded, d.answer, d.ticket, d.advice], ["", "", "", null])
  assert.match(d.held, /25/)
  assert.equal(checkDrafts(drafts, { request: body.request.text }).reworded, drafts.reworded)
})

test("opening a link changes nothing; the button on the page does, once", async () => {
  const { t, mails } = setup(); await t.open(body, { role: "fresh-marketing" })
  const key = keyOf(mails); const log = []
  const html = page(t.find(key), { open: "send-on" })
  assert.equal((html.match(/<form/g) ?? []).length, 3)
  assert.match(html, /class="advised" id="open"/); assert.match(html, /Give Harbour Fresh members 20% off next weekend/)
  assert.equal(t.waiting(), 1, "reading the page is not choosing")
  assert.equal((await t.choose(key, "approve", "x", acts(log))).status, 400)
  assert.equal((await t.choose(key, "answer", "  ", acts(log))).status, 400)
  assert.equal((await t.choose("nope", "answer", "x", acts(log))).status, 404)
  const done = await t.choose(key, "answer", "Which members do you mean?", acts(log))
  assert.deepEqual([done.status, done.message, log.length, t.waiting()], [200, "Answered: Which members do you mean?", 1, 0])
  assert.equal((await t.choose(key, "ticket", "again", acts(log))).status, 409); assert.equal(log.length, 1)
  assert.deepEqual(t.outcome("r1"), { state: "answered", outcome: "Answered: Which members do you mean?" })
  assert.match(page(t.find(key)), /This request was handled/); assert.match(page(null), /Nothing waits/)
  assert.deepEqual(t.summary(), { waiting: 0, handled: 1, followed_advice: 0, by_choice: { "send-on": 0, answer: 1, ticket: 0 } })
})

test("a request that comes back in doubt after it was sent on leaves two choices", async () => {
  const { t, mails } = setup(); await t.open(body, { role: "fresh-marketing" })
  const key = keyOf(mails)
  const back = await t.choose(key, "send-on", drafts.reworded, { ...acts(), "send-on": async () => ({ again: "Still not sure about the rule." }) })
  assert.deepEqual([back.status, back.again, t.waiting()], [200, true, 1])
  assert.equal((page(t.find(key)).match(/<form/g) ?? []).length, 2)
  assert.equal((await t.choose(key, "send-on", "once more", acts())).status, 409)
  assert.equal((await t.choose(key, "ticket", "A discount for a part of the members", acts())).message, "On the team's board as PP-9.")
})

test("without a model the mail still goes, and the person writes; the page escapes what was asked", async () => {
  const { t, mails } = setup(async () => { throw new Error("no model") })
  await t.open({ ...body, request: { text: '<script>alert(1)</script> 10% off' } }, { role: "fresh-marketing" })
  assert.match(mails[0].text, /No advice could be drafted/)
  const html = page(t.find(keyOf(mails)))
  assert.ok(!html.includes("<script>alert")); assert.match(html, /&lt;script&gt;/)
})

test("what was passed on to another team by mail does not also wait for triage", () => {
  assert.equal(needsPerson({ ...body, to_team: "catalogue" }), false)
})
