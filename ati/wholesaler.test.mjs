/** The agent's way into the wholesaler's Salesforce account: its key, its certificate and its sign-in. Salesforce is a stand-in that checks the signature with the certificate, as the real one does. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { X509Certificate, createVerify, publicEncrypt, constants } from "node:crypto"
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { execFileSync, spawn } from "node:child_process"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { makeKeys } from "./outside-systems.mjs"
import { makeWholesaler } from "./wholesaler.mjs"

const dir = mkdtempSync(join(tmpdir(), "wholesaler-"))
const keys = makeKeys({ file: join(dir, "explorer-key.json") })
const at = new Date("2026-12-29T12:00:00Z")
const ACCOUNT = { address: "https://made-up.my.salesforce.com", client: `3MVG9${"x".repeat(80)}`, login: "agent@wholesaler-00d000000000001eaa.example" }
let n = 0
const lock = (what, k = keys) => { const f = join(dir, `account-${++n}.locked`); writeFileSync(f, `${publicEncrypt({ key: k.open(), padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, Buffer.from(JSON.stringify(what))).toString("base64")}\n`); return f }
const says = (status, json) => ({ ok: status < 400, status, json: async () => json, text: async () => JSON.stringify(json) })
/** Salesforce: gives a token only for a statement signed with the key of the certificate it was given. */
function salesforce(certificate, { runOut = 0, refuse = null, products = 1 } = {}) {
  const seen = []
  return { seen, fetchFn: async (url, o) => {
    seen.push(`${o.method} ${new URL(url).pathname}`)
    assert.ok(url.startsWith(`${ACCOUNT.address}/`)); assert.equal(o.redirect, "error")
    if (url.endsWith("/services/oauth2/token")) {
      if (refuse) return says(400, refuse)
      const [head, body, sig] = o.body.get("assertion").split("."), c = JSON.parse(Buffer.from(body, "base64url"))
      assert.equal(createVerify("sha256").update(`${head}.${body}`).verify(new X509Certificate(certificate).publicKey, sig, "base64url"), true)
      assert.deepEqual(c, { iss: ACCOUNT.client, sub: ACCOUNT.login, aud: "https://login.salesforce.com", exp: at.getTime() / 1000 + 180 })
      return says(200, { access_token: `T${seen.length}` })
    }
    if (runOut-- > 0) return says(401, [{ errorCode: "INVALID_SESSION_ID" }])
    return says(200, { records: Array.from({ length: products }, () => ({ Id: "1" })) })
  } }
}
const make = (more = {}) => makeWholesaler({ file: join(dir, "key.json"), keys, now: () => at, ...more })

test("the certificate is a real one, fits the key, says nothing of the account, and stays after a restart", () => {
  const pem = make().certificate(), c = new X509Certificate(pem), f = join(dir, "c.pem")
  assert.equal(c.verify(c.publicKey), true); assert.equal(c.subject, "CN=Example Wholesale agent")
  assert.equal(new Date(c.validFrom).getTime(), at.getTime()); assert.equal(new Date(c.validTo).toISOString(), "2031-12-29T12:00:00.000Z")
  writeFileSync(f, pem)
  assert.match(execFileSync("openssl", ["verify", "-CAfile", f, "-check_ss_sig", f]).toString(), /: OK/, "openssl reads it too")
  assert.equal(make().certificate(), pem)
  assert.equal(statSync(join(dir, "key.json")).mode & 0o077, 0, "nobody else on the server reads the key"); assert.doesNotMatch(pem, /PRIVATE/)
  assert.throws(() => make({ file: join(dir, "nowhere", "key.json") }).certificate(), /ENOENT/, "a key that cannot be kept is not given out")
})

test("the agent signs in with its own key, once, and again when Salesforce let the token run out", async () => {
  const sf = salesforce(make().certificate(), { runOut: 0 }), w = make({ locked: lock(ACCOUNT), fetchFn: sf.fetchFn })
  assert.equal((await w.ready()).ready, true)
  await w.call("GET", "/query?q=x")
  assert.deepEqual(sf.seen, ["POST /services/oauth2/token", "GET /services/data/v68.0/query", "GET /services/data/v68.0/query"])
  const old = salesforce(make().certificate(), { runOut: 1 })
  assert.equal((await make({ locked: lock(ACCOUNT), fetchFn: old.fetchFn }).call("GET", "/query?q=x")).ok, true)
  assert.equal(old.seen.filter((x) => x.includes("token")).length, 2)
  const never = salesforce(make().certificate(), { runOut: 99 })
  assert.equal((await make({ locked: lock(ACCOUNT), fetchFn: never.fetchFn }).call("GET", "/query?q=x")).status, 401, "it does not go on trying")
  assert.equal(never.seen.length, 4)
})

test("who looks often does not make it ask Salesforce often", async () => {
  let t = at
  const sf = salesforce(make().certificate()), w = make({ locked: lock(ACCOUNT), fetchFn: sf.fetchFn, now: () => t })
  await Promise.all([w.ready(), w.ready(), w.ready()]); await w.ready()
  assert.equal(sf.seen.length, 2)
  t = new Date(at.getTime() + 11 * 60e3); await w.ready()
  assert.equal(sf.seen.length, 3)
})

