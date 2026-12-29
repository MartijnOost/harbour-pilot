/** The made-up wholesaler's page on an address of its own: what is there, what is not, and that a copy of Harbour never gets it. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { mkdtempSync, readFileSync } from "node:fs"
import { request } from "node:http"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { makeMicrosoft } from "./microsoft.mjs"
import { signInPage } from "./sign-in.mjs"
import { runPage } from "./page-harness.mjs"

const HOST = "wholesaler.transformaitive.com", CONTROL = "https://control.harbour.transformaitive.nl"
const SIGN_IN = JSON.parse(readFileSync(new URL("../ontology/sign-in.json", import.meta.url), "utf8")).microsoft

test("on that address there is the page and its sign-in, and nothing else of Harbour", async () => {
  const port = await new Promise((r) => { const s = createServer().listen(0, () => { const { port } = s.address(); s.close(() => r(port)) }) })
  const server = spawn(process.execPath, [fileURLToPath(new URL("./server.mjs", import.meta.url))], { env: { PATH: process.env.PATH, ATI_PORT: String(port), JEV_KEY: "a-test-secret", HARBOUR_API: "http://127.0.0.1:1", ATI_PUBLIC_URL: "https://ati.harbour.transformaitive.nl" }, stdio: "ignore" })
  const get = (host, path, { method = "GET", accept = "text/html", body } = {}) => new Promise((resolve, reject) => {
    const q = request({ port, path, method, headers: { host, accept } }, (r) => { let text = ""; r.on("data", (c) => (text += c)).on("end", () => resolve({ status: r.statusCode, to: r.headers.location, text })) })
    q.on("error", reject); q.end(body)
  })
  try {
    for (let i = 0; ; i++) { try { await get("x", "/ati/health"); break } catch (e) { if (i > 100) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const root = await get(HOST, "/"); assert.equal(root.status, 302); assert.equal(root.to, "/ati/signin", "not signed in: to the sign-in on this same address")
    assert.equal((await get(HOST, "/", { accept: "application/json" })).status, 401); assert.equal((await get(HOST, "/ati/wholesaler/talk", { accept: "application/json" })).status, 401)
    assert.equal((await get(HOST, "/ati/wholesaler/say", { method: "POST", body: '{"text":"x"}' })).status, 403)
    const page = await get(HOST, "/ati/signin"); assert.equal(page.status, 200); assert.match(page.text, /Example Wholesale/); assert.match(page.text, /id="go" class="btn" href="\/"/)
    const ms = await get(HOST, "/ati/signin/microsoft/start"); assert.equal(ms.status, 303); assert.equal(new URL(ms.to).searchParams.get("redirect_uri"), `https://${HOST}/ati/signin/microsoft`)
    for (const path of ["/ati/control", "/ati/desk", "/ati/cockpit", "/ati/people", "/ati/public", "/ati/log", "/ati/health", "/ati/stop", "/ati/explore", "/ati/wholesaler/certificate", "/ati/signin/as", "/favicon.ico", "//ati/desk", "/ati/wholesaler/../desk"]) assert.equal((await get(HOST, path)).status, 404, path)
    assert.equal((await get(HOST, "/ati/desk/me", { method: "POST", body: "{}" })).status, 404, "asked, and nobody is signed in")
    for (const host of [`${HOST}:443`, `${HOST}.`, HOST.toUpperCase()]) assert.equal((await get(host, "/ati/desk")).status, 404, host)
    // The address it had until now leads there, and Harbour's own sign-in stays as it was.
    const old = await get("control.harbour.transformaitive.nl", "/ati/wholesaler"); assert.equal(old.status, 302); assert.equal(old.to, `https://${HOST}/`)
    assert.equal(new URL((await get("control.harbour.transformaitive.nl", "/ati/signin/microsoft/start")).to).searchParams.get("redirect_uri"), `${CONTROL}/ati/signin/microsoft`)
    assert.match((await get("control.harbour.transformaitive.nl", "/ati/signin")).text, /Harbour · control room/)
  } finally { server.kill() }
})

test("Microsoft sends a person back only to an address of ours", () => {
  const ms = makeMicrosoft({ ...SIGN_IN, base: CONTROL }), back = (at) => new URL(ms.start(null, at).location).searchParams.get("redirect_uri")
  assert.equal(back(), `${CONTROL}/ati/signin/microsoft`); assert.equal(back(`https://${HOST}`), `https://${HOST}/ati/signin/microsoft`)
  assert.throws(() => back("https://somewhere.example"), /not registered/)
})

test("who comes back from Microsoft goes on to the page there; signing out shows", async () => {
  const html = signInPage({ nonce: "n", microsoft: true, other: { name: "Example Wholesale", home: "/", control: CONTROL } })
  const person = { name: "Anna", role: "admin", admin: true, super: true }
  const page = runPage(html, { hash: "#in", pathname: "/ati/signin", answer: () => ({ status: 200, body: { person } }) }); await page.settle()
  assert.equal(page.world.location.href, "/"); assert.equal(page.$("looking").hidden, true, "looking as another role is for Harbour")
  assert.match(html, new RegExp(`href="${CONTROL}/ati/people"`)); assert.doesNotMatch(html, /href="\/ati\/(control|people|public)"/)
  assert.equal(page.$("ms").href, "", "it keeps the address that is in the page")
  const r = await page.press(page.$("out")); assert.notEqual(r.during, r.before); assert.notEqual(r.after, r.during)
})

test("the web server gets that address on the first Harbour, and never on a copy", () => {
  const ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, ""), dir = mkdtempSync(join(tmpdir(), "caddy-"))
  const made = (host) => { const to = join(dir, host); execFileSync("bash", ["-Eeuo", "pipefail", "-c", `. "$ROOT/deploy/names.sh"; HARBOUR_HOST="${host}"; web_addresses "${to}"`], { env: { PATH: process.env.PATH, ROOT } }); return readFileSync(to, "utf8") }
  const first = made("harbour.transformaitive.nl"), copy = made("guest.harbour.transformaitive.nl")
  assert.equal(first.match(new RegExp(`^${HOST.replaceAll(".", "\\.")} \\{`, "gm")).length, 1); assert.match(first, /^control\.harbour\.transformaitive\.nl \{/m)
  assert.doesNotMatch(copy, /wholesaler/); assert.match(copy, /^control\.guest\.harbour\.transformaitive\.nl \{/m); assert.doesNotMatch(copy, /^harbour\.transformaitive\.nl \{/m)
})
