import { test } from "node:test"
import assert from "node:assert/strict"
import { generateKeyPairSync, sign } from "node:crypto"
import { makeTeams, cardFor, wordsOf } from "./teams.mjs"
import { makeTriage } from "./triage.mjs"

const APP = "11111111-2222-3333-4444-555555555555", TENANT = "99999999-8888-7777-6666-555555555555"
const SERVICE = "https://smba.trafficmanager.net/emea/", CHANNEL = ["19:abc", "thread.tacv2"].join("@")
const NOW = new Date("2026-12-24T18:00:00Z")
const pair = generateKeyPairSync("rsa", { modulusLength: 2048 }), other = generateKeyPairSync("rsa", { modulusLength: 2048 })
const jwk = (p, kid, endorsements = ["msteams"]) => ({ ...p.publicKey.export({ format: "jwk" }), kid, endorsements })
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url")
function bearer(claims = {}, { kid = "k1", key = pair.privateKey, alg = "RS256" } = {}) {
  const t = NOW.getTime() / 1000
  const text = `${b64({ alg, typ: "JWT", kid })}.${b64({ iss: "https://api.botframework.com", aud: APP, exp: t + 3600, nbf: t - 60, serviceurl: SERVICE, ...claims })}`
  return `Bearer ${text}.${sign("RSA-SHA256", Buffer.from(text), key).toString("base64url")}`
}
let n = 0
const activity = (more = {}) => ({ type: "message", id: `m${++n}`, channelId: "msteams", serviceUrl: SERVICE, from: { name: "Evelien" }, conversation: { id: `${CHANNEL};messageid=m${n}`, conversationType: "channel" }, channelData: { tenant: { id: TENANT } }, ...more })
const body = { id: "r1", ref: "H-7K3Q9A", verdict: "people", reason: "The judge is not sure whether this stays within a rule.", request: { text: "Give our members 20% off [bananas](https://evil.example)" }, requester: { label: "Purchasing" } }
const drafts = { texts: { "send-on": "Give members 20% off bananas", answer: "Which members do you mean?", ticket: "A discount on bananas" }, advice: "send-on", why: "The request is clear." }

function setup({ work = async (i, t) => ({ message: `Sent on as "${t}".` }), read, env = {}, teamsDown = false, noToken = false } = {}) {
  const calls = [], did = [], log = [], mails = []
  const fetch = async (url, o = {}) => {
    const ok = (j) => ({ ok: true, status: 200, json: async () => j })
    if (url.endsWith("openidconfiguration")) return ok({ jwks_uri: "https://login.botframework.com/v1/.well-known/keys" })
    if (url.endsWith("/keys")) return ok({ keys: [jwk(pair, "k1"), jwk(other, "k2", ["webchat"])] })
    if (url.includes("login.microsoftonline.com")) { calls.push({ token: true, url, body: o.body }); if (noToken) return { ok: false, status: 401, json: async () => ({ error: "invalid_client", error_description: "AADSTS7000215: Invalid client secret provided for app Evelien-app." }) }; return ok({ access_token: "tok", expires_in: 3600 }) }
    if (teamsDown) return { ok: false, status: 401, json: async () => ({ error: { code: "BotNotInConversationRoster", message: "words with Evelien in it" }, message: "Authorization has been denied for this request." }) }
    const sent = JSON.parse(o.body); calls.push({ url, method: o.method, sent, auth: o.headers.authorization })
    return ok(url.endsWith("/v3/conversations") ? { id: `${CHANNEL};messageid=root${calls.length}`, activityId: `root${calls.length}` } : { id: `a${calls.length}` })
  }
  const acts = Object.fromEntries(["send-on", "answer", "ticket"].map((a) => [a, async (i, t) => { did.push([a, t]); return work(i, t) }]))
  const triage = makeTriage({ base: "https://ati.example", model: async () => JSON.stringify(drafts), mail: async (m) => { mails.push(m); return { sent: true } }, now: () => NOW })
  const teams = makeTeams({ triage, acts, appId: APP, tenant: TENANT, secret: "s", base: "https://ati.example", fetch, now: () => NOW, log: (l) => log.push(l), ...(read ? { read } : {}), ...env })
  const say = async (a, auth = bearer()) => { const r = await teams.receive(auth, a); if (r.after) await r.after(); return r }
  const texts = () => calls.filter((c) => c.sent?.text).map((c) => c.sent.text)
  return { teams, triage, calls, did, log, mails, say, texts, key: () => mails[0].text.match(/\/ati\/triage\/([\w-]+)\?/)[1] }
}
const press = (data) => activity({ type: "invoke", name: "adaptiveCard/action", value: { action: { type: "Action.Execute", verb: data.do, data }, trigger: "manual" } })
const flat = (card) => JSON.stringify(card)

