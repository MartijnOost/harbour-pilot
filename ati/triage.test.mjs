import { test } from "node:test"
import assert from "node:assert/strict"
import { makeTriage, needsPerson, checkDrafts, mailFor, page, LABELS, KINDS } from "./triage.mjs"

const body = { id: "r1", ref: "H-7K3Q9A", verdict: "people", reason: "The judge is not sure whether this stays within a rule.", request: { text: "Give our members 20% off next weekend" }, requester: { label: "Harbour Fresh marketing team" }, source: "visitor" }
const drafts = { texts: { "send-on": "Give Harbour Fresh members 20% off next weekend", answer: "Which members do you mean?", ticket: "A discount for a part of the members" }, advice: "send-on", why: "The request is clear once the brand is named." }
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
  assert.match(text, /^Reference H-7K3Q9A · 16 Dec 2026, 13:00 · Promotions & Pricing\n\nHarbour Fresh marketing team asked:\n"Give our members 20% off next weekend"/)
  assert.match(mails[0].subject, /^\[H-7K3Q9A\] A request waits for you/)
  assert.match(text, /The whole trail: https:\/\/ati\.example\/ati\/ref\/H-7K3Q9A/)
  assert.match(text, /Why it is with you: The judge is not sure/)
  assert.match(text, /Advice: send it on, reworded\. The request is clear once the brand is named\./)
  assert.equal((text.match(/https:\/\/ati\.example\/ati\/triage\/[\w-]+\?do=(send-on|answer|ticket)/g) ?? []).length, 3)
  assert.match(text, /Nothing happens until you press the button/)
  assert.deepEqual(KINDS.doubt.actions, ["send-on", "answer", "ticket"], "three choices and no more")
})

test("code holds the drafts: no number the request did not hold, no link, no address", () => {
  const d = checkDrafts({ texts: { "send-on": "Give members 25% off next weekend", answer: "Mail jan@example.com", ticket: "See https://example.com" }, advice: "approve" }, { request: body.request.text })
  assert.deepEqual([d.texts, d.advice], [{ "send-on": "", answer: "", ticket: "" }, null])
  assert.match(d.held, /25/)
  assert.equal(checkDrafts(drafts, { request: body.request.text }).texts["send-on"], drafts.texts["send-on"])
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
  assert.deepEqual([t.summary().handled, t.summary().by_choice.answer, t.summary().followed_advice], [1, 1, 0])
  assert.deepEqual(t.byRef("H-7K3Q9A").state, "answered")
})

