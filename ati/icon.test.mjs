// The icon in the browser's tab: anyone gets it, and every page's own rules let the browser load it.
import test from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createServer } from "node:net"
import { readFileSync } from "node:fs"

const free = () => new Promise((r) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => r(port)) }) })

test("the server gives its icon without a sign-in, and the pages may load it", async () => {
  const port = await free()
  const env = { PATH: process.env.PATH, ATI_PORT: String(port), JEV_KEY: "a-test-secret", ATI_PUBLIC_URL: "https://ati.harbour.transformaitive.nl", HARBOUR_API: "http://127.0.0.1:1" }
  const server = spawn(process.execPath, [new URL("./server.mjs", import.meta.url).pathname], { env, stdio: "ignore" })
  const get = (path, headers = {}) => fetch(`http://127.0.0.1:${port}${path}`, { headers, redirect: "manual" })
  try {
    for (let i = 0; ; i++) { try { await get("/ati/roles"); break } catch (e) { if (i > 100) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const icon = await get("/favicon.ico")
    assert.equal(icon.status, 200)
    assert.equal(icon.headers.get("content-type"), "image/x-icon")
    assert.deepEqual(Buffer.from(await icon.arrayBuffer()), readFileSync(new URL("./favicon.ico", import.meta.url)))
    for (const path of ["/ati/signin", "/ati/public"]) {
      const page = await get(path, { accept: "text/html" })
      assert.equal(page.status, 200, path)
      assert.match(page.headers.get("content-security-policy"), /img-src 'self'/, path)
    }
  } finally { server.kill() }
})

test("no page's rules leave the icon out", () => {
  const source = readFileSync(new URL("./server.mjs", import.meta.url), "utf8")
  const rules = source.match(/default-src 'none';[^`"]*/g)
  assert.ok(rules.length > 5)
  for (const rule of rules) assert.match(rule, /img-src 'self'/)
})