test("without its three settings nothing of Teams is there", async () => {
  for (const env of [{ appId: "" }, { tenant: "" }, { secret: "" }]) {
    const w = setup({ env })
    assert.equal((await w.teams.receive(bearer(), activity({ text: "here" }))).status, 404)
    await w.triage.open(body, { role: "purchasing" })
    assert.deepEqual([w.calls.length, w.mails.length, w.teams.summary().on], [0, 1, false], "the mail goes as before")
  }
})

test("only Teams gets in: signed by Microsoft, for this bot, from our own organisation, now", async () => {
  const w = setup(), t = NOW.getTime() / 1000
  const [h, , s] = bearer().slice(7).split(".")
  const cases = {
    "no token": [undefined], "not a token": ["Bearer x"], "signed by someone else": [bearer({}, { key: other.privateKey })],
    "a key for another channel": [bearer({}, { kid: "k2", key: other.privateKey })], "an unknown key": [bearer({}, { kid: "k9" })],
    "no signature at all": [bearer({}, { alg: "none" })], "words changed after signing": [`Bearer ${h}.${b64({ iss: "https://api.botframework.com", aud: APP, exp: t + 9e5, serviceurl: SERVICE })}.${s}`],
    "another issuer": [bearer({ iss: "https://sts.windows.net/x/" })], "another bot": [bearer({ aud: "someone-else" })],
    expired: [bearer({ exp: t - 3600 })], "without an end": [bearer({ exp: undefined })], "not yet valid": [bearer({ nbf: t + 3600 })], "another service address": [bearer({ serviceurl: "https://evil.example/" })],
    "another organisation": [bearer(), { channelData: { tenant: { id: "other" } } }], "no organisation": [bearer(), { channelData: {} }], "another channel": [bearer(), { channelId: "webchat" }],
  }
  for (const [name, [auth, more]] of Object.entries(cases)) {
    const r = await w.teams.receive(auth, activity({ text: "here", ...more }))
    assert.deepEqual([r.status, r.after], [403, undefined], name)
  }
  assert.equal(w.teams.summary().places, 0)
  assert.equal((await w.teams.receive(bearer(), activity({ text: "here" }))).status, 200, "and the real one does")
})

test("a channel says it wants the questions, gets them next to the mail, and can stop", async () => {
  const w = setup()
  await w.triage.open({ ...body, id: "r0" }, {})
  assert.equal(w.calls.length, 0, "nobody asked for them yet")
  await w.say(activity({ text: "<at>Harbour</at> here" }))
  assert.match(w.texts()[0], /^Done\. Questions that need a person come here from now on\. They still go by mail too\./)
  await w.say(activity({ text: "<at>Harbour</at> here" }))
  assert.match(w.texts()[1], /already gets the questions/)
  await w.triage.open(body, { role: "purchasing" })
  const post = w.calls.filter((c) => c.url?.endsWith("/v3/conversations"))
  assert.equal(post.length, 1, "one card, in a thread of its own")
  assert.deepEqual([post[0].sent.channelData.channel.id, post[0].auth, w.mails.length], [CHANNEL, "Bearer tok", 2])
  assert.match(w.calls.find((c) => c.token).url, new RegExp(`/${TENANT}/oauth2/v2.0/token$`))
  await w.say(activity({ text: "<at>Harbour</at> stop" }))
  assert.match(w.texts().at(-1), /^Done\. No more questions come here/)
  await w.triage.open({ ...body, id: "r2" }, {})
  assert.equal(w.calls.filter((c) => c.url?.endsWith("/v3/conversations")).length, 1)
})

