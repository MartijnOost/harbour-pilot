import { test } from "node:test"
import assert from "node:assert/strict"
import { makeAccess, MESSAGES } from "./visitor-access.mjs"

const KEY = "Abc123Def456"
const reply = (status, json) => ({ status, ok: status >= 200 && status < 300, json: async () => json })
/** A mail service that knows one key, good for an hour. */
function service({ until = () => Math.floor(Date.now() / 1000) + 3600 } = {}) {
  const calls = []
  const fetchFn = async (url, options = {}) => {
    calls.push({ url, options })
    if (url.endsWith("/request")) {
      const { email } = JSON.parse(options.body)
      if (email === "full@example.com") return reply(429, { ok: false })
      if (email === "broken@example.com") return reply(502, { ok: false })
      return reply(200, { ok: true })
    }
    return url.endsWith("/check/" + KEY) ? reply(200, { ok: true, until: until() }) : reply(404, { ok: false })
  }
  return { calls, fetchFn }
}

test("closed by default: switched on without the mail step, nobody gets in", async () => {
  const access = makeAccess({ url: "", open: false })
  assert.equal(access.mode, "closed")
  const r = await access.use(KEY)
  assert.deepEqual([r.ok, r.status, r.error], [false, 503, MESSAGES.closed])
  assert.equal((await access.request({ email: "a@example.com" }))[0], 404)
})

test("open is a choice, for a developer's own machine", async () => {
  const access = makeAccess({ url: "", open: true })
  assert.equal(access.mode, "open")
  assert.equal((await access.use(undefined)).ok, true)
})

test("with the mail step: no key, no conversation", async () => {
  const s = service()
  const access = makeAccess({ url: "https://mail.test/s/pg/", fetchFn: s.fetchFn })
  assert.equal(access.mode, "email")
  for (const key of [undefined, "", "short", "has space 12", { a: 1 }, "../../request"]) {
    const r = await access.use(key)
    assert.deepEqual([r.ok, r.status, r.access], [false, 401, "needed"])
  }
  assert.equal(s.calls.length, 0, "a key in the wrong shape is never sent anywhere")
})

test("a real key is asked about once, then counted here", async () => {
  const s = service()
  const access = makeAccess({ url: "https://mail.test/s/pg", fetchFn: s.fetchFn, perKey: 3 })
  assert.deepEqual(await access.use(KEY), { ok: true, left: 2 })
  assert.deepEqual(await access.use(KEY), { ok: true, left: 1 })
  assert.deepEqual(await access.use(KEY), { ok: true, left: 0 })
  const over = await access.use(KEY)
  assert.deepEqual([over.ok, over.status, over.error], [false, 429, MESSAGES.used(3)])
  assert.equal(s.calls.length, 1)
  assert.equal(s.calls[0].url, "https://mail.test/s/pg/check/" + KEY)
})

test("a key the mail service does not know is refused", async () => {
  const s = service()
  const access = makeAccess({ url: "https://mail.test/s/pg", fetchFn: s.fetchFn })
  const r = await access.use("Zzz999Zzz999")
  assert.deepEqual([r.ok, r.status, r.error, r.access], [false, 401, MESSAGES.invalid, "needed"])
})

test("a key stops working when its time is over", async () => {
  let clock = Date.now()
  let known = true
  const asked = []
  const fetchFn = async (url) => { asked.push(url); return known ? reply(200, { ok: true, until: Math.floor(clock / 1000) + 60 }) : reply(404, { ok: false }) }
  const access = makeAccess({ url: "https://mail.test/s/pg", fetchFn, now: () => clock })
  assert.equal((await access.use(KEY)).ok, true)
  assert.equal((await access.use(KEY)).ok, true)
  assert.equal(asked.length, 1)
  clock += 61_000
  known = false
  // It asks again instead of trusting what it remembered, and the answer is now no.
  const r = await access.use(KEY)
  assert.deepEqual([r.ok, r.status, r.access], [false, 401, "needed"])
  assert.equal(asked.length, 2)
})

test("a yes with a time that is already over is a no", async () => {
  const access = makeAccess({ url: "https://mail.test/s/pg", fetchFn: async () => reply(200, { ok: true, until: Math.floor(Date.now() / 1000) - 1 }) })
  assert.equal((await access.use(KEY)).ok, false)
})

test("when the mail service cannot be reached, nobody is let in and no key is called wrong", async () => {
  const down = makeAccess({ url: "https://mail.test/s/pg", fetchFn: async () => { throw new Error("down") } })
  const r = await down.use(KEY)
  assert.deepEqual([r.ok, r.status, r.error, r.access], [false, 503, MESSAGES.unreachable, undefined])
  const odd = makeAccess({ url: "https://mail.test/s/pg", fetchFn: async () => reply(500, null) })
  assert.equal((await odd.use(KEY)).status, 503)
})

test("an address is passed on, never more than the address", async () => {
  const s = service()
  const access = makeAccess({ url: "https://mail.test/s/pg", fetchFn: s.fetchFn })
  assert.deepEqual(await access.request({ email: " jan@example.com ", role: "x", extra: "y" }), [200, { ok: true }])
  assert.equal(s.calls[0].url, "https://mail.test/s/pg/request")
  assert.deepEqual(JSON.parse(s.calls[0].options.body), { email: "jan@example.com" })
})

test("a wrong address, the hidden field and a full day", async () => {
  const s = service()
  const access = makeAccess({ url: "https://mail.test/s/pg", fetchFn: s.fetchFn })
  for (const email of ["", "nope", "a@b", "a..b@example.com", "a b@example.com"]) assert.equal((await access.request({ email }))[0], 400)
  assert.deepEqual(await access.request({ email: "bot@example.com", website: "http://x" }), [200, { ok: true }])
  assert.equal(s.calls.length, 0)
  assert.deepEqual(await access.request({ email: "full@example.com" }), [429, { error: MESSAGES.full }])
  assert.deepEqual(await access.request({ email: "broken@example.com" }), [502, { error: MESSAGES.mail }])
})
