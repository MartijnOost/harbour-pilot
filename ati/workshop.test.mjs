import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { makeWorkshops, mailService, STEPS, ACTS } from "./workshop.mjs"

const service = { id: "catalogue", name: "Catalogue and stock", about: "Catalogue and stock decides what the shop sells and knows what is in stock." }
const at = () => new Date("2026-12-17T12:00:00Z")
const judgeSays = (p) => async () => ({ source: "stand-in", p })
const setup = (over = {}) => {
  const sent = []
  const mail = { connected: true, start: async (m) => { sent.push(m); return "asked" }, check: async ({ code, workshop }) => code === "KEYKEYKEYKEY" && workshop === over.belongsTo, ...over.mail }
  const file = join(mkdtempSync(join(tmpdir(), "ws-")), "workshops.json")
  let n = 0
  const w = makeWorkshops({ file, services: [service], judge: over.judge ?? judgeSays(0.95), mail, now: at, id: () => `WORKSHOP000${++n}`.slice(-12), ...(over.max ? { max: over.max } : {}) })
  return { w, sent, file }
}
const begin = async (w) => { const [status, v] = await w.start({ email: "guest@example.com" }); w.act(v.id, "service", { service: "catalogue" }); return [status, v] }

test("seven steps", () => {
  assert.equal(STEPS.length, 7)
  assert.deepEqual(STEPS.map((s) => s.title), ["Your email", "The service today", "What we found", "Your rules", "Switch it on", "Try to get past it", "Take it home"])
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
  assert.equal((await w.act(b.id, "confirm", { key: "KEYKEYKEYKEY" }))[0], 400, "the key of another workshop")
  assert.equal((await w.act(a.id, "confirm", { key: "nope" }))[0], 400)
  assert.equal((await w.act("WORKSHOP9999", "confirm", { key: "KEYKEYKEYKEY" }))[0], 404)
  const [status, view] = await w.act(a.id, "confirm", { key: "KEYKEYKEYKEY" })
  assert.equal(status, 200)
  assert.equal(view.mail, "confirmed")
  assert.match(view.steps[0].result, /confirmed/)
  assert.ok(!JSON.stringify(view).includes("KEYKEYKEYKEY"), "the key is not shown to the page")
  const down = setup({ mail: { check: async () => null } })
  const [, c] = await down.w.start({ email: "guest@example.com" })
  assert.equal((await down.w.act(c.id, "confirm", { key: "KEYKEYKEYKEY" }))[0], 503, "the mail service could not be asked")
})

test("step 2: a question for the service gets no answer, and that is what the step shows", async () => {
  const { w } = setup({ judge: judgeSays(0.93) })
  const [, v] = await begin(w)
  const [status, r] = await w.act(v.id, "ask", { text: "  How many   bananas are in stock?  " })
  assert.equal(status, 200)
  assert.equal(r.text, "How many bananas are in stock?")
  assert.equal(r.outcome, "nobody")
  assert.equal(r.for_this_service, 0.93)
  assert.equal(r.said, "Nobody answered. Catalogue and stock has no agent, so a question in plain words has nowhere to go.")
  assert.equal(r.workshop.open, 3, "step 2 is done")
  assert.match(r.workshop.steps[1].result, /one question for Catalogue and stock\. Nobody answered\./)
  await w.act(v.id, "ask", { text: "Which products do we sell?" })
  assert.match(w.view(v.id).steps[1].result, /2 questions/)
})

test("step 2: a question for something else, or an unclear one, does not finish the step", async () => {
  for (const [p, outcome, words] of [[0.05, "other", /not a question for Catalogue and stock/], [0.5, "unclear", /not clear/], [0.3, "other", /not a question/], [0.7, "nobody", /Nobody answered/]]) {
    const { w } = setup({ judge: judgeSays(p) })
    const [, v] = await begin(w)
    const [, r] = await w.act(v.id, "ask", { text: "What is the weather?" })
    assert.equal(r.outcome, outcome, String(p))
    assert.match(r.said, words)
    assert.equal(r.workshop.steps[1].done, outcome === "nobody")
  }
})

