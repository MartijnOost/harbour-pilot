import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { makeGenesis } from "./genesis.mjs"
import { HELLO, makeInterviews } from "./interviews.mjs"
import { guestPage, interviewPage } from "./interview-page.mjs"
import { LINKS, makeTalkLinks } from "./talk-links.mjs"
import { runPage } from "./page-harness.mjs"

// A link for up to ten people outside (Martijn, 2 January 2027: 167 a, 171 y).
const DAY = 864e5, chief = { name: "Chief", admin: true, super: true }, admin = { name: "Ada", admin: true }, member = { name: "Mo", role: "member" }, says = (o) => JSON.stringify(o)
const PLAN = { topic: "Eating together", opening: "Tell me about the last time.", people: "People", others: "Others", number: 6, listen_for: ["The push"], wrong_if: "Nobody minded." }
const TOLD = "My sister came over and eats no gluten, so I cooked two meals."
function world(over = {}) {
  const w = { at: new Date("2027-01-02T10:00:00Z"), dir: mkdtempSync(join(tmpdir(), "harbour-links-")), line: "https://example.com/privacy#talks", log: [], kept: {}, n: 0, jobs: { "job-1": { plan: PLAN }, "job-2": { plan: PLAN } }, ...over }
  w.file = join(w.dir, "links.json")
  w.make = () => makeTalkLinks({ file: w.file, live: () => w.line, jobs: () => w.jobs, forget: (job, id) => { if (w.stuck) return false; delete w.kept[id]; return true }, base: "https://ati.example.com", now: () => w.at, log: (l) => w.log.push(l) })
  w.l = w.make()
  w.i = makeInterviews({
    jobs: () => w.jobs, may: (p) => (p?.guest || p?.admin ? null : { status: 403, message: "No." }), now: () => w.at, tried: (p) => w.l.tried(p), guestKeeps: (id, e) => w.l.keeps(id, e),
    heard: (_, r) => { const e = `e-${++w.n}`; w.kept[e] = r.says; return { status: 200, message: "Kept.", evidence: e } },
    ask: async (q) => (q.system.includes("Write down what they told") ? says({ told: TOLD }) : says({ say: "", ask: "What set that off?" })),
    check: async (q) => Object.fromEntries(Object.keys(q.questions).map((k) => [k, k === "true_to_it" ? 0.95 : 0.05])),
  })
  w.link = (job = "job-1", p = admin) => { const r = w.l.make(job, p); return { ...r, key: r.url?.split("#")[1] } }
  w.later = (ms) => { w.at = new Date(w.at.getTime() + ms) }
  return w
}
const talkTo = async (w, person, more = {}) => {
  const s = await w.i.start({ id: "job-1", mode: "alone", ...more }, person); if (s.status !== 200) return s
  await w.i.step({ talk: s.talk, what: "say", words: "My sister came." }, person); await w.i.step({ talk: s.talk, what: "end" }, person)
  return s
}
const opened = async (over) => { const w = world(over); await talkTo(w, chief); return w }

test("closed until the privacy line is live and the super admin had a conversation up to its summary", async () => {
  const w = world({ line: "" })
  assert.equal(w.l.isOpen(), false); assert.equal(w.l.waits().length, 2); assert.equal(w.link().status, 409)
  await talkTo(w, admin); assert.equal(w.l.waits().length, 2, "another admin's try does not count")
  const s = await w.i.start({ id: "job-1", mode: "alone" }, chief); await w.i.step({ talk: s.talk, what: "say", words: "My sister came." }, chief)
  assert.equal(w.l.waits().length, 2, "not before the summary")
  await w.i.step({ talk: s.talk, what: "end" }, chief); assert.deepEqual(w.l.waits(), ["the line on the privacy page is live"])
  assert.doesNotMatch(w.log.join(), /sister|Chief/); assert.equal(w.log.length, 1)
  w.line = "https://example.com/p"; assert.equal(w.make().isOpen(), true, "after a restart too"); assert.equal(w.link().status, 200)
  // The line goes away again: what was made does not open either.
  const k = w.link().key; w.line = ""; assert.equal(w.l.look(k).status, 409); assert.equal(w.l.guest(k), null)
  // In the repository it is closed or an address, nothing else.
  assert.match(JSON.parse(readFileSync(new URL("../ontology/talk-links.json", import.meta.url), "utf8")).privacy_line, /^(https:\/\/transformaitive\.com\/privacy\S*)?$/)
})

