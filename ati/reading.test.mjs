/** Who may read what: the gate on the side where Harbour is run, an asker's own trail, and the page for anyone. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createServer } from "node:net"
import { mayRead, makeTrailKeys, needsSignIn, wayIn, plain, publicRequests, publicRules, publicLog, publicPage } from "./reading.mjs"
import { signInPage } from "./sign-in.mjs"
import { runPage } from "./page-harness.mjs"

const ROLES = ["fresh-marketing", "purchasing"]
const entry = (over = {}) => ({ at: "2026-12-20T09:00:00Z", id: "1", ref: "H-ABCDEF", source: "visitor", verdict: "accept", requester: { id: "fresh-marketing", label: "Harbour Fresh marketing team" }, request: { text: "Give our members 10% off" }, gate: { would: null }, ...over })

test("reading takes a role: signed in without one is not enough", () => {
  assert.equal(mayRead(null), false)
  assert.equal(mayRead({ name: "Bo", role: null }), false)
  for (const role of ["reader", "member", "admin", "super"]) assert.equal(mayRead({ role }), true)
})

test("an asker's key opens that one trail and no other", () => {
  const a = makeTrailKeys({ secret: "one", base: "https://ati.example" }), b = makeTrailKeys({ secret: "two" })
  const url = new URL(a.link("H-ABCDEF")), k = url.searchParams.get("k")
  assert.equal(url.pathname, "/ati/ref/H-ABCDEF")
  assert.ok(k.length >= 40, "long enough that nobody guesses it")
  assert.equal(a.opens("H-ABCDEF", k), true)
  for (const [ref, given] of [["H-ABCDE0", k], ["H-ABCDEF", null], ["H-ABCDEF", ""], ["H-ABCDEF", k.slice(1)], ["H-ABCDEF", `${k}x`], ["x", k]]) assert.equal(a.opens(ref, given), false, `${ref} ${given}`)
  assert.equal(b.opens("H-ABCDEF", k), false, "another server's key")
  assert.throws(() => makeTrailKeys({ secret: "" }), /secret/)
})

test("which addresses take a sign-in, and where a browser is sent", () => {
  for (const p of ["/ati/control", "/ati/tests", "/ati/suggestions", "/ati/customers", "/ati/genesis", "/ati/genesis/g-1", "/ati/genesis/talk/job-1", "/ati/desk", "/ati/desk/decision/q1", "/ati/desk/consequences/q1", "/ati/desk/rules/catalogue", "/ati/cockpit", "/ati/ref/H-ABCDEF", "/ati/explore", "/ati/explore/runs", "/ati/explore/run/x", "/ati/wholesaler", "/ati/wholesaler/talk"]) assert.equal(needsSignIn(p), true, p)
  for (const p of ["/ati/public", "/ati/signin", "/ati/ui.js", "/ati/health", "/ati/tests/answer", "/ati/tests/back", "/ati/rules", "/ati/ontology", "/ati/proposals", "/ati/banners", "/ati/log", "/ati/agent", "/ati/clients", "/ati/triage/abc", "/ati/workshop", "/ati/explore/key", "/ati/wholesaler/certificate", "/ati/wholesaler/ready"]) assert.equal(needsSignIn(p), false, p)
  const control = "https://control.example"
  assert.equal(wayIn({ url: "/ati/ref/H-ABCDEF", host: "ati.example", control }), "https://control.example/ati/ref/H-ABCDEF")
  assert.equal(wayIn({ url: "/ati/desk?service=catalogue", host: "control.example", control }), "/ati/signin?to=%2Fati%2Fdesk%3Fservice%3Dcatalogue")
  assert.equal(wayIn({ url: "/ati/desk", host: "control.example", control }), "/ati/public", "the site links here: a visitor gets the page for anyone")
})

test("the page for anyone says nothing of who asked, who decided, references or tickets", () => {
  const requests = publicRequests([
    entry(), entry({ id: "2", verdict: "refused", request: { text: "refused one" } }), entry({ id: "3", requester: { id: "fresh-marketing", typed_role: true, label: "Jan the baker" }, request: { text: "typed role" } }),
    entry({ id: "4", requester: { id: "own", label: "x" }, request: { text: "unknown role" } }), entry({ id: "5", gate: { would: "people" }, request: { text: "held by the gate" } }),
    entry({ id: "6", source: "tester", request: { text: "the QA agent" } }), entry({ id: "9", source: "agent", request: { text: "a simulated client" } }), entry({ id: "7", request: { agent: { intent: "x" } } }), { id: "1", state: "confirmed and executed" },
    entry({ id: "8", verdict: "people", at: "2026-12-21T09:00:00Z", request: { text: "Mail jan@example.org or +32 470 12 34 56 <b>now</b>" } }),
  ], { roles: ROLES })
  assert.deepEqual(requests, [
    { day: "2026-12-21", asked: "Mail [left out] or [left out] <b>now</b>", went: "Went to a person" },
    { day: "2026-12-20", asked: "Give our members 10% off", went: "Went ahead" },
  ])
  const services = publicRules({
    services: { pp: "Promotions", catalogue: "Catalogue", orders: "Orders" }, home: "pp",
    desk: [{ id: "max", name: "Maximum", rule: "At most the maximum discount.", setting: "Maximum discount: 30%", checked: 3 }],
    register: [{ service: "catalogue", state: "in force", statement: "Only these details.", confirmed_by: "Anna Example", ticket: "CAT-13" }, { service: "catalogue", state: "proposed", statement: "Not yet." }],
  })
  assert.deepEqual(services[1], { label: "Catalogue", rules: [{ rule: "Only these details.", setting: null }] })
  const page = publicPage({ services, requests })
  for (const no of ["Anna", "CAT-13", "H-ABCDEF", "/ati/ref/", "Harbour Fresh marketing", "Not yet.", "<b>now", "jan@", "470"]) assert.ok(!page.includes(no), no)
  assert.match(page, /2 rules in force/)
  assert.match(page, /made-up food retailer/)
  assert.match(page, /No rule yet/)
})

test("what points at a person is left out of a request, and dates, prices and shares stay", () => {
  assert.equal(plain("see https://x.example/a?b=1 and www.y.example"), "see [left out] and [left out]")
  for (const t of ["15% off from 2026-12-26 to 2026-12-28", "10% off from 26-12-2026", "between 1.50 and 2.99", "from 26 Dec 2026 through 28 Dec 2026", "from 2026-12-26 09:00 to 2026-12-28 18:00", "from 2026-12-26T09:00:00Z", "2026-12-26 2026-12-28", "26-12-2026 09:00 until 28-12-2026 18:00"]) assert.equal(plain(t), t)
})

test("numbers of a person are left out also next to a date", () => {
  assert.equal(plain("call 0470 12 34 56 before 2026-12-28 18:00"), "call [left out] before 2026-12-28 18:00")
  assert.equal(plain("2026-12-28 +32 (0)470/12.34.56 card 4111 1111 1111 1111"), "2026-12-28 [left out] card [left out]")
})

test("a request that calls itself a test is not shown as a request", () => {
  const texts = ["15% off, brand-wide. Synthetic test request.", "This is a test", "Give 10% off", "Give 10% off the latest cheese"]
  assert.deepEqual(publicRequests(texts.map((text, i) => entry({ id: String(i), request: { text } })), { roles: ROLES }).map((r) => r.asked), ["Give 10% off the latest cheese", "Give 10% off"])
})

test("the log for anyone keeps what the site counts with and nothing that was asked", () => {
  const [a, b, c] = publicLog([entry(), { at: "x", id: "1", ref: "H-ABCDEF", requester: { id: "fresh-marketing" }, state: "executed", statuses: [200] }, entry({ requester: { id: "Jan the baker" } })], ROLES)
  assert.deepEqual(a, { at: "2026-12-20T09:00:00Z", requester: { id: "fresh-marketing" }, verdict: "accept" })
  assert.deepEqual(b, { at: "x", requester: { id: "fresh-marketing" }, state: "executed", statuses: [200] })
  assert.equal(c.requester.id, "other")
})

const me = (person) => (path) => (path === "/ati/desk/me" ? (person ? { status: 200, body: { person } } : { status: 404, body: {} }) : { status: 200, body: {} })
const page = (over) => runPage(signInPage({ nonce: "n", microsoft: true }), { pathname: "/ati/signin", ...over })

test("coming back from Microsoft goes on to the page that was asked for, and says so", async () => {
  const p = page({ search: "?to=/ati/ref/H-ABCDEF", hash: "#in", answer: me({ name: "Anna", role: "reader" }) })
  const before = p.seen()
  await p.settle()
  assert.equal(p.world.location.href, "/ati/ref/H-ABCDEF")
  assert.notEqual(p.seen(), before)
  assert.match(p.$("said").textContent, /Opening the page/)
})

test("without a role nobody is sent on: the page says to ask an admin", async () => {
  const p = page({ search: "?to=/ati/desk", hash: "#in", answer: me({ name: "Bo", role: null }) })
  await p.settle()
  assert.equal(p.world.location.href, undefined)
  assert.match(p.$("state").textContent, /no role yet/)
})

test("someone already signed in who opens the sign-in page stays there, to sign out", async () => {
  const p = page({ search: "?to=/ati/cockpit", stored: "cookie", answer: me({ name: "Anna", role: "admin" }) })
  await p.settle()
  assert.equal(p.world.location.href, undefined)
  assert.equal(p.$("in").hidden, false)
})

const free = () => new Promise((r) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => r(port)) }) })

test("the server itself: closed without a sign-in, open for anyone where it should be", async () => {
  const port = await free()
  const env = { PATH: process.env.PATH, ATI_PORT: String(port), JEV_KEY: "a-test-secret", ATI_PUBLIC_URL: "https://ati.harbour.transformaitive.nl", HARBOUR_API: "http://127.0.0.1:1" }
  const server = spawn(process.execPath, [new URL("./server.mjs", import.meta.url).pathname], { env, stdio: "ignore" })
  const get = (path, headers = {}) => fetch(`http://127.0.0.1:${port}${path}`, { headers, redirect: "manual" })
  try {
    for (let i = 0; ; i++) { try { await get("/ati/roles"); break } catch (e) { if (i > 100) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    for (const path of ["/ati/control", "/ati/tests", "/ati/suggestions", "/ati/customers", "/ati/genesis", "/ati/genesis/g-1", "/ati/genesis/talk/job-1", "/ati/desk", "/ati/desk?service=catalogue", "/ati/desk/decision/x", "/ati/desk/consequences/x", "/ati/desk/rules/catalogue", "/ati/cockpit", "/ati/explore", "/ati/explore/runs", "/ati/explore/run/x", "/ati/ref/H-ABCDEF", "/ati/ref/H-ABCDEF?k=wrong"]) {
      const data = await get(path)
      assert.equal(data.status, 401, path)
      assert.deepEqual(Object.keys(await data.json()).sort(), ["error", "for_anyone", "sign_in"], path)
      const html = await get(path, { accept: "text/html" })
      assert.equal(html.status, 302, path)
      assert.match(html.headers.get("location"), /^\/ati\/(signin\?to=|public$)/, path)
      assert.equal((await get(path, { cookie: "__Host-harbour=" + "x".repeat(32) })).status, 401, `${path} with a made-up cookie`)
    }
    const ask = await fetch(`http://127.0.0.1:${port}/ati/desk/ask`, { method: "POST", body: JSON.stringify({ id: "x", question: "why?" }) })
    assert.equal(ask.status, 401)
    const post = (path, body) => fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", body: JSON.stringify(body) })
    // The team key is gone: its addresses do not exist, and a key sent along makes nobody a member of the team.
    for (const path of ["/ati/desk/owner", "/ati/desk/people", "/ati/desk/people/remove", "/ati/agent/asked"]) assert.equal((await post(path, { key: "x".repeat(32), name: "Bo" })).status, 404, path)
    assert.equal((await post("/ati/desk/me", { key: "x".repeat(32) })).status, 404)
    for (const path of ["/ati/people/name", "/ati/people/unname"]) assert.equal((await post(path, { name: "Bo", services: ["shop"] })).status, 403, path)
    // An answer on a failing test takes a named person of the owning team: without a sign-in nothing is recorded.
    for (const path of ["/ati/tests/answer", "/ati/tests/back", "/ati/suggestions/answer", "/ati/suggestions/back", "/ati/genesis/tell", "/ati/genesis/reading", "/ati/genesis/drop", "/ati/genesis/plan", "/ati/genesis/say", "/ati/genesis/interview", "/ati/genesis/stop", "/ati/map/ask", "/ati/map/look"]) {
      for (const cookie of [undefined, "__Host-harbour=" + "x".repeat(32)]) {
        const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify({ id: "contract-list-promotions", said: "right" }) })
        assert.equal(r.status, 403, path)
        assert.match((await r.json()).error, /Sign in first/, path)
      }
    }
    const own = new URL(makeTrailKeys({ secret: "a-test-secret" }).link("H-ABCDEF"), "http://x")
    assert.equal((await get(own.pathname + own.search)).status, 404, "the asker's link gets past the gate; this reference does not exist")
    for (const path of ["/ati/public", "/ati/rules", "/ati/ontology", "/ati/proposals", "/ati/log", "/ati/roles", "/ati/signin", "/ati/talk"]) assert.equal((await get(path)).status, 200, path)
    // A link for somebody outside (talk-links.mjs): without one that exists nothing starts, and making one takes an admin.
    for (const what of ["look", "start", "say", "end", "keep"]) assert.equal((await post("/ati/talk", { key: "x".repeat(32), what, agreed: true, words: "Hi there" })).status, 404, what)
    assert.equal((await post("/ati/talk/take-back", { key: "x".repeat(32) })).status, 404)
    for (const what of ["make", "withdraw"]) assert.equal((await post("/ati/genesis/link", { what, id: "job-1" })).status, 403, what)
    assert.match(await (await get("/ati/public", { accept: "text/html" })).text(), /Rules and recent requests/)
  } finally { server.kill() }
})