test("the card has the request, the doubt, the advice and every choice; no key, and no mark-up from others", async () => {
  const w = setup(); await w.triage.open(body, {})
  const item = w.triage.byId("r1"), card = cardFor(item, { base: "https://ati.example" })
  assert.doesNotMatch(flat(card), new RegExp(item.key))
  assert.deepEqual(card.actions.map((a) => a.title), ["Yes: send it on, reworded", "Answer the one who asked…", "Make it a ticket…", "The whole trail"])
  assert.ok(card.body.every((b) => b.type === "RichTextBlock"), "Teams reads mark-up in a TextBlock, never in a TextRun")
  assert.match(flat(card), /Purchasing asked:.*Why it is with you: The judge is not sure.*Advice: send it on, reworded\. The request is clear\./)
  assert.equal(card.actions[1].card.body[0].value, "Which members do you mean?")
})

test("a press on yes: the card changes at once, the work follows, and the card says what was done", async () => {
  const w = setup(); await w.say(activity({ text: "here" })); await w.triage.open(body, {})
  const r = await w.teams.receive(bearer(), press({ id: "r1", do: "send-on" }))
  assert.deepEqual([r.status, r.body.statusCode, r.body.type], [200, 200, "application/vnd.microsoft.card.adaptive"])
  assert.match(flat(r.body.value), /Evelien chose \\"send it on, reworded\\"\. Working on it…/)
  assert.deepEqual(r.body.value.actions.map((a) => a.title), ["The whole trail"], "no button to press twice")
  assert.equal(w.did.length, 0)
  await r.after(); await new Promise((d) => setTimeout(d, 5))
  assert.deepEqual(w.did, [["send-on", "Give members 20% off bananas"]])
  const put = w.calls.filter((c) => c.method === "PUT")
  assert.equal(put.length, 1)
  assert.match(flat(put[0].sent), /Handled.*Sent on as/)
  assert.match(decodeURIComponent(put[0].url), /;messageid=root\d+\/activities\/root\d+$/)
  const chosen = w.triage.byId("r1").chosen
  assert.deepEqual([chosen.by, chosen.via, chosen.followed_advice], ["Evelien", "teams", true])
  const again = await w.teams.receive(bearer(), press({ id: "r1", do: "send-on" }))
  assert.equal(again.after, undefined, "a second press does nothing")
  assert.match(flat(again.body.value), /Handled/)
  assert.doesNotMatch(JSON.stringify(w.triage.byRef("H-7K3Q9A")), /Evelien/, "the public trail holds no name")
})

test("a choice with the person's own text, and an empty one", async () => {
  const w = setup(); await w.say(activity({ text: "here" })); await w.triage.open(body, {})
  const empty = await w.teams.receive(bearer(), press({ id: "r1", do: "answer", text: "  " }))
  assert.equal(empty.after, undefined); assert.match(flat(empty.body.value), /Write what should go out first/)
  await w.say(press({ id: "r1", do: "answer", text: "Only gold members?" }))
  assert.deepEqual(w.did, [["answer", "Only gold members?"]])
})

test("a button from an older Teams comes as a message and does the same", async () => {
  const w = setup(); await w.say(activity({ text: "here" })); await w.triage.open(body, {})
  await w.say(activity({ value: { id: "r1", do: "send-on" } }))
  assert.equal(w.did.length, 1)
})