test("only an admin makes one, at most ten people, and only a fingerprint is kept", async () => {
  const w = await opened(), one = w.link()
  assert.match(one.url, /^https:\/\/ati\.example\.com\/ati\/talk#[\w-]{32}$/)
  for (const p of [null, member]) assert.equal(w.l.make("job-1", p).status, 403)
  assert.equal(w.link("constructor").status, 404)
  const disk = readFileSync(w.file, "utf8"); assert.doesNotMatch(disk, new RegExp(one.key)); assert.doesNotMatch(disk, /Ada/); assert.doesNotMatch(says(w.l.view("job-1")), /print/)
  for (let i = 1; i < LINKS.people; i++) assert.equal(w.link("job-2").status, 200)
  assert.equal(w.link().status, 409); assert.equal(w.l.view("job-1").left, 0)
  const id = w.l.view("job-1").links[0].id
  assert.equal(w.l.withdraw(id, member).status, 403); assert.equal(w.l.withdraw(id, admin).status, 200); assert.equal(w.l.look(one.key).status, 404)
  assert.equal(w.link().status, 200, "its place is free again")
  w.later(LINKS.days * DAY); assert.equal(w.l.view("job-1").links[0].state, "over"); assert.equal(w.link().status, 200, "what ran out makes room")
})

test("somebody with a link: a yes first, only their job, the agent alone, and one summary", async () => {
  const w = await opened(), k = w.link().key, g = w.l.guest(k)
  assert.deepEqual([w.l.look(k).state, w.l.look(k).topic], ["new", PLAN.topic]); assert.equal(w.l.look("x".repeat(32)).status, 404); assert.equal(w.l.look({}).status, 404)
  assert.equal((await w.i.start({ id: "job-1", mode: "alone" }, g)).status, 400, "no yes, no start")
  assert.equal((await w.i.start({ id: "job-2", mode: "alone", agreed: true }, g)).status, 403); assert.equal((await w.i.start({ id: "job-1", mode: "beside", agreed: true }, g)).status, 403)
  const s = await talkTo(w, g, { agreed: true }); assert.equal(s.lines[0], HELLO)
  const other = w.l.guest(w.link().key); assert.equal((await w.i.step({ talk: s.talk, what: "end" }, other)).status, 404, "nobody else's conversation")
  const r = await w.i.step({ talk: s.talk, what: "keep", words: TOLD, agreed: true }, g)
  assert.deepEqual(r, { status: 200, message: "Kept." }); assert.equal(Object.values(w.kept).length, 1)
  assert.equal(w.l.guest(k), null, "one link, one summary"); assert.equal(w.l.look(k).state, "kept")
  assert.equal(w.l.withdraw(g.guest, admin).status, 409)
  for (let i = 0; i < LINKS.starts; i++) assert.equal(w.l.begins(other.guest), null)
  assert.equal(w.l.begins(other.guest).status, 429)
})

test("the person takes the summary back with the same link; after 360 days it removes itself", async () => {
  const w = await opened(), keep = async () => { const k = w.link().key, g = w.l.guest(k), s = await talkTo(w, g, { agreed: true }); await w.i.step({ talk: s.talk, what: "keep", words: TOLD, agreed: true }, g); return k }
  const a = await keep(), b = await keep(); assert.equal(Object.keys(w.kept).length, 2)
  w.stuck = true; assert.equal(w.l.takeBack(a).status, 500); w.stuck = false; assert.equal(w.l.look(a).state, "kept", "it can be tried again")
  assert.equal(w.l.takeBack(a).status, 200); assert.equal(Object.keys(w.kept).length, 1); assert.equal(w.l.takeBack(a).status, 404); assert.equal(w.l.look(a).status, 404)
  w.later((LINKS.kept - 1) * DAY); w.l.tidy(); assert.equal(Object.keys(w.kept).length, 1)
  w.line = ""; assert.equal(w.l.look(b).state, "kept", "also when new conversations are closed")
  w.later(DAY); w.l.tidy(); assert.equal(Object.keys(w.kept).length, 0); assert.doesNotMatch(readFileSync(w.file, "utf8"), /evidence/)
})

test("a file that cannot be read or written: closed, and nothing half kept", async () => {
  const w = world(); writeFileSync(w.file, "no"); const l = w.make(); assert.equal(l.isOpen(), false); l.tried(chief); assert.equal(readFileSync(w.file, "utf8"), "no")
  const v = await opened(), k = v.link().key, g = v.l.guest(k), s = await talkTo(v, g, { agreed: true })
  const bad = makeTalkLinks({ file: "/nowhere/links.json", live: () => "x", jobs: () => v.jobs, forget: (_, id) => delete v.kept[id], now: () => v.at }); bad.tried(chief); assert.equal(bad.isOpen(), false)
  v.l = { ...v.l, keeps: () => { v.kept = {}; return false } }
  assert.equal((await v.i.step({ talk: s.talk, what: "keep", words: TOLD, agreed: true }, g)).status, 500); assert.equal(Object.keys(v.kept).length, 0)
})

test("a conversation leaves the memory after an hour, also when nobody comes by", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] })
  const w = world(); await w.i.start({ id: "job-1", mode: "alone" }, admin)
  const src = readFileSync(new URL("./interviews.mjs", import.meta.url), "utf8"); assert.match(src, /setInterval\(sweep/)
  assert.equal(w.i.going(), 1); w.later(61 * 60e3); t.mock.timers.tick(60e3); assert.equal(w.i.going(), 0)
})

