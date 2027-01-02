/** One stop button for every agent: who may press it, what it holds, and that it holds everywhere. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createServer } from "node:net"
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { makeStop, isStopped, closed, followedBy, mayStop, mayStart, STOPPED } from "./stop.mjs"
import { callModel } from "./model.mjs"
import { openTicket, startPullRequests, moveTicket, makeRelayLog } from "./visitor-agent.mjs"
import { makeTriage } from "./triage.mjs"
import { controlView, controlPage } from "./control.mjs"
import { publicPage } from "./reading.mjs"
import { runPage } from "./page-harness.mjs"

const admin = { name: "Anna", role: "admin", admin: true, services: ["shop", "cockpit"] }
const member = { name: "Bo", role: "member", admin: false, services: ["shop"] }
const expert = { name: "Cas", role: "member", admin: false, services: ["cockpit"] }
const reader = { name: "Dee", role: "reader", admin: false, services: [] }
const now = () => new Date("2026-12-27T19:00:00Z")
const fresh = () => join(mkdtempSync(join(tmpdir(), "stop-")), "stop.json")
/** Runs something with a stop file of its own, and puts the setting back. */
async function withFile(file, fn, more = {}) {
  const before = { STOP_FILE: process.env.STOP_FILE, ...Object.fromEntries(Object.keys(more).map((k) => [k, process.env[k]])) }
  Object.assign(process.env, { STOP_FILE: file, ...more })
  try { return await fn() } finally { for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v }
}

test("a team member may stop, an admin or an expert may start, a reader and a stranger neither", () => {
  assert.deepEqual([admin, member, expert, reader, null].map(mayStop), [true, true, true, false, false])
  assert.deepEqual([admin, member, expert, reader, null].map(mayStart), [true, false, true, false, false])
  const file = fresh(), stop = makeStop({ file, now })
  for (const who of [reader, null]) assert.equal(stop.set(true, who).status, 403)
  assert.equal(stop.set("yes", admin).status, 400)
  assert.equal(stop.on(), false)
  assert.equal(stop.set(true, member, "The answers\nlook wrong").status, 200)
  assert.equal(stop.on(), true)
  assert.equal(stop.set(false, member).status, 403)
  assert.equal(stop.on(), true)
  assert.deepEqual(stop.view(), { stopped: true, by: "Bo", at: "2026-12-27T19:00:00.000Z", why: "The answers look wrong", history: [{ at: "2026-12-27T19:00:00.000Z", by: "Bo", did: "stopped", why: "The answers look wrong" }], follows: false })
  assert.deepEqual(stop.shown(), { stopped: true, since: "2026-12-27T19:00:00.000Z" }, "nobody's name for anyone")
  // After a restart, and for another process, it still holds.
  assert.equal(makeStop({ file }).on(), true)
  assert.equal(isStopped(file), true)
  assert.equal(stop.set(false, expert).status, 200)
  assert.equal(isStopped(file), false)
  assert.deepEqual(stop.view().history.map((h) => h.did), ["started", "stopped"])
})

test("a state that cannot be read counts as stopped, and one that cannot be kept says so", () => {
  const file = fresh()
  for (const text of ["", "{", "{}", '{"stopped":"no"}']) { writeFileSync(file, text); assert.equal(isStopped(file), true, text) }
  assert.equal(isStopped(fresh()), false, "nobody pressed it yet")
  const stop = makeStop({ file: "/nowhere/stop.json", now })
  const r = stop.set(true, admin)
  assert.equal(r.status, 500)
  assert.match(r.message, /could not be kept/)
  assert.equal(stop.on(), true, "this server's agents are stopped all the same")
})

test("what waits goes on when somebody starts the agents, once", async () => {
  const stop = makeStop({ file: fresh(), now })
  let ran = 0
  stop.whenRunning(() => ran++)
  assert.equal(ran, 1)
  stop.set(true, admin)
  stop.whenRunning(() => ran++)
  let went = false
  const going = stop.running().then(() => { went = true })
  await new Promise((r) => setImmediate(r))
  assert.deepEqual([ran, went], [1, false])
  stop.set(false, admin)
  await going
  assert.deepEqual([ran, went], [2, true])
  stop.set(true, admin); stop.set(false, admin)
  assert.equal(ran, 2)
})