test("a plain yes under the question does what is advised", async () => {
  const w = setup(); await w.say(activity({ text: "here" })); await w.triage.open(body, {}); await w.triage.open({ ...body, id: "r2", ref: "H-222222" }, {})
  const root = w.calls.filter((c) => c.url?.endsWith("/v3/conversations")).length
  assert.equal(root, 2)
  const thread = decodeURIComponent((await (async () => { await w.say(activity({ text: "yes" })); return w.texts().at(-1) })()))
  assert.match(thread, /^2 questions wait here\. Answer under the one you mean, or name its reference/, "outside a thread it asks which one")
  assert.equal(w.did.length, 0)
  await w.say(activity({ text: "<at>Harbour</at> H-222222 yes" }))
  assert.deepEqual([w.triage.byId("r2").state, w.triage.byId("r1").state], ["sent on", "waiting"])
  assert.match(w.texts().at(-1), /^Done\. Sent on as/)
})

test("an answer in a thread is about the question at its top", async () => {
  const w = setup(); await w.say(activity({ text: "here" })); await w.triage.open(body, {}); await w.triage.open({ ...body, id: "r2", ref: "H-222222" }, {})
  const roots = w.calls.map((c, i) => c.url?.endsWith("/v3/conversations") ? `root${i + 1}` : null).filter(Boolean)
  await w.say(activity({ text: "<at>Harbour</at>&nbsp;yes", conversation: { id: `${CHANNEL};messageid=${roots[1]}`, conversationType: "channel" } }))
  assert.deepEqual([w.triage.byId("r1").state, w.triage.byId("r2").state], ["waiting", "sent on"])
})

test("words that are not clear do nothing, and it says so", async () => {
  const w = setup({ read: async () => ({ unclear: "it was not clear which choice the reply means" }) })
  await w.say(activity({ text: "here" })); await w.triage.open(body, {})
  await w.say(activity({ text: "hmm, maybe next week" }))
  assert.equal(w.did.length, 0)
  assert.match(w.texts().at(-1), /^Nothing was done, because it was not clear/)
})

test("another chat cannot answer a question it was not sent", async () => {
  const w = setup(); await w.say(activity({ text: "here" })); await w.triage.open(body, {})
  const elsewhere = { conversation: { id: `${CHANNEL.replace("abc", "zzz")};messageid=1`, conversationType: "channel" } }
  const r = await w.teams.receive(bearer(), { ...press({ id: "r1", do: "send-on" }), ...elsewhere })
  assert.equal(r.after, undefined)
  await w.say(activity({ text: "yes", ...elsewhere }))
  assert.equal(w.did.length, 0)
})

test("answered by mail: the card in Teams closes too, and the other way round nothing runs twice", async () => {
  let go; const held = new Promise((d) => { go = d })
  const w = setup({ work: async () => { await held; return { message: "Sent." } } })
  await w.say(activity({ text: "here" })); await w.triage.open(body, {})
  const acts = { "send-on": async () => { w.did.push(["mail"]); await held; return { message: "Sent." } } }
  const byMail = w.triage.choose(w.key(), "send-on", "Give members 20% off bananas", acts)
  await w.say(press({ id: "r1", do: "send-on" }))
  assert.deepEqual(w.did, [["mail"]], "Teams did not do it a second time")
  assert.match(flat(w.calls.filter((c) => c.method === "PUT").at(-1).sent), /Not done\. Someone is answering this right now/)
  go(); await byMail; await new Promise((d) => setTimeout(d, 5))
  assert.match(flat(w.calls.filter((c) => c.method === "PUT").at(-1).sent), /Handled/)
})

test("work that fails leaves the question open, with its buttons", async () => {
  const w = setup({ work: async () => { throw new Error("the shop is away") } })
  await w.say(activity({ text: "here" })); await w.triage.open(body, {})
  await w.say(press({ id: "r1", do: "send-on" }))
  assert.equal(w.triage.byId("r1").state, "waiting")
  const card = w.calls.filter((c) => c.method === "PUT").at(-1).sent.attachments[0].content
  assert.match(flat(card), /Not done\. Something went wrong here/); assert.equal(card.actions.length, 4)
})

