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

// ---- A prepared change to the shop's data -------------------------------------------------------

const prepared = {
  id: "H-7K3Q9A", ref: "H-7K3Q9A", asked_by: "Harbour Fresh marketing team", service: "Catalogue and stock",
  request: "Show the products on the home page, grouped by aisle.", doubt: "The home page groups by collection and the shop holds none.",
  change: { lines: ['Make the collection "Dairy" and put 3 products in it: Milk; Eggs; Yoghurt.', 'Make the collection "Bakery" and put 1 product in it: <b>Sourdough</b>.'], ticket: "CAT-1" },
  texts: { "do-it": "Yes, make this change.", "will-not": "We will not make this change." },
}

test("a prepared change: the mail and the page show exactly the steps a yes carries out", async () => {
  const { t, mails } = setup(async () => { throw new Error("no model drafts anything for a prepared change") })
  const item = await t.openPrepared(prepared)
  assert.equal(item.key, undefined); assert.equal(item.kind, "change"); assert.deepEqual(KINDS.change.actions, ["do-it", "will-not", "ask"])
  const text = mails[0].text
  assert.match(mails[0].subject, /^\[H-7K3Q9A\] A change waits for your yes: Show the products/)
  assert.match(text, /Why it is with you: The home page groups by collection and the shop holds none\.\n\nThe prepared change:\n- Make the collection "Dairy" and put 3 products in it: Milk; Eggs; Yoghurt\.\n- Make the collection "Bakery"/)
  assert.match(text, /It is on your board as CAT-1\./)
  assert.match(text, /Advice: make the change\. The steps were checked against the shop as it is now\. A plain yes makes exactly this change\./)
  assert.equal((text.match(/https:\/\/ati\.example\/ati\/triage\/[\w-]+\?do=(do-it|will-not|ask)/g) ?? []).length, 3)
  const key = text.match(/\/ati\/triage\/([\w-]+)\?do=do-it/)[1]
  const html = page(t.find(key), { open: "do-it" })
  assert.match(html, /<h1>A change waits for your yes<\/h1>/)
  assert.match(html, /<b>The prepared change, on your board as CAT-1:<\/b><\/p><ul><li>Make the collection &quot;Dairy&quot; and put 3 products in it: Milk; Eggs; Yoghurt\.<\/li>/)
  assert.ok(!html.includes("<b>Sourdough"), "what the page shows is escaped")
  assert.match(html, /The prepared change is made in the shop at once, with your team&#39;s own rights\./)
  assert.match(html, /Nothing changes in the shop\. This line goes on the ticket\./)
  assert.match(html, /This question goes on the ticket, for the one who asked\./)
  assert.equal(t.byRef("H-7K3Q9A").state, "waiting")
})

test("a change that could not be made stays open; a yes that works closes it, once", async () => {
  const { t, mails } = setup()
  await t.openPrepared(prepared)
  const key = mails[0].text.match(/\/ati\/triage\/([\w-]+)\?do=do-it/)[1]
  let works = false
  const acts = { "do-it": async () => (works ? { message: "The change was made. Made the collection \"Dairy\"." } : { failed: "the shop answered 503", message: "The change stopped before the end: the shop answered 503. Nothing was changed. You can try again, or say no." }), "will-not": async (i, text) => ({ message: `Catalogue and stock will not make this change: ${text}` }), ask: async () => ({ message: "asked" }) }
  const stopped = await t.choose(key, "do-it", "Yes, make this change.", acts)
  assert.deepEqual([stopped.status, stopped.again], [200, true]); assert.match(stopped.message, /stopped before the end/)
  assert.equal(t.byRef("H-7K3Q9A").state, "waiting")
  assert.match(page(t.find(key), { message: stopped.message }), /You can try again, or say no\./)
  works = true
  const done = await t.choose(key, "do-it", "Yes, make this change.", acts)
  assert.equal(done.message, 'The change was made. Made the collection "Dairy".')
  assert.deepEqual([t.byRef("H-7K3Q9A").state, t.summary().by_choice["do-it"]], ["changed", 1])
  assert.equal((await t.choose(key, "will-not", "No after all.", acts)).status, 409)
  assert.equal((await t.choose(key, "send-on", "x", acts)).status, 409)
  // Saying no keeps its own words, apart from the catalogue team's "will not be added".
  const other = setup(); await other.t.openPrepared(prepared)
  const k2 = other.mails[0].text.match(/\/ati\/triage\/([\w-]+)\?do=will-not/)[1]
  await other.t.choose(k2, "will-not", "Not this season.", acts)
  assert.equal(other.t.byRef("H-7K3Q9A").state, "not changed")
  assert.equal((await other.t.choose(k2, "ticket", "x", acts)).status, 409)
})

test("a plain yes by mail means: make the prepared change", async () => {
  const { t } = setup(); const item = await t.openPrepared(prepared)
  const full = { ...item, drafts: item.drafts }
  assert.deepEqual(await readReply(full, "Yes."), { action: "do-it", text: "Yes, make this change." })
  // Any other reply is read by a model, which is told what each choice does for a prepared change.
  let told
  const no = await readReply(full, "No, not before the new season.", { model: async (user) => { told = user.choices; return JSON.stringify({ choice: "will-not", text: "No, not before the new season." }) }, judge: async () => ({ answers: { misreads: 0.05 } }) })
  assert.deepEqual(no, { action: "will-not", text: "No, not before the new season." })
  assert.equal(told["will-not"], "We will not. Nothing changes in the shop. This line goes on the ticket."); assert.match(told["do-it"], /made in the shop at once, with your team's own rights/)
  process.env.TRIAGE_REPLY_DOMAIN = "reply.example"
  try {
    const mail = mailFor({ ...full, key: "k" }, "https://ati.example")
    assert.match(mail.text, /If you reply with only "yes", this happens: make the change, with this text: "Yes, make this change\."/)
    assert.equal(mail.reply_to, "reply+k@reply.example")
  } finally { delete process.env.TRIAGE_REPLY_DOMAIN }
})

test("the trail of a change request says what a person decided", async () => {
  const { trailPage } = await import("./triage.mjs")
  const html = trailPage({ ref: "H-7K3Q9A", asked_at: "2026-12-19T20:40:00Z", asked_by: "Harbour Fresh marketing team", request: "Group the products by aisle.", steps: [{ at: "2026-12-19T20:40:30Z", what: "On the board of Catalogue and stock as CAT-1", reason: "With 4 prepared steps." }], person: { kind: "change", state: "changed", at: "2026-12-19T20:41:00Z", chosen_at: "2026-12-19T20:50:00Z", outcome: "The change was made. Made the collection \"Dairy\"." } })
  assert.match(html, /On the board of Catalogue and stock as CAT-1/); assert.match(html, /With 4 prepared steps\./)
  assert.match(html, /A person on the team said yes, and the change was made/); assert.match(html, /Made the collection &quot;Dairy&quot;\./)
  assert.match(trailPage({ ref: "H-1", asked_at: "2026-12-19T20:40:00Z", steps: [], person: { kind: "change", state: "not changed", at: "2026-12-19T20:41:00Z", outcome: "x" } }), /A person on the team said no/)
})

test("on the trail a ticket's key is a link to the ticket, and nothing else becomes one", async () => {
  const { trailPage } = await import("./triage.mjs")
  const html = trailPage({ ref: "H-7K3Q9A", asked_at: "2026-12-19T20:40:00Z", request: "x", steps: [{ at: "2026-12-19T20:40:30Z", what: "On the board of Catalogue and stock as CAT-4", reason: "See CAT-4, not CAT-40 or <b>SHOP-6</b>." }],
    parts: [{ team: "Catalogue and stock", way: "data", ticket: "CAT-4", url: "https://transformaitive.atlassian.net/browse/CAT-4" }, { team: "Shop front", way: "code", ticket: "SHOP-6", url: "javascript:alert(1)" }, { team: "x", way: "none" }] })
  assert.match(html, /On the board of Catalogue and stock as <a href="https:\/\/transformaitive\.atlassian\.net\/browse\/CAT-4">CAT-4<\/a>/)
  assert.match(html, /See <a href="[^"]+">CAT-4<\/a>, not CAT-40 or &lt;b&gt;SHOP-6&lt;\/b&gt;\./)
  assert.ok(!html.includes("javascript:"))
  const pr = "https://github.com/MartijnOost/harbour-pilot/pull/81"
  const withDraft = trailPage({ ref: "H-7K3Q9A", asked_at: "2026-12-19T20:40:00Z", request: "x", steps: [{ at: "2026-12-19T20:41:00Z", what: "The draft pull request is open", reason: `${pr} and https://evil.example/pull/2` }], parts: [{ team: "Shop front", way: "code", pull_request: pr }, { team: "x", way: "code", pull_request: "https://evil.example/pull/2" }] })
  assert.match(withDraft, new RegExp(`<a href="${pr}">${pr}</a> and https://evil\\.example/pull/2`))
})

test("the buttons show that they work, and the page's own script is the only one that runs", async () => {
  const { t, mails } = setup()
  await t.openPrepared(prepared)
  const key = mails[0].text.match(/\/ati\/triage\/([\w-]+)\?do=do-it/)[1]
  const html = page(t.find(key), { nonce: "n0nce" })
  assert.match(html, /<button data-busy="Making the change…"><span class="spin" aria-hidden="true"><\/span><span class="label">Make the change<\/span><\/button>/)
  assert.match(html, /<script nonce="n0nce">[\s\S]*b\.disabled = true[\s\S]*<\/script>$/)
  assert.doesNotMatch(page(t.find(key)), /<script/, "without a nonce there is no script")
})