test("a guest copy follows the first Harbour, and stays as it was when that does not answer", async () => {
  assert.equal(followedBy("https://ati.guest.harbour.example"), "https://ati.harbour.example/ati/stop")
  for (const own of ["https://ati.harbour.example", "", undefined, "https://ati.guestbook.example"]) assert.equal(followedBy(own), null, String(own))
  let theirs = { stopped: true, since: "x" }, up = true
  const asked = [], logs = []
  const file = fresh(), stop = makeStop({ file, follow: "https://ati.harbour.example/ati/stop", now, log: (l) => logs.push(l), fetchFn: async (url) => { asked.push(url); if (!up) throw new Error("down"); return { ok: true, status: 200, json: async () => theirs } } })
  await stop.look()
  assert.equal(isStopped(file), true)
  up = false
  await stop.look(); await stop.look()
  assert.equal(stop.on(), true)
  assert.equal(logs.filter((l) => /could not be read/.test(l)).length, 1, "said once")
  up = true; theirs = { stopped: "no" }
  await stop.look()
  assert.equal(stop.on(), true, "an answer that says neither changes nothing")
  theirs = { stopped: false }
  await stop.look()
  assert.equal(stop.on(), false)
  assert.equal(stop.set(true, admin).status, 409)
  assert.equal(new Set(asked).size, 1)
})

test("stopped: no model is asked, and the relay gets the server's log and nothing else", async () => {
  const file = fresh()
  makeStop({ file, now }).set(true, admin)
  const real = globalThis.fetch, sent = []
  globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return { ok: true, json: async () => ({ key: "PP-1", started: true, moved: true }) } }
  try {
    await withFile(file, async () => {
      await assert.rejects(callModel({ agent: "visitor", system: "s", user: "u" }, { url: "https://model.example", fetchFn: globalThis.fetch }), (e) => e.stopped === true)
      assert.equal((await openTicket({ summary: "x" })).created, false)
      assert.equal((await startPullRequests()).started, false)
      assert.equal(await moveTicket("PP-1", "Done"), null)
      assert.equal(sent.length, 0)
      const log = makeRelayLog({ every: 1e9 }); log.add("a line"); await log.flush()
      assert.deepEqual(sent.map((s) => s.action), ["log"])
    }, { TICKET_URL: "https://relay.example" })
  } finally { globalThis.fetch = real }
})

test("a person's choice stays open while the agents are stopped", async () => {
  let off = true, did = 0
  const triage = makeTriage({ mail: async () => ({ sent: true }), model: async () => "{}", now, stopped: () => off })
  await triage.openPrepared({ id: "1", ref: "H-ABCDEF", asked_by: "a", service: "Catalogue and stock", request: "r", doubt: "d", change: { lines: ["x"] }, texts: { "do-it": "Yes", "will-not": "No" } })
  const key = triage.byId("1").key, act = { "do-it": async () => { did++; return { message: "Done." } } }
  const r = await triage.choose(key, "do-it", "Yes", act)
  assert.equal(r.status, 503)
  assert.match(r.message, /stays open/)
  assert.deepEqual([did, triage.waiting()], [0, 1])
  off = false
  assert.equal((await triage.choose(key, "do-it", "Yes", act)).status, 200)
  assert.equal(did, 1)
})