test("Teams that does not answer stops neither the mail nor the question", async () => {
  const up = setup(); await up.say(activity({ text: "here" }))
  const w = setup({ teamsDown: true }); await w.say(activity({ text: "here" })).catch(() => {})
  await w.triage.open(body, {})
  assert.deepEqual([w.mails.length, w.triage.waiting()], [1, 1])
  assert.ok(w.log.some((l) => /H-7K3Q9A did not reach channel: Teams said 401/.test(l)))
})

test("the same message twice is one message", async () => {
  const w = setup(), a = activity({ text: "here" })
  await w.say(a); await w.say(a)
  assert.equal(w.texts().length, 1)
})

test("the words of a message, without mention and mark-up", () => {
  assert.equal(wordsOf('<p><at id="0">Harbour</at>&nbsp;yes &amp; thanks</p>'), "yes & thanks")
})

test("the status says how it goes: counts and Microsoft's own code, no name, place or word of a message", async () => {
  const fine = setup(); await fine.say(activity({ text: "test" }))
  assert.deepEqual(fine.teams.summary().since_start, { received: 1, refused: 0, sent: 1, not_sent: 0, last_trouble: null })
  const cases = [
    [{ teamsDown: true }, "Teams said 401, BotNotInConversationRoster"],
    [{ noToken: true }, "Microsoft gave no token (401, invalid_client, AADSTS7000215)"],
  ]
  for (const [how, what] of cases) {
    const w = setup(how); await assert.rejects(w.say(activity({ text: "a secret word" })))
    assert.deepEqual(w.teams.summary().since_start, { received: 1, refused: 0, sent: 0, not_sent: 1, last_trouble: { at: NOW.toISOString(), what } })
    assert.doesNotMatch(JSON.stringify(w.teams.summary()), /Evelien|secret word|smba|19:abc/)
  }
  const w = setup(); await w.say(activity({ text: "here" }), "Bearer bWluZQ.eA.eA")
  assert.deepEqual([w.teams.summary().since_start.refused, w.teams.summary().since_start.last_trouble.what], [1, "a message was refused: could not be checked"], "nothing a stranger sent stands on the page")
})

test("the finished card says who decided and when; a card answered by mail says it was not here", async () => {
  const w = setup(); await w.say(activity({ text: "here" })); await w.triage.open(body, {})
  const last = () => flat(w.calls.filter((c) => c.method === "PUT").at(-1).sent)
  const r = await w.teams.receive(bearer(), press({ id: "r1", do: "send-on" }))
  await r.after(); await new Promise((d) => setTimeout(d, 5))
  assert.match(last(), new RegExp(`Chosen by Evelien, ${new Date(w.triage.byId("r1").chosen.at).toLocaleString("en-GB", { timeZone: "Europe/Amsterdam", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`))
  const m = setup(); await m.say(activity({ text: "here" })); await m.triage.open(body, {})
  await m.triage.choose(m.key(), "send-on", "Give members 20% off bananas", { "send-on": async () => ({ message: "Sent on." }) }); await new Promise((d) => setTimeout(d, 5))
  assert.match(flat(m.calls.filter((c) => c.method === "PUT").at(-1).sent), /Answered outside Teams, /)
})

test("the team reads why it is with them in words for the team, not what the one who asked was told", async () => {
  const w = setup(); await w.say(activity({ text: "here" }))
  await w.triage.open({ ...body, reason: "They got a mail with your request." }, { doubt: "Your team decides what the shop sells. Nothing was changed yet." })
  const sent = flat(w.calls.filter((c) => c.method === "POST").at(-1).sent)
  assert.match(sent, /Your team decides what the shop sells\. Nothing was changed yet\./); assert.doesNotMatch(sent, /They got a mail/)
})
