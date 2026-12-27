/** The explorer on the two example systems that are not Harbour's: the handing over of logins, what it may do there, and who may start it. The systems, the model and TypeSafe are stand-ins. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { execFileSync, spawn } from "node:child_process"
import { createServer } from "node:net"
import { SYSTEMS, makeKeys, lookAt, plainFineract, READERS } from "./outside-systems.mjs"
import { explore, makeExplorations, explorePage, madeBy, operationOf, refuse } from "./service-explorer.mjs"
import { controlView, controlPage } from "./control.mjs"

const dir = mkdtempSync(join(tmpdir(), "outside-"))
const keys = makeKeys({ file: join(dir, "key.json") })
/** Locks a login the way the example servers do, with openssl. */
const lock = (open, who, login) => {
  writeFileSync(join(dir, "open.pem"), open)
  return `${who} ${execFileSync("openssl", ["pkeyutl", "-encrypt", "-pubin", "-inkey", join(dir, "open.pem"), "-pkeyopt", "rsa_padding_mode:oaep", "-pkeyopt", "rsa_oaep_md:sha256"], { input: JSON.stringify(login) }).toString("base64")}`
}
const fineract = JSON.parse(readFileSync(new URL("./examples/fineract/contract.json", import.meta.url), "utf8"))
const fresh = () => ({ events: [], findings: [], stats: { rounds: 0, model_calls: 0, tokens_in: 0, tokens_out: 0, model_seconds: 0, unreadable: 0, calls: 0, sent_back: 0, seconds: 0 } })
const said = (json, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(json) })

test("a login locked for this server opens here and nowhere else, and the key stays the same after a restart", () => {
  const text = `${lock(keys.open(), "officer", { name: "o", password: "p-1" })}\nmanager not-a-lock\n`
  assert.deepEqual(keys.unlock(text), { officer: { name: "o", password: "p-1" } })
  assert.deepEqual(makeKeys({ file: join(dir, "key.json") }).unlock(text), { officer: { name: "o", password: "p-1" } })
  assert.deepEqual(makeKeys({ file: join(dir, "other.json") }).unlock(text), {})
  assert.equal(statSync(join(dir, "key.json")).mode & 0o077, 0, "nobody else on the server reads the key")
  assert.match(keys.open(), /^-----BEGIN PUBLIC KEY-----/)
  assert.throws(() => makeKeys({ file: join(dir, "nowhere", "key.json") }).open(), /ENOENT/, "a key that cannot be kept is not given out")
})

test("a look gets the logins that were handed over, never the owner's, and the stop button holds every call", async () => {
  let stopped = false
  const goOn = () => { if (stopped) throw new Error("all agents are stopped") }
  for (const s of SYSTEMS) {
    const [one] = Object.keys(s.logins)
    assert.ok(!Object.keys(s.logins).includes("owner"))
    const text = [one, "owner"].map((w) => lock(keys.open(), w, { name: `${w}@example.com`, password: "secret" })).join("\n")
    const look = await lookAt(s.id, { keys, goOn, fetchFn: async (url) => { assert.equal(url, `${s.where}/_explorer.txt`); return { ok: true, text: async () => text } } })
    assert.deepEqual(Object.keys(look.logins), [one])
    assert.equal(look.api, s.where + s.api)
    assert.equal(Buffer.from((await look.logins[one].headers()).authorization.slice(6), "base64").toString(), `${one}@example.com:secret`)
    stopped = true
    await assert.rejects(look.logins[one].headers(), /stopped/)
    await assert.rejects(lookAt(s.id, { keys, goOn, fetchFn: async () => assert.fail("it asked") }), /stopped/)
    stopped = false
    await assert.rejects(lookAt(s.id, { keys, fetchFn: async () => ({ ok: false }) }), /not handed over/)
    await assert.rejects(lookAt(s.id, { keys, fetchFn: async () => { throw new Error("down") } }), /could not be reached/)
  }
})

test("the lender's contract: every operation is found again, and nothing that was there is changed", () => {
  for (const [path, item] of Object.entries(fineract.operations)) for (const method of Object.keys(item)) {
    const made = path.replace(/\{[^}]+\}/g, "7")
    assert.equal(operationOf(fineract, method, made)?.template, path)
    if (method !== "get" && path.includes("{")) assert.ok(refuse(fineract, { method: method.toUpperCase(), path: made }, new Set()), `${method} ${path}`)
  }
  assert.deepEqual([...madeBy(fineract, { method: "POST", path: "/loans" }, { clientId: 3, resourceId: 12 }, 0)], ["loans 12"])
  const own = new Set(["loans 12"])
  assert.equal(refuse(fineract, { method: "POST", path: "/loans/12", query: { command: "approve" }, body: {} }, own), null)
  assert.match(refuse(fineract, { method: "POST", path: "/loans/3", query: { command: "approve" }, body: {} }, own), /only what it made itself/)
})

test("Fineract's answers are read as words and dates, and a refusal as its own sentence", () => {
  assert.deepEqual(plainFineract({ status: { id: 300, code: "loanStatusType.active", value: "Active", active: true }, submittedOnDate: [2026, 12, 5], currency: { code: "EUR", displaySymbol: "€" }, isNPA: false, principal: 100, termPeriodFrequencyType: { id: 2, code: "x", value: "Months" }, productOptions: [1], charges: [{ amount: 3 }], ids: [1, 2, 3] }),
    { status: "Active", submittedOnDate: "2026-12-05", currency: "EUR", principal: 100, termPeriodFrequencyType: "Months", charges: [{ amount: 3 }], ids: [1, 2, 3] })
  assert.deepEqual(READERS.fineract({ defaultUserMessage: "Errors.", errors: [{ defaultUserMessage: "Too much." }] }, false), { message: "Too much." })
  assert.deepEqual(READERS.fineract({ error: "Unauthorized" }, false), { message: "Unauthorized" })
})