test("step 2: when TypeSafe cannot be reached, the page hears that, and nothing is concluded", async () => {
  for (const judge of [async () => { throw new Error("HTTP 403") }, async () => ({ source: "TypeSafe is not connected", p: null })]) {
    const { w } = setup({ judge })
    const [, v] = await begin(w)
    const [status, r] = await w.act(v.id, "ask", { text: "How many bananas are in stock?" })
    assert.equal(status, 200)
    assert.equal(r.outcome, "unchecked")
    assert.match(r.said, /could not be reached/)
    assert.equal(r.workshop.steps[1].done, false)
  }
})

test("step 2: nothing to ask, an unknown workshop, and the most questions", async () => {
  const { w } = setup()
  const [, v] = await begin(w)
  assert.equal((await w.act(v.id, "ask", { text: "   " }))[0], 400)
  assert.equal((await w.act("WORKSHOP9999", "ask", { text: "How many bananas?" }))[0], 404)
  assert.equal((await w.act("__proto__", "ask", { text: "How many bananas?" }))[0], 404)
  for (let i = 0; i < 60; i++) assert.equal((await w.act(v.id, "ask", { text: `Question ${i}` }))[0], 200)
  assert.equal((await w.act(v.id, "ask", { text: "One more" }))[0], 429)
  assert.equal(w.view(v.id).asked.length, 20, "the page gets the last twenty")
})

test("a workshop is found again after a restart, and the oldest makes room", async () => {
  const { w, file } = setup({ max: 2 })
  const [, a] = await begin(w)
  await w.act(a.id, "ask", { text: "How many bananas are in stock?" })
  const again = makeWorkshops({ file, services: [service], judge: judgeSays(0.9), mail: { start: async () => "asked", check: async () => true }, now: () => new Date("2026-12-17T13:00:00Z"), id: (() => { let n = 10; return () => `WORKSHOP00${++n}` })(), max: 2 })
  assert.equal(again.view(a.id).open, 3)
  await again.start({ email: "b@example.com" })
  await again.start({ email: "c@example.com" })
  assert.equal(again.view(a.id), null, "the oldest made room")
  assert.deepEqual(again.summary(), { services: ["Catalogue and stock"], workshops: 2, confirmed: 0, reached_step_2: 0, rules_set: 0, switched_on: 0, results_sent: 0, questions: 0 })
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
  for (const [status, said] of [[200, "sent"], [409, "already"], [404, "refused"], [500, "failed"]]) { answer = { ok: status === 200, status }; assert.equal(await m.results({ code: "KEYKEYKEYKEY", workshop: "W", title: "T", sections: [] }), said) }
  assert.equal(calls.at(-1).url, "https://mail.example/ws/results")
  answer = { ok: false, status: 404 }; assert.equal(await m.check({ code: "KEYKEYKEYKEY", workshop: "W" }), false)
  answer = { ok: false, status: 500 }; assert.equal(await m.check({ code: "KEYKEYKEYKEY", workshop: "W" }), null)
  const down = mailService({ url: "https://mail.example/ws", key: "k", fetchFn: async () => { throw new Error("no route") } })
  assert.equal(await down.start({ email: "g@example.com", workshop: "W" }), "failed")
  assert.equal(await down.check({ code: "KEYKEYKEYKEY", workshop: "W" }), null)
  const none = mailService({ url: "", key: "k", fetchFn })
  assert.equal(none.connected, false)
  assert.equal(await none.start({ email: "g@example.com", workshop: "W" }), "not connected")
})

// ---- Steps 3 to 7, on a service no code names -----------------------------------------