test("a request that comes back in doubt after it was sent on leaves two choices", async () => {
  const { t, mails } = setup(); await t.open(body, { role: "fresh-marketing" })
  const key = keyOf(mails)
  const back = await t.choose(key, "send-on", drafts.texts["send-on"], { ...acts(), "send-on": async () => ({ again: "Still not sure about the rule." }) })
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

test("a request for the shop's range goes to the team that owns the products, with choices of its own", async () => {
  const mails = []
  const t = makeTriage({ base: "https://ati.example", model: async (user, system) => { assert.match(system, /start selling a product/); return JSON.stringify({ texts: { "will-add": "We will add strawberries.", "will-not": "We will not add strawberries.", ask: "Which strawberries do you mean?" }, advice: "ask", why: "The kind is not named." }) }, mail: async (m) => { mails.push(m); return { sent: true } }, now: () => new Date("2026-12-16T12:00:00Z") })
  await t.open({ ...body, to_team: "catalogue", request: { text: "The shop should sell strawberries" }, reason: "This is for the team of Catalogue and stock." }, { role: "fresh-marketing", kind: "catalogue", service: "Catalogue and stock" })
  const text = mails[0].text
  assert.match(text, /· Catalogue and stock\n/)
  assert.deepEqual((text.match(/\?do=([\w-]+)/g) ?? []), ["?do=will-add", "?do=will-not", "?do=ask"])
  // The model named no product, so code advises to ask first; the model's own advice is not used.
  assert.match(text, /Ask them something \(advised\)/)
  assert.ok(!text.includes("draft product"))
  const key = keyOf2(mails)
  assert.equal((await t.choose(key, "send-on", "x", {})).status, 400, "the other kind's choices are not offered here")
  const done = await t.choose(key, "will-add", "We will add strawberries.", { "will-add": async (i, x) => ({ message: `Catalogue and stock will add it: ${x}` }) })
  assert.deepEqual([done.status, t.outcome("r1").state], [200, "will be added"])
})
test("a named product makes a plain yes mean: we will add it, with a draft product", async () => {
  const { productIn, readReply } = await import("./triage.mjs")
  assert.equal(productIn("strawberries", "Yes, the shop should sell strawberries"), "Strawberries")
  assert.equal(productIn("organic strawberries 500g", "The shop should sell strawberries"), "", "only words the request holds")
  assert.equal(productIn("<b>x</b>", "sell <b>x</b>"), "")
  const mails = []
  const t = makeTriage({ base: "https://ati.example", model: async () => JSON.stringify({ texts: { "will-add": "We will add strawberries.", "will-not": "We will not add strawberries.", ask: "Which strawberries do you mean?" }, product: "strawberries", advice: "ask", why: "x" }), mail: async (m) => { mails.push(m); return { sent: true } }, now: () => new Date("2026-12-16T12:00:00Z") })
  await t.open({ ...body, to_team: "catalogue", request: { text: "The shop should sell strawberries" }, reason: "This is for the team of Catalogue and stock." }, { role: "fresh-marketing", kind: "catalogue", service: "Catalogue and stock" })
  assert.match(mails[0].text, /We will add it \(advised\)/)
  assert.match(mails[0].text, /also puts a draft product "Strawberries" in the shop's admin\. A draft is not for sale\./)
  const item = t.find(keyOf2(mails))
  assert.match(page(item), /a draft product &quot;Strawberries&quot; is put in the shop/)
  assert.deepEqual(await readReply(item, "Yes"), { action: "will-add", text: "We will add strawberries." })
  let got
  await t.choose(item.key, "will-add", "We will add strawberries.", { "will-add": async (i, x) => { got = i.drafts.product; return { message: "ok" } } })
  assert.equal(got, "Strawberries")
})
const keyOf2 = (mails) => mails[0].text.match(/\/ati\/triage\/([\w-]+)\?do=will-add/)[1]

// ---- A reply by mail ----
import { readReply } from "./triage.mjs"
const waiting = { kind: "doubt", request: "Give our members 20% off next weekend", drafts }
const sure = async () => ({ source: "fixture", answers: { misreads: 0.04 } })

test("a plain yes does what was advised; anything else is read, held and checked", async () => {
  assert.deepEqual(await readReply(waiting, "Yes."), { action: "send-on", text: drafts.texts["send-on"] })
  assert.match((await readReply({ ...waiting, drafts: { texts: {}, advice: null } }, "yes")).unclear, /no advice/)
  const reads = (r) => async () => JSON.stringify(r)
  assert.deepEqual(await readReply(waiting, "Ask them which members they mean", { model: reads({ choice: "answer", text: "Which members do you mean?" }), judge: sure }), { action: "answer", text: "Which members do you mean?" })
  const unclear = async (reply, o) => (await readReply(waiting, reply, { judge: sure, ...o })).unclear
  assert.match(await unclear("hmm", { model: reads({ choice: "unclear", text: "" }) }), /not clear which choice/)
  assert.match(await unclear("approve it", { model: reads({ choice: "approve", text: "ok" }) }), /not clear which choice/)
  assert.match(await unclear("answer them", { model: reads({ choice: "answer", text: "You get 30% instead." }) }), /a number that the reply did not/)
  assert.match(await unclear("answer them", { model: reads({ choice: "answer", text: "See https://x.example" }) }), /no text to send/)
  assert.match(await unclear("answer them", { model: reads({ choice: "answer", text: "No." }), judge: async () => ({ source: "f", answers: { misreads: 0.6 } }) }), /not sure the reply was read right/)
  assert.match(await unclear("answer them", { model: reads({ choice: "answer", text: "No." }), judge: async () => ({ source: "none", answers: null }) }), /could not be checked/)
  assert.match(await unclear("answer them", { model: async () => { throw new Error("x") } }), /could not be read/)
  assert.match(await unclear("send it on", { model: reads({ choice: "send-on", text: "x" }) }) ?? "ok", /ok/)
  assert.match((await readReply({ ...waiting, sent_on: true }, "send it on", { model: reads({ choice: "send-on", text: "x" }), judge: sure })).unclear, /not clear which choice/, "a choice that is no longer open cannot be replied into")
})

test("the mail says it can be replied to only when a reply address is set up", async () => {
  const { t, mails } = setup(); await t.open(body, { role: "fresh-marketing" })
  assert.equal(mails[0].reply_to, undefined); assert.ok(!mails[0].text.includes("reply to this mail"))
  process.env.TRIAGE_REPLY_DOMAIN = "reply.example"
  try {
    const again = setup(); await again.t.open(body, { role: "fresh-marketing" })
    assert.match(again.mails[0].reply_to, /^reply\+[\w-]{10,40}@reply\.example$/)
    assert.match(again.mails[0].text, /Or reply to this mail in your own words/)
    assert.match(again.mails[0].text, /If you reply with only "yes", this happens: send it on, reworded, with this text: "Give Harbour Fresh members 20% off next weekend"/)
  } finally { delete process.env.TRIAGE_REPLY_DOMAIN }
})

test("the trail of a request is a page a person can read", async () => {
  const { trailPage } = await import("./triage.mjs")
  const html = trailPage({ ref: "H-D35B47", asked_at: "2026-12-16T14:41:30.644Z", asked_by: "Harbour Fresh marketing team", request: "The shop should sell <b>strawberries</b>", verdict: "people", steps: [{ at: "2026-12-16T14:41:30.644Z", what: "decided: people", reason: "This is for the team of Catalogue and stock." }], person: { kind: "catalogue", state: "will be added", at: "2026-12-16T14:41:30.645Z", chosen_at: "2026-12-16T15:02:00.000Z", outcome: "Catalogue and stock will add it: We will add strawberries." } })
  assert.match(html, /<h1>H-D35B47<\/h1>/); assert.match(html, /16 Dec 2026, 15:41/); assert.match(html, /It went to a person/); assert.match(html, /The team will add it/); assert.match(html, /We will add strawberries/)
  assert.ok(!html.includes("<b>strawberries")); assert.ok(!html.includes("decided: people"))
  assert.match(trailPage({ ref: "H-1", asked_at: "2026-12-16T14:41:30.644Z", steps: [], person: { state: "waiting", at: "2026-12-16T14:41:30.645Z" } }), /It waits for a person since/)
  assert.match(trailPage(null), /No request has this reference/)
})
