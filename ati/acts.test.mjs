/** The log of acts: every act names an agent, for whom, whose access and who said yes, and reaches AWS once it can. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createServer } from "node:http"
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { makeActs, lineOf, shownAct, answered, AGENTS } from "./acts.mjs"
import { controlView, controlPage } from "./control.mjs"
import { makeTriage, trailPage } from "./triage.mjs"

const now = () => new Date("2026-12-27T20:00:00Z")
const fresh = () => join(mkdtempSync(join(tmpdir(), "acts-")), "acts.jsonl")
const full = { agent: "developer", did: "changed the shop's data: 2 of 2 step(s)", for: "Purchasing team", access: "Catalogue and stock team", ref: "H-ABC123", confirmed: { who: "Bo <b>", how: "in Teams" } }

test("an act holds who did it, for whom, with whose access and who said yes; an unknown name is refused", () => {
  const file = fresh(), acts = makeActs({ file, now })
  assert.deepEqual(acts.add(full), { at: "2026-12-27T20:00:00.000Z", ...full })
  assert.deepEqual(acts.last(5)[0], { at: "2026-12-27T20:00:00.000Z", ...full })
  assert.throws(() => acts.add({ agent: "somebody", did: "x" }), /no agent is called/)
  assert.throws(() => acts.add({ agent: "constructor", did: "x" }), /no agent is called/)
  assert.equal(lineOf(acts.last(1)[0], "ip-1"), "ACT 2026-12-27T20:00:00Z ip-1 | Developer agent | changed the shop's data: 2 of 2 step(s) | for Purchasing team | access Catalogue and stock team | yes: Bo <b>, in Teams | H-ABC123")
  const long = "x".repeat(500)
  const line = lineOf({ at: "2026-12-27T20:00:00.000Z", agent: "service", did: long, for: long, access: long, ref: "H-ABC123", ok: false, confirmed: { who: long, how: long } }, long)
  assert.ok(line.length < 300 && line.endsWith("H-ABC123") && line.includes("(failed)"), line)
  assert.ok(!lineOf(acts.add({ agent: "qa", did: "one\ntwo\u0000" })).includes("\n"))
  // What cannot be kept is said, and the work that was done does not fail for it.
  const said = []
  makeActs({ file: "/nowhere/acts.jsonl", log: (l) => said.push(l) }).add(full)
  assert.match(said[0], /could not be kept/)
})

test("every line goes to AWS in order, also after a cut, a restart, and from another process", async () => {
  const file = fresh(), got = [], said = []
  let up = false
  const make = () => makeActs({ file, now, log: (l) => said.push(l), send: async (lines) => { if (!up) return false; assert.ok(lines.length <= 50); got.push(...lines); return true } })
  const acts = make()
  for (let i = 0; i < 120; i++) acts.add({ agent: "service", did: `looked ${i} é` })
  assert.equal(await acts.flush(), 0); await acts.flush()
  assert.equal(said.length, 1, "said once")
  assert.ok(acts.behind() > 0)
  assert.equal(acts.copied(), false)
  up = true
  makeActs({ file, now }).add({ agent: "qa", did: "from the QA agent" }) // it has no way to AWS of its own
  const again = make() // a restart
  assert.equal(await again.flush(), 121)
  assert.equal(await again.flush(), 0)
  assert.equal(again.behind(), 0)
  assert.equal(again.copied(), true)
  assert.deepEqual(got.map((l) => l.split(" | ")[2]), [...Array.from({ length: 120 }, (_, i) => `looked ${i} é`), "from the QA agent"])
  // Half a line waits for its other half; a line nobody can read is passed on as such.
  appendFileSync(file, '{"agent":"qa","did":"ha'); assert.equal(await again.flush(), 0)
  appendFileSync(file, 'lf","at":"2026-12-27T20:00:01Z"}\nbroken\n'); assert.equal(await again.flush(), 2)
  assert.match(got.at(-2), /half/); assert.match(got.at(-1), /cannot be read: broken/)
  // Emptied by a clean start: it begins at the beginning.
  writeFileSync(file, ""); again.add({ agent: "code", did: "new" }); assert.equal(await again.flush(), 1)
})

test("how a yes came in: Teams gives a name, a mail does not prove one", async () => {
  assert.deepEqual(answered({ via: "teams", by: "Bo" }), { who: "Bo", how: "in Teams" })
  assert.deepEqual(answered({ how: "a reply from the team's mailbox" }), { how: "a reply from the team's mailbox" })
  assert.match(answered(null).how, /link in the mail/)
  const triage = makeTriage({ mail: async () => ({ sent: true }), now })
  await triage.openPrepared({ id: "1", ref: "H-ABCDEF", asked_by: "a", service: "Catalogue and stock", request: "r", doubt: "d", change: { lines: ["x"] }, texts: { "do-it": "Yes", "will-not": "No" } })
  const who = { by: "Bo", via: "teams" }
  let heard
  await triage.choose(triage.byId("1").key, "do-it", "Yes", { "do-it": async (item, text, w) => { heard = w; return { message: "Done." } } }, who)
  assert.equal(heard, who, "the one who carries it out hears who said yes")
})

test("the control room shows the acts, with names only where people sign in; the trail names the agent", () => {
  const page = (names) => controlPage(controlView({ services: {}, settings: { sure: 0.7, doubt: 0.3, does: 2 }, acts: [shownAct({ at: now().toISOString(), ...full }, { names })] }), { nonce: "n" })
  assert.match(page(true), /<b>Developer agent<\/b> changed the shop&#39;s data.*for Purchasing team.*access of Catalogue and stock team.*yes from Bo &lt;b&gt;, in Teams.*href="\/ati\/ref\/H-ABC123"/)
  assert.ok(!page(false).includes("Bo &lt;") && page(false).includes("yes from in Teams") === true)
  const copy = (copied) => controlPage(controlView({ services: {}, settings: { sure: 0.7, doubt: 0.3, does: 2 }, copied }), { nonce: "n" })
  assert.match(copy(true), /A copy is kept on AWS/); assert.match(copy(false), /on this server only/)
  const trail = trailPage({ ref: "H-ABC123", asked_at: now().toISOString(), request: "r", steps: [{ at: now().toISOString(), what: "confirmed and executed", agent: AGENTS.service, access: "Harbour Fresh marketing team", confirmed: "a visitor, not signed in" }] })
  assert.match(trail, /Confirmed by a visitor, not signed in, and the system carried it out/)
  assert.match(trail, /Done by: Promotions &amp; Pricing agent, with the access of Harbour Fresh marketing team\./)
})

test("no ticket and no call to the shop goes around the log of acts", () => {
  const read = (f) => readFileSync(new URL(f, import.meta.url), "utf8")
  const server = read("./server.mjs")
  assert.equal([...server.matchAll(/openTicket\(/g)].length, 1, "one place writes tickets: ticketBy")
  assert.ok(!/(ticket|open): (waits\()?openTicket\b/.test(server))
  assert.ok(!/waits\((startPullRequests|moveTicket|blockTicket)\)/.test(server))
  // Every name used is on the list, and nobody on the list is never used.
  const used = new Set()
  for (const f of readdirSync(new URL(".", import.meta.url)).filter((f) => f.endsWith(".mjs") && !f.endsWith(".test.mjs")))
    for (const m of read(`./${f}`).matchAll(/(?:acts\.add\(\{ agent: |ticketBy\(|const about = \{ agent: )"([\w-]+)"/g)) used.add(m[1])
  assert.deepEqual([...used].sort(), Object.keys(AGENTS).filter((a) => a !== "none").sort())
  // Each run of a plan is followed by its act.
  const runs = server.split(/await run\((?:entry\.)?decision\.plan/).slice(1)
  assert.equal(runs.length, 2)
  for (const r of runs) assert.match(r.slice(0, 1500), /acts\.add\(\{ (agent: "service"|\.\.\.about)/)
})

test("on a running server a confirmed change names the agent, the asker, the access and the yes, here and on AWS", async () => {
  let cut = false
  const relayed = [], listen = (s) => new Promise((r) => s.listen(0, "127.0.0.1", () => r(s.address().port)))
  const body = async (req) => { let raw = ""; for await (const c of req) raw += c; return raw ? JSON.parse(raw) : null }
  const shop = createServer(async (req, res) => {
    await body(req); if (cut) return req.socket.destroy()
    res.setHeader("content-type", "application/json")
    if (req.url.startsWith("/auth/")) return res.end(JSON.stringify({ token: "t" }))
    if (req.url.startsWith("/admin/users/me")) return res.end(JSON.stringify({ user: { id: "u", metadata: { team: "brand", brand: "fresh" } } }))
    res.end(JSON.stringify({ campaign: { id: "c1" }, promotion: { id: "p1", code: "X" }, promotions: [], campaigns: [] }))
  })
  const relay = createServer(async (req, res) => { const b = await body(req); if (b.action === "log") relayed.push(...b.lines); res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ kept: b.lines?.length ?? 0 })) })
  const shopPort = await listen(shop), relayPort = await listen(relay), spare = createServer(), port = await listen(spare)
  await new Promise((r) => spare.close(r))
  const file = fresh()
  const env = { PATH: process.env.PATH, ATI_PORT: String(port), JEV_KEY: "a-test-secret", HARBOUR_API: `http://127.0.0.1:${shopPort}`, TICKET_URL: `http://127.0.0.1:${relayPort}`, ACTS_FILE: file, ACTS_EVERY: "200", RULES_JUDGE_FIXTURE: "0", STOP_FILE: `${file}.stop` }
  const server = spawn(process.execPath, [new URL("./server.mjs", import.meta.url).pathname], { env, stdio: "ignore" })
  const at = `http://127.0.0.1:${port}`
  const post = async (path, b, headers = {}) => (await fetch(at + path, { method: "POST", headers, body: JSON.stringify(b) })).json()
  const typed = { intent: "create_discount", percentage: 10, audience: "everyone", period: { starts_at: "2030-01-05T00:00:00+01:00", ends_at: "2030-01-07T00:00:00+01:00" } }
  try {
    for (let i = 0; ; i++) { try { await fetch(`${at}/ati/roles`); break } catch (e) { if (i > 100) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const asked = await post("/ati/request", { role: "fresh-marketing", agent: typed })
    assert.equal(asked.needs_confirmation, true, JSON.stringify(asked))
    await post("/ati/execute", { id: asked.id })
    const act = readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l)).find((a) => a.ref === asked.ref)
    assert.equal(act.agent, "service"); assert.match(act.did, /POST \/admin\/(campaigns|promotions)/)
    assert.equal(act.for, "Harbour Fresh marketing team (on the page)"); assert.equal(act.access, "Harbour Fresh marketing team")
    assert.deepEqual(act.confirmed, { how: "a visitor, not signed in" })
    for (let i = 0; i < 50 && !relayed.some((l) => l.includes(asked.ref)); i++) await new Promise((r) => setTimeout(r, 100))
    assert.match(relayed.find((l) => l.includes(asked.ref)), /^ACT .*Promotions & Pricing agent .*yes: a visitor, not signed in/)
    // Cut off halfway: what may have been done is an act all the same.
    const second = await post("/ati/request", { role: "fresh-marketing", agent: typed })
    cut = true
    await post("/ati/execute", { id: second.id })
    const failed = readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l)).find((a) => a.ref === second.ref)
    assert.equal(failed.ok, false); assert.match(failed.did, /POST \/admin\/promotions/)
  } finally { server.kill(); shop.close(); relay.close() }
})