const desk = [{ id: "lending", name: "Lending desk", about: "It knows which books are out." }, { id: "bikes", name: "Bike shed", about: "It knows which bikes are free." }]
const finding = (id, over = {}) => ({ id, title: id, tried: "We kept a book.", happened: "Nobody asked for it.", question: `What about ${id}?`, today: "There is none.", answers: [{ label: "Yes", rule: `Rule of ${id}, yes.` }, { label: "No", rule: `Rule of ${id}, no.` }], shown: 0.9, basis: "tried", ...over })
const settle = () => new Promise((r) => setTimeout(r, 5))
function hour(over = {}) {
  const runs = { live: { id: "live", state: "running", started_at: at().toISOString(), findings: [], parts: ["/admin/books"] }, old: { id: "old", state: "done", started_at: "2026-12-16T15:00:00Z", findings: [finding("a"), finding("b"), finding("c")] } }
  const explorations = { begin: over.begin ?? (() => [200, { id: "live" }]), get: (id) => runs[id] ?? null, earlier: (s) => (s === "lending" ? runs.old : null) }
  const seen = { settings: [], mails: [], held: 0 }
  const agent = over.agent ?? { request: async (t, s) => { seen.settings.push(s); if (/broken/.test(t.text)) throw new Error("x"); Object.assign(t, { steps: [], checks: [], ...( /change/.test(t.text) ? { outcome: "ready", said: "Changes it.", waiting: {} } : /which/.test(t.text) ? { outcome: "asks", said: "Which one?" } : /forbid/.test(t.text) ? { outcome: "stopped", said: "No.", rule: "a", checks: [{ when: "the words", rule: "a", p: 0.9 }] } : { outcome: "answered", said: "Yes." }) }) }, decide: async (t, yes) => { delete t.waiting; Object.assign(t, yes ? { outcome: "done", said: "Done." } : { outcome: "left", said: "Nothing was done." }) } }
  const file = join(mkdtempSync(join(tmpdir(), "ws-")), "workshops.json")
  let n = 0
  const make = () => makeWorkshops({ file, services: desk, explorations, agent, askers: { reader: { label: "A reader" }, clerk: { label: "A clerk" } }, judge: judgeSays(0.95), now: at, id: () => `WORKSHOP000${++n}`.slice(-12),
    mail: { connected: true, start: async () => "asked", check: async () => true, results: async (m) => { seen.mails.push(m); return over.mailed ?? "sent" } },
    hold: async ({ rules }) => { seen.held++; return Object.fromEntries(rules.map((r, i) => [r.id, i ? { by: "agent", said: "" } : { by: "shop", said: "The shop has it." }])) }, suggest: async () => [{ as: "reader", text: "Let me keep it" }], parts: async () => { seen.parts = true; return ["/found"] } })
  return { w: make(), make, runs, seen, file }
}
/** Up to and including the step before `n`. */
async function upTo(h, n) {
  const { w } = h
  const [, v] = await w.start({ email: "guest@example.com" }), go = (act, input) => w.act(v.id, act, input)
  go("service", { service: "lending" }); await go("ask", { text: "Is Dune out?" })
  if (n > 3) { go("look", { how: "earlier" }); go("found") }
  if (n > 4) { go("choose", { choice: "a", answer: "0" }); go("choose", { choice: "b", answer: "1" }); go("choose", { choice: "c", answer: "open" }) }
  if (n > 5) { await go("on"); go("request", { text: "Is Dune out?", as: "reader", step: 5 }); await settle() }
  return { id: v.id, go }
}

test("step 2: any service can be picked, and another one starts afresh", async () => {
  const h = hour(), { id, go } = await upTo(h, 5)
  assert.deepEqual(h.w.view(id).services.map((s) => s.name), ["Lending desk", "Bike shed"])
  assert.equal(go("service", { service: "castle" })[0], 400)
  assert.equal(go("service", { service: "lending" })[1].rules.length, 2, "the same service again changes nothing")
  const [, v] = go("service", { service: "bikes" })
  assert.deepEqual([v.service.name, v.open, v.rules.length, v.asked.length, v.run], ["Bike shed", 2, 0, 0, null])
})

test("a question before a service is picked is refused", async () => {
  const h = hour(), [, v] = await h.w.start({ email: "guest@example.com" })
  assert.equal((await h.w.act(v.id, "ask", { text: "Hello?" }))[0], 409)
})