test("every address of the server that takes something in is closed, except the ones named here", () => {
  const source = readFileSync(new URL("./server.mjs", import.meta.url), "utf8")
  const literal = [...new Set([...source.matchAll(/"(\/ati\/[a-z/-]+)"/g)].map((m) => m[1]))].filter((p) => !p.endsWith("/"))
  assert.ok(literal.length > 40, `${literal.length} addresses found`)
  const open = literal.filter((p) => !closed("POST", p)).sort()
  // The addresses that only take a GET stand here too when their pattern lets them through; they change nothing.
  assert.deepEqual(open, [
    "/ati/agent/access", "/ati/agent/draft", "/ati/agent/inbox", "/ati/cockpit/replay", "/ati/cockpit/set", "/ati/cockpit/undo", "/ati/dashboard", "/ati/desk/choose", "/ati/desk/me",
    "/ati/desk/rules/confirm", "/ati/desk/rules/propose", "/ati/desk/rules/withdraw", "/ati/genesis/back", "/ati/genesis/close", "/ati/genesis/drop", "/ati/genesis/open", "/ati/genesis/plan", "/ati/genesis/reading", "/ati/genesis/start", "/ati/genesis/stop", "/ati/genesis/tell", "/ati/genesis/told", "/ati/mcp", "/ati/people/mail", "/ati/people/name", "/ati/people/role", "/ati/people/unname",
    "/ati/signin", "/ati/signin/as", "/ati/signin/ask", "/ati/signin/microsoft", "/ati/signin/microsoft/start", "/ati/signin/out", "/ati/signin/use", "/ati/spec-fetch", "/ati/stop", "/ati/suggestions/answer", "/ati/suggestions/back", "/ati/talk/take-back", "/ati/teams/messages",
    "/ati/tests/answer", "/ati/tests/back",
  ])
  for (const p of ["/ati/request", "/ati/execute", "/ati/agent/talk", "/ati/agent/inbox/decide", "/ati/desk/ask", "/ati/desk/review", "/ati/workshop", "/ati/workshop/x/try", "/ati/explore/start", "/ati/suggestion/check", "/ati/something-new"]) assert.equal(closed("POST", p), true, p)
  for (const p of ["/ati/request", "/ati/control", "/ati/public", "/ati/health"]) assert.equal(closed("GET", p), false, p)
  assert.equal(closed("GET", "/ati/desk/consequences/q1"), true, "it asks the rules agent")
})