test("what is not right is said plainly, without the account's address or name", async () => {
  const pem = make().certificate(), other = makeKeys({ file: join(dir, "other.json") }), none = async () => assert.fail("it asked")
  for (const [more, want] of [
    [{ locked: join(dir, "not-there"), fetchFn: none }, /^The account is not set up yet\.$/],
    [{ locked: lock(ACCOUNT, other), fetchFn: none }, /^The account is not set up yet\.$/],
    [{ locked: lock(ACCOUNT), fetchFn: salesforce(pem, { refuse: { error: "invalid_grant", error_description: "user hasn't approved this consumer" } }).fetchFn }, /refused the agent's sign-in: invalid_grant, user hasn't approved/],
    [{ locked: lock(ACCOUNT), fetchFn: salesforce(pem, { products: 0 }).fetchFn }, /could not read the products/],
    [{ locked: lock(ACCOUNT), fetchFn: async () => { throw new Error(`fetch failed ${ACCOUNT.address}`) } }, /^Salesforce could not be reached\.$/],
    ...["https://my.salesforce.com.example.com", "http://made-up.my.salesforce.com", "https://made-up.my.salesforce.com/x"].map((address) => [{ locked: lock({ ...ACCOUNT, address }), fetchFn: none }, /could not be reached/]),
  ]) {
    const s = await make(more).ready()
    assert.equal(s.ready, false); assert.match(s.says, want); assert.doesNotMatch(JSON.stringify(s), /made-up|3MVG9|agent@/)
  }
})

test("the two people are found by a name like the agent's own, and only when both are there", async () => {
  const at = ACCOUNT.login.split("@")[1], asked = [], w = (names) => { const sf = salesforce(make().certificate()); return make({ locked: lock(ACCOUNT), fetchFn: async (url, o) => (url.includes("/query") ? (asked.push(decodeURIComponent(url)), says(200, { records: names.map((x, i) => ({ Id: `u${i}`, Username: `${x}@${at}` })) })) : sf.fetchFn(url, o)) }) }
  const both = w(["manager", "sales"]); assert.deepEqual(await both.people(), { sales: { id: "u1" }, manager: { id: "u0" } }); await both.people(); assert.equal(asked.length, 1); assert.match(asked[0], /IsActive = true/)
  await assert.rejects(w(["sales"]).people(), /not there, or is switched off/); assert.equal(both.link("006x"), `${ACCOUNT.address}/006x`)
})

test("the stop button holds every call, also with a token that still works", async () => {
  let stopped = false
  const sf = salesforce(make().certificate()), w = make({ locked: lock(ACCOUNT), fetchFn: sf.fetchFn, goOn: () => { if (stopped) throw Object.assign(new Error("all agents are stopped"), { stopped: true }) } })
  stopped = true
  assert.match((await w.ready()).says, /stopped/); assert.equal(sf.seen.length, 0)
  stopped = false
  assert.equal((await w.ready()).ready, true, "a stop is not remembered as the answer"); const before = sf.seen.length
  stopped = true
  await assert.rejects(w.call("POST", "/sobjects/Task", {}), /stopped/); assert.equal(sf.seen.length, before)
})

test("on a running server: the certificate and the state are there for anyone, and nothing else", async () => {
  const file = new URL("./wholesaler-key.json", import.meta.url), had = existsSync(file)
  const port = await new Promise((r) => { const s = createServer().listen(0, () => { const { port } = s.address(); s.close(() => r(port)) }) })
  const here = `http://127.0.0.1:${port}/ati/wholesaler`
  const server = spawn(process.execPath, [new URL("./server.mjs", import.meta.url).pathname], { env: { PATH: process.env.PATH, ATI_PORT: String(port), JEV_KEY: "a-test-secret", HARBOUR_API: "http://127.0.0.1:1" }, stdio: "ignore" })
  try {
    for (let i = 0; ; i++) { try { await fetch(`${here}/certificate`); break } catch (e) { if (i > 100) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const pem = await (await fetch(`${here}/certificate`)).text()
    assert.ok(new X509Certificate(pem)); assert.doesNotMatch(pem, /PRIVATE/)
    assert.equal(typeof JSON.parse(readFileSync(file, "utf8")).key, "string")
    assert.equal((await fetch(`${here}/key`)).status, 404)
  } finally { server.kill(); if (!had) execFileSync("rm", ["-f", new URL("./wholesaler-key.json", import.meta.url).pathname]) }
})

test("the account's file here is one lock and nothing else: the address and the name do not stand in this repository", () => {
  const text = readFileSync(new URL("./examples/wholesaler/account.locked", import.meta.url), "utf8")
  assert.match(text, /^[A-Za-z0-9+/]{512}\n$/); assert.equal(Buffer.from(text, "base64").length, 384)
  assert.equal(keys.openOne(text.trim()), null, "another server's key does not open it")
})