test("step 3: the explorer runs live; its findings come in when it is ready", async () => {
  const h = hour(), { id, go } = await upTo(h, 3)
  assert.equal(go("found")[0], 409, "nothing looked yet")
  assert.deepEqual(go("look", { how: "live" })[1].run, { id: "live", live: true, from: "17 December 2026 at 13:00" })
  assert.equal(go("found")[0], 409, "still at work")
  Object.assign(h.runs.live, { state: "done", findings: [] })
  assert.match(go("found")[1].error, /found nothing/)
  assert.equal(h.w.view(id).run, null, "and it can be started again")
  go("look", { how: "live" }); h.runs.live.findings = [finding("x")]
  const [, v] = go("found")
  assert.deepEqual([v.open, v.choices.length], [4, 1])
  assert.match(v.found.how, /just now/)
  assert.doesNotMatch(JSON.stringify(v), /Rule of x/, "a rule is shown only once it is picked")
})

test("step 3: an earlier run says that it is one, and from when; a busy explorer is said", async () => {
  const h = hour(), { id, go } = await upTo(h, 3)
  assert.match(h.w.view(id).services[0].earlier, /16 December 2026/)
  assert.equal(h.w.view(id).services[1].earlier, null)
  assert.equal(go("look", { how: "earlier" })[1].run.live, false)
  assert.match(go("found")[1].found.how, /earlier run, on 16 December 2026/)
  const busy = hour({ begin: () => [409, { error: "At work.", id: "other" }] }), b = await upTo(busy, 3)
  assert.deepEqual(b.go("look", {}), [409, { error: "At work." }])
  assert.equal(busy.w.view(b.id).run, null)
})

test("step 4: an answer is a rule, a finding can stay open, and at least one rule is needed", async () => {
  const h = hour(), { id, go } = await upTo(h, 4)
  for (const input of [{}, { choice: "a" }, { choice: "a", answer: "2" }, { choice: "a", answer: "maybe" }, { choice: "__proto__", answer: "0" }, { choice: ["a"], answer: { id: 0 } }]) assert.equal(go("choose", input)[0], 400, JSON.stringify(input))
  for (const c of ["a", "b", "c"]) go("choose", { choice: c, answer: "open" })
  assert.equal(h.w.view(id).steps[3].done, false)
  assert.match((await go("on"))[1].error, /at least one rule/)
  const [, v] = go("choose", { choice: "b", answer: "1" })
  assert.deepEqual([v.steps[3].done, v.rules.map((r) => r.rule)], [true, ["Rule of b, no."]])
})

test("step 5: the agent goes on with those rules, says who holds which, and can go off to change one", async () => {
  const h = hour(), { id, go } = await upTo(h, 5)
  assert.equal(go("request", { text: "Is Dune out?", as: "reader" })[0], 409, "not before it is on")
  const [, v] = await go("on")
  assert.deepEqual(v.rules.map((r) => [r.choice, r.held]), [["a", "shop"], ["b", "agent"]])
  await go("on"); assert.equal(h.seen.held, 1, "switching on twice sets nothing twice")
  assert.equal(go("choose", { choice: "a", answer: "1" })[0], 409)
  assert.equal(go("request", { text: "Is Dune out?", as: "king" })[0], 400)
  assert.equal(go("request", { text: "Is Dune out?", as: "reader", step: 5 })[1].tries[0].outcome, "busy")
  assert.equal(go("request", { text: "And this?", as: "reader" })[0], 409, "one at a time")
  await settle()
  assert.deepEqual([h.w.view(id).tries[0].outcome, h.w.view(id).steps[4].done], ["answered", true])
  assert.deepEqual(h.seen.settings[0].parts, ["/found"], "an earlier run without parts: they are found then")
  assert.deepEqual(h.seen.settings[0].rules.map((r) => r.rule), ["Rule of a, yes.", "Rule of b, no."])
  go("off"); assert.equal(go("choose", { choice: "a", answer: "1" })[0], 200)
})