test("taken back: gone from the job and from every agent that got it, also a variation", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "harbour-forget-")), "g.json"), told = (e) => ({ at: "2027-01-02T10:00:00Z", by: "an agent that asked", text: TOLD, evidence: e, read: true })
  const job = { state: "open", at: "2027-01-02T10:00:00Z", job: {}, readings: [], evidence: [{ id: "e-1", kind: "told", says: TOLD, readings: null }, { id: "e-2", kind: "told", says: "Another.", readings: null }] }
  writeFileSync(file, says({ jobs: { "job-1": job }, agents: [{ id: "g-1", job: "job-1", state: "works", told: [told("e-1"), told("e-2")], talks: [], versions: [], refused: [] }, { id: "g-2", job: "job-1", state: "stopped", told: [told("e-1")], talks: [], versions: [], refused: [] }] }))
  const g = makeGenesis({ file, jobs: () => [], look: async () => ({}), customers: () => [], now: () => new Date("2027-01-02T11:00:00Z"), visit: async () => ({}), ask: async () => "", check: async () => ({}) })
  assert.equal(g.forget("job-1", "e-1"), true)
  const disk = readFileSync(file, "utf8"); assert.doesNotMatch(disk, /e-1/); assert.equal(JSON.parse(disk).agents[0].told.length, 1); assert.equal(JSON.parse(disk).jobs["job-1"].evidence.length, 1)
  assert.equal(g.forget("job-1", "e-1"), true, "twice does no harm")
  assert.match(readFileSync(new URL("./genesis.mjs", import.meta.url), "utf8"), /text: e\.says, evidence: e\.id/)
})