test("no round of an agent and no sign-in to the shop goes around the button", () => {
  const source = readFileSync(new URL("./server.mjs", import.meta.url), "utf8")
  const timers = source.split("\n").filter((l) => /^\s*set(Timeout|Interval)\((?!r,)/.test(l))
  assert.ok(timers.length >= 14, `${timers.length} timers found`)
  for (const l of timers) assert.match(l, /round\(|whenRunning\(|stop\.look\(\)|=> \{$/, l)
  const signIns = source.split("async function session(")[1].slice(0, 120)
  assert.match(signIns, /goOn\(stop\.on\)/)
  assert.equal(source.split("/auth/user/emailpass").length, 2, "the teams sign in to the shop in one place")
})

const view = (stop) => controlView({ services: { shop: "Shop" }, settings: { sure: 0.7, doubt: 0.3, does: 2 }, stop })
test("the button: it shows to who may press it, and every click shows", async () => {
  const states = { working: [makeStop({ file: fresh(), now }).view(), "Stop all agents", "Stopping…", { stop: true, why: "odd answers" }], stopped: [{ stopped: true, by: "Bo <b>", at: "2026-12-27T19:00:00.000Z", why: "x", history: [] }, "Start all agents", "Starting…", { stop: false, why: "" }] }
  for (const [state, [s, words, doing, sends]] of Object.entries(states)) {
    const html = controlPage(view(s), { nonce: "n" })
    assert.match(html, new RegExp(`>${words}<`))
    assert.ok(!html.includes("Bo <b>"))
    for (const how of ["ok", "refused", "down"]) {
      const page = runPage(html, { stored: "cookie", answer: (p) => (p === "/ati/desk/me" ? { status: 200, body: { person: { name: "Anna", may_stop: true, may_start: true } } } : how === "down" ? "down" : how === "ok" ? { status: 200, body: { message: "All agents are stopped." } } : { status: 403, body: { error: "Sign in first." } }) })
      page.$("stopcard").setAttribute("data-stopped", state === "stopped" ? "yes" : "no")
      page.$("stop").textContent = words
      page.$("stopwhy").value = "odd answers"
      page.$("stopgo").hidden = true
      await page.settle()
      assert.equal(page.$("stopgo").hidden, false)
      const r = await page.press(page.$("stop"))
      assert.notEqual(r.during, r.before); assert.notEqual(r.after, r.during)
      assert.ok(r.during.includes(doing) && r.during.includes("said busy"), `${state} ${how}`)
      assert.deepEqual(page.calls.at(-1), ["/ati/stop", sends])
      assert.equal(page.$("stopsaid").className, how === "ok" ? "said ok" : "said no")
      if (how === "down") assert.match(page.$("stopsaid").textContent, /did not answer/)
    }
    const looks = runPage(html, { stored: "cookie", answer: () => ({ status: 200, body: { person: { name: "Dee", may_stop: false, may_start: false } } }) })
    looks.$("stopcard").setAttribute("data-stopped", state === "stopped" ? "yes" : "no")
    await looks.settle()
    assert.equal(looks.$("stopgo").hidden, true)
  }
  assert.match(publicPage({ services: [], requests: [], stop: { stopped: true } }), /All agents are stopped/)
  assert.ok(!publicPage({ services: [], requests: [], stop: { stopped: false } }).includes("stopped at the moment"))
})

const free = () => new Promise((resolve) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)) }) })
test("a stopped server answers everybody plainly, keeps its pages, and takes no press from a stranger", async () => {
  const port = await free(), file = fresh()
  makeStop({ file, now }).set(true, admin)
  const env = { PATH: process.env.PATH, ATI_PORT: String(port), JEV_KEY: "a-test-secret", VISITOR_AGENT: "on", HARBOUR_API: "http://127.0.0.1:1", STOP_FILE: file }
  const server = spawn(process.execPath, [new URL("./server.mjs", import.meta.url).pathname], { env, stdio: "ignore" })
  const at = `http://127.0.0.1:${port}`
  const post = (path, body, headers = {}) => fetch(at + path, { method: "POST", headers, body: JSON.stringify(body) })
  try {
    for (let i = 0; ; i++) { try { await fetch(`${at}/ati/roles`); break } catch (e) { if (i > 100) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    assert.deepEqual(await (await fetch(`${at}/ati/stop`)).json(), { stopped: true, since: "2026-12-27T19:00:00.000Z" })
    for (const [path, body] of [["/ati/request", { role: "fresh-marketing", text: "10% off" }], ["/ati/execute", { id: "x" }], ["/ati/agent/talk", { role: "fresh-marketing" }], ["/ati/spec-check", {}], ["/ati/ontology/talk", {}]]) {
      const r = await post(path, body, { "x-internal-key": "a-test-secret" })
      assert.equal(r.status, 503, path)
      assert.equal((await r.json()).error, STOPPED, path)
    }
    const mcp = async (name, args) => (await (await post("/ati/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })).json()).result
    for (const [name, args] of [["ask", { requester: "fresh-marketing", request: "10% off" }], ["confirm", { id: "x" }]]) { const r = await mcp(name, args); assert.equal(r.isError, true); assert.equal(r.structuredContent.error, STOPPED) }
    assert.equal((await mcp("list_requesters", {})).isError, false)
    const drafts = await (await fetch(`${at}/ati/proposals`)).json()
    assert.deepEqual([drafts.proposals, drafts.steps, drafts.stopped], [[], [], true])
    for (const path of ["/ati/public", "/ati/signin", "/ati/rules"]) assert.equal((await fetch(at + path)).status, 200, path)
    for (const headers of [{}, { "x-internal-key": "a-test-secret" }, { cookie: "__Host-harbour=" + "x".repeat(32) }]) assert.equal((await post("/ati/stop", { stop: false }, headers)).status, 403)
    assert.equal(isStopped(file), true)
  } finally { server.kill() }
})

test("the QA agent does nothing and writes no report while the agents are stopped", async () => {
  const file = fresh()
  makeStop({ file, now }).set(true, admin)
  const report = new URL("./health.json", import.meta.url), had = existsSync(report)
  const out = await new Promise((resolve) => { let said = ""; const p = spawn(process.execPath, [new URL("./tester.mjs", import.meta.url).pathname], { env: { PATH: process.env.PATH, STOP_FILE: file, HARBOUR_API: "http://127.0.0.1:1" } }); p.stdout.on("data", (d) => { said += d }); p.on("close", (code) => resolve({ code, said })) })
  assert.equal(out.code, 0)
  assert.match(out.said, /does nothing/)
  assert.equal(existsSync(report), had)
})