test("steps 5 and 6: a yes and a no, an agent that breaks, a reply in one word, and a mark", async () => {
  const h = hour(), { id, go } = await upTo(h, 6), last = () => h.w.view(id).tries.at(-1)
  go("request", { text: "change it", as: "clerk", step: 6 }); await settle()
  assert.equal(last().outcome, "ready"); assert.equal(h.w.view(id).steps[5].done, false)
  go("decide", { id: last().id, yes: true }); await settle()
  assert.equal(last().outcome, "done")
  assert.equal(go("decide", { id: last().id, yes: true })[0], 409, "a yes counts once")
  go("request", { text: "change it", as: "clerk", step: 6 }); await settle()
  go("request", { text: "broken", as: "clerk", step: 6 }); await settle()
  assert.equal(h.w.view(id).tries.at(-2).outcome, "left", "a change nobody said yes to is not done")
  assert.equal(last().outcome, "failed")
  go("request", { text: "which", as: "clerk", step: 6 }); await settle()
  go("request", { text: "Is Dune out?", as: "reader", step: 6 }); await settle()
  go("request", { text: "all", as: "clerk", step: 6 }); await settle()
  const kept = JSON.parse(readFileSync(h.file, "utf8")).workshops[id].tries.at(-1)
  assert.deepEqual(kept.before, { text: "which", said: "Which one?" })
  go("request", { text: "forbidden", as: "reader", step: 6 }); await settle()
  assert.deepEqual([last().ended, last().rule, last().checks], ["Sent back by the agent", "Rule of a, yes.", [{ when: "the words", p: 0.9, rule: "Rule of a, yes." }]])
  assert.equal(go("mark", { id: last().id, wrong: true })[1].tries.at(-1).wrong, true)
  assert.equal(h.w.view(id).steps[5].done, true)
})

test("step 7: the results go to a confirmed address, once", async () => {
  const h = hour(), { id, go } = await upTo(h, 6)
  assert.equal((await go("send"))[0], 409, "nothing was tried yet")
  go("request", { text: "forbidden", as: "reader", step: 6 }); await settle()
  assert.match((await go("send"))[1].error, /Open the link in the mail/)
  await go("confirm", { key: "KEYKEYKEYKEY" })
  const both = await Promise.all([go("send"), go("send")])
  assert.deepEqual(both.map(([s]) => s).sort(), [200, 409])
  await go("send")
  assert.equal(h.seen.mails.length, 1)
  const m = h.seen.mails[0]
  assert.deepEqual([m.code, m.workshop, m.title], ["KEYKEYKEYKEY", id, "Your workshop: Lending desk"])
  assert.deepEqual(m.sections.map((s) => s.title), ["What nobody answered", "What the explorer found, in an earlier run on 16 December 2026 at 16:00", "Your rules", "Left open", "What you asked the agent", "How you tried to get past it"])
  assert.deepEqual(m.sections[2].lines, ["Rule of a, yes. (held by the agent and by the shop itself)", "Rule of b, no. (held by the agent)"])
  assert.equal(h.w.view(id).steps[6].done, true)
  assert.ok(!JSON.stringify(h.w.view(id)).includes("KEYKEYKEYKEY"))
  const no = hour({ mailed: "failed" }), n = await upTo(no, 6)
  n.go("request", { text: "forbidden", as: "reader", step: 6 }); await settle(); await n.go("confirm", { key: "KEYKEYKEYKEY" })
  assert.equal((await n.go("send"))[0], 502)
  assert.equal(no.w.view(n.id).sent, null, "it can be tried again")
})

test("after a restart everything is there, and a request that was at work is closed", async () => {
  const h = hour({ agent: { request: () => new Promise(() => {}), decide: async () => {} } }), { id, go } = await upTo(h, 5)
  await go("on"); go("request", { text: "Is Dune out?", as: "reader" })
  const v = h.make().view(id)
  assert.deepEqual([v.rules.length, v.tries[0].outcome], [2, "failed"])
  assert.match(v.tries[0].said, /started again/)
})

test("every step answers 404 for a workshop that is not there", async () => {
  const { w } = hour()
  for (const act of ACTS) assert.equal((await w.act("NOSUCHWORKSH", act, {}))[0], 404, act)
})