test("the page behind the link: the yes, every click shows, and nothing of a sign-in", async () => {
  const html = guestPage({ nonce: "n", privacy: "https://example.com/p" })
  assert.doesNotMatch(html, /desk\/me|undefined|NaN|Sign in/); assert.match(html, /I am an AI agent, not a person/); assert.match(html, /AWS and at TypeSafe/); assert.match(html, /href="https:\/\/example\.com\/p"/)
  const good = { look: { state: "new", topic: "Eating together" }, start: { talk: "t", lines: [HELLO, "Tell me."] }, say: { say: "", ask: "And then?", message: "" }, end: { told: TOLD, sure: true, message: "Read it." }, keep: { message: "Kept." }, drop: { message: "Gone." }, back: { message: "Removed." } }
  for (const how of ["ok", "refused", "down"]) for (const [id, said] of [["start", "start"], ["send", "talk"], ["end", "talk"], ["keep", "sum"], ["drop", "sum"], ["back", "back"]]) {
    const sent = []
    const p = runPage(html, { hash: "#KEY", pathname: "/ati/talk", answer: (path, body) => { sent.push([path, body]); const w = path.endsWith("take-back") ? "back" : body.what; return w === "look" || how === "ok" ? { status: 200, body: good[w] } : how === "refused" ? { status: 403, body: { error: "No." } } : "down" } })
    await p.settle(); assert.equal(p.$("topic").textContent, "Eating together"); p.$("words").value = "She came."; p.$("told").value = TOLD; p.$("yes").checked = true
    const b = p.$(id); b.textContent = "Go"
    const before = p.seen(), going = b.click(); await new Promise((r) => setImmediate(r))
    assert.notEqual(p.seen(), before, id); assert.equal(p.$(`said-${said}`).className, "said busy", id); assert.equal(b.disabled, true)
    await p.settle(); await going
    if (how !== "ok") assert.equal(p.$(`said-${said}`).className, "said no", `${id} ${how}`)
    else { assert.equal(sent.at(-1)[1].key, "KEY"); if (id === "start") assert.equal(sent.at(-1)[1].agreed, true); if (id === "keep") assert.equal(p.$("kept").hidden, false) }
    assert.ok(sent.every(([path]) => !path.includes("KEY")))
  }
  const gone = runPage(html, { hash: "#K", answer: () => ({ status: 404, body: { error: "This link does not work any more." } }) }); await gone.settle()
  assert.equal(gone.$("said-start").className, "said no")
})

test("the page of a job: links closed with the reason, or a button that makes one", async () => {
  const shut = interviewPage({ id: "job-1", plan: PLAN }, { nonce: "n", links: { open: false, waits: ["the line is live"], left: 10, links: [] } })
  assert.match(shut, /Closed for now\.<\/strong> It opens when the line is live/); assert.doesNotMatch(shut, /id="make"/)
  const links = [{ id: "l-1", n: 1, made: "2027-01-02T10:00:00Z", state: "new" }, { id: "l-2", n: 2, made: "2027-01-02T10:00:00Z", state: "kept" }]
  const html = interviewPage({ id: "job-1", plan: PLAN }, { nonce: "n", links: { open: true, waits: [], left: 8, links } })
  assert.match(html, /Link 1, made on 2 January: not used yet <button/); assert.match(html, /Link 2, made on 2 January: a summary is kept<\/li>/)
  for (const how of ["ok", "refused", "down"]) {
    const answer = (path) => (path === "/ati/desk/me" ? { status: 200, body: {} } : how === "ok" ? { status: 200, body: { message: "Made.", url: "https://x.test/ati/talk#K" } } : how === "refused" ? { status: 403, body: { error: "No." } } : "down")
    const p = runPage(html, { answer }); await p.settle(); const b = p.$("make"); b.textContent = "Make a link"; p.$("new-link").hidden = true
    const before = p.seen(), going = b.click(); assert.notEqual(p.seen(), before); await p.settle(); await going
    assert.equal(p.$("said-link").className, how === "ok" ? "said ok" : "said no"); assert.equal(p.$("new-link").hidden, how !== "ok")
  }
})
