/**
 * Who may use the visitor's agent.
 *
 * Every conversation with the agent costs model calls from a shared daily budget. So a visitor first
 * leaves an e-mail address and gets a mail with a link. The link carries a key. This server asks the
 * mail service whether the key is real, and counts the messages sent with it.
 *
 * The mail service (the same one that sends the landscape map skill) keeps the addresses, sends one
 * link a day per address and stops at a daily total. This server never sees an address after it
 * passed it on, and it keeps no list of addresses: it only knows keys.
 *
 * Three states, set by the server's settings:
 *   ACCESS_URL set          a key from a mail is needed
 *   VISITOR_ACCESS=open     no key needed (for a developer's own machine)
 *   neither                 closed: the agent answers nobody but this server's own QA agent
 * Closed is the default on purpose. Switching the agent on without the mail step must not open the
 * model to everyone.
 */

const KEY = /^[A-Za-z0-9]{12}$/
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,24}$/

export const MESSAGES = {
  closed: "Access by e-mail is not set up here yet.",
  needed: "Leave your e-mail address first. You get a link that opens your agent.",
  invalid: "This link does not work any more. Ask for a new one.",
  unreachable: "Your link could not be checked just now. Try again in a minute.",
  used: (n) => `You used the ${n} messages of this link. Ask for a new link tomorrow.`,
  email: "That does not look like an e-mail address.",
  full: "Today's places are taken. Try again tomorrow.",
  mail: "The mail could not be sent. Try again later.",
}

export function makeAccess({
  url = process.env.ACCESS_URL ?? "",
  open = process.env.VISITOR_ACCESS === "open",
  perKey = Number(process.env.VISITOR_MESSAGES ?? 30),
  fetchFn = fetch,
  now = () => Date.now(),
} = {}) {
  const base = url.replace(/\/+$/, "")
  const known = new Map() // key -> { until, used }
  const mode = base ? "email" : open ? "open" : "closed"

  /** Is this key good for one more message? Resolves to { ok: true, left } or { ok: false, status, error, access }. */
  const use = (key) => find(key, true)
  /** Is this key good at all? The same check, without using up a message. */
  const peek = (key) => find(key, false)
  async function find(key, count) {
    if (mode === "open") return { ok: true, left: null }
    if (mode === "closed") return { ok: false, status: 503, error: MESSAGES.closed, access: "closed" }
    if (typeof key !== "string" || !KEY.test(key)) return { ok: false, status: 401, error: MESSAGES.needed, access: "needed" }
    let entry = known.get(key)
    if (entry && entry.until <= now()) { known.delete(key); entry = null }
    if (!entry) {
      let response
      try { response = await fetchFn(`${base}/check/${key}`, { signal: AbortSignal.timeout(6000) }) }
      catch { return { ok: false, status: 503, error: MESSAGES.unreachable } }
      if (response.status === 404) return { ok: false, status: 401, error: MESSAGES.invalid, access: "needed" }
      const json = response.ok ? await response.json().catch(() => null) : null
      if (!json?.ok || !(Number(json.until) * 1000 > now())) {
        // Anything but a clear yes or a clear no: do not let it through, and do not throw the key away.
        return json && json.ok === false
          ? { ok: false, status: 401, error: MESSAGES.invalid, access: "needed" }
          : { ok: false, status: 503, error: MESSAGES.unreachable }
      }
      entry = { until: Number(json.until) * 1000, used: 0 }
      known.set(key, entry)
      if (known.size > 2000) for (const [k, v] of known) if (v.until <= now()) known.delete(k)
    }
    if (!count) return { ok: true, left: Math.max(0, perKey - entry.used) }
    if (entry.used >= perKey) return { ok: false, status: 429, error: MESSAGES.used(perKey) }
    entry.used += 1
    return { ok: true, left: perKey - entry.used }
  }

  /** Pass an address on to the mail service. Resolves to [status, body]. Nothing about the address is kept here. */
  async function request({ email, website } = {}) {
    if (mode !== "email") return [404, { error: "Not found" }]
    if (website) return [200, { ok: true }] // a hidden field people never fill in
    const address = String(email ?? "").trim()
    if (!EMAIL.test(address) || address.includes("..")) return [400, { error: MESSAGES.email }]
    let response
    try {
      response = await fetchFn(`${base}/request`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: address }), signal: AbortSignal.timeout(10000),
      })
    } catch { return [502, { error: MESSAGES.mail }] }
    if (response.ok) return [200, { ok: true }]
    if (response.status === 400) return [400, { error: MESSAGES.email }]
    if (response.status === 429) return [429, { error: MESSAGES.full }]
    return [502, { error: MESSAGES.mail }]
  }

  return { mode, perKey, use, peek, request }
}