/** One look at the lender: a customer and two loans are made, and one loan is paid out. */
async function lend({ breaks = false } = {}) {
  const sent = [], prompts = []
  const answers = [{ parts: ["/clients", "/loans"] }, { calls: [{ as: "officer", method: "POST", path: "/clients", body: {} }, { as: "shop", method: "POST", path: "/loans", body: { clientId: 40 } }, { as: "shop", method: "POST", path: "/loans", body: { clientId: 40 } }] }, ...(breaks ? [] : [{ done: true }])]
  const made = { "/clients": [40], "/loans": [51, 52] }
  const login = (name) => ({ label: name, about: name, headers: async () => ({ authorization: name }) })
  const run = await explore({ run: fresh(), service: { name: "Loans", about: "It lends." }, contract: fineract, api: "https://lender.test/api", logins: { officer: login("officer"), shop: login("shop") }, read: READERS.fineract, tidy: true,
    ask: async ({ user }) => { prompts.push(user); if (!answers.length) throw new Error("the model is away"); return { text: JSON.stringify(answers.shift()) } },
    fetchFn: async (url, init) => {
      const path = url.pathname.replace("/api", "")
      sent.push(`${init.headers.authorization} ${init.method} ${path}`)
      if (init.method === "DELETE") return said({ errors: [{ defaultUserMessage: "Not now." }] }, path === "/loans/52" ? 200 : 403)
      return said({ resourceId: made[path].shift(), changes: { status: { id: 100, code: "x", value: "Submitted" } } })
    } })
  return { run, sent, prompts }
}

test("at the end it removes what it made, the newest first, and says what stays; also when a look breaks off", async () => {
  for (const breaks of [false, true]) {
    const { run, sent, prompts } = await lend({ breaks })
    assert.equal(run.state, breaks ? "stopped" : "done")
    assert.deepEqual(sent.slice(3), ["shop DELETE /loans/52", "shop DELETE /loans/51", "officer DELETE /clients/40"])
    assert.equal(run.events.at(-2).text, "Cleaned up: 1 of the 3 test items I made is removed. 2 stay: I could not remove them.")
    assert.equal(run.events.at(-1).kind, "end")
    assert.match(prompts.at(-1), /"status":"Submitted"/)
  }
})

test("a run that never reached the system costs nothing of the day, and who started it goes to the log and not into the run", async () => {
  const seen = [], now = () => new Date("2026-12-27T12:00:00Z")
  const e = makeExplorations({ services: [{ id: "lender", name: "Loans", about: "It lends." }], perDay: 1, now, start: async ({ by }) => { seen.push(by); throw new Error("lender.example could not be reached") } })
  for (let i = 0; i < 2; i++) { assert.equal(e.begin({ service: "lender", by: "Anna" })[0], 200); await new Promise((r) => setImmediate(r)) }
  assert.deepEqual(seen, ["Anna", "Anna"])
  assert.ok(!JSON.stringify(e.get(e.list()[0].id)).includes("Anna"))
  assert.match(e.get(e.list()[0].id).events.at(-1).text, /could not be reached/)
})

test("the pages: what is looked at stands on the explorer's page, and the control room leads there", () => {
  assert.match(explorePage({ nonce: "n", lede: "Two others." }), /<p class="lede">Two others\.<\/p>/)
  assert.match(explorePage({ nonce: "n" }), /this copy of the shop/)
  const view = (explorer) => controlPage(controlView({ services: { pp: "Promotions" }, settings: { does: "x", sure: 0.8, doubt: 0.4 }, explorer }), { nonce: "n", home: "pp" })
  assert.match(view([{ findings: 1, state: "done" }]), /href="\/ati\/explore".*1 finding in 1 run\./)
  assert.match(view([]), /Not run yet\./)
  assert.doesNotMatch(view(null), /\/ati\/explore"/)
})

const free = () => new Promise((r) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => r(port)) }) })
test("the server itself: anyone may read the key, and nobody starts a look without a role", async () => {
  const port = await free(), at = `http://127.0.0.1:${port}/ati/explore`
  const server = spawn(process.execPath, [new URL("./server.mjs", import.meta.url).pathname], { env: { PATH: process.env.PATH, ATI_PORT: String(port), JEV_KEY: "a-test-secret", HARBOUR_API: "http://127.0.0.1:1" }, stdio: "ignore" })
  try {
    for (let i = 0; ; i++) { try { await fetch(`${at}/key`); break } catch (e) { if (i > 100) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const key = await fetch(`${at}/key`)
    assert.equal(key.status, 200)
    assert.match(await key.text(), /^-----BEGIN PUBLIC KEY-----[^-]+-----END PUBLIC KEY-----\n$/)
    const start = await fetch(`${at}/start`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ service: "lender" }) })
    assert.equal(start.status, 403)
    assert.match((await start.json()).error, /role as admin or team member/)
    assert.equal((await fetch(`${at}/runs`)).status, 401)
  } finally { server.kill() }
})
