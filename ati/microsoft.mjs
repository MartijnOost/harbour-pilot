/**
 * Signing in with a Microsoft work account.
 *
 *   start   A person presses "Sign in with Microsoft". The browser goes to Microsoft with two numbers of ours:
 *           `state`, which this browser also keeps in a cookie, and `nonce`, which Microsoft puts in its answer.
 *   back    Microsoft sends the browser back with a signed statement of who it is. It counts only when this same
 *           browser started it, it is signed by Microsoft, it is for this application and from our own
 *           organisation, it is fresh, and it carries our nonce. Each start works once.
 *
 * There is no secret of ours in this, so nothing can leak or expire. What comes out is an account number and a
 * name; no mail address is read or kept. What the account may do is decided in accounts.mjs, not here.
 * There is no switch to skip a check, also not for a test: a test signs its own statements.
 */
import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify as verifySignature } from "node:crypto"

const HOST = "https://login.microsoftonline.com"
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const STATE_COOKIE = "__Host-harbour-start"
const DAY = 24 * 3600e3
const SKEW = 300 // seconds a clock may be off
const part = (text) => JSON.parse(Buffer.from(text, "base64url").toString("utf8"))
const equal = (a, b) => { const x = createHash("sha256").update(String(a)).digest(), y = createHash("sha256").update(String(b)).digest(); return timingSafeEqual(x, y) }

/** A page of this server to go on to after signing in, or null. */
export const safeTo = (to) => (typeof to === "string" && to.length <= 200 && /^\/ati\/[A-Za-z0-9/?=&_.-]*$/.test(to) ? to : null)
/** One cookie out of a request's cookie header. */
export const cookieOf = (header, name) => { for (const c of String(header ?? "").split(";")) { const i = c.indexOf("="); if (i > 0 && c.slice(0, i).trim() === name) return c.slice(i + 1).trim() } return null }

export function makeMicrosoft({ tenant = "", app = "", addresses = [], base = "", fetch: get = fetch, now = () => new Date(), newKey = () => randomBytes(24).toString("base64url"), minutes = 10, log = () => {} } = {}) {
  // Only on an address that is registered at Microsoft: a guest copy or a developer's machine has no such button.
  const on = UUID.test(tenant) && UUID.test(app) && addresses.includes(base)
  const issuer = `${HOST}/${tenant}/v2.0`
  const back = (at) => `${at}/ati/signin/microsoft`
  const starts = new Map() // state -> { nonce, to, until }
  let keys = null

  async function keyFor(kid) {
    const age = keys ? now().getTime() - keys.at : Infinity
    // A new key may appear between two daily looks: an unknown one is looked up again, at most once a minute.
    if (age > DAY || (!keys.list.some((k) => k.kid === kid) && age > 60e3)) {
      const r = await get(`${HOST}/${tenant}/discovery/v2.0/keys`, { signal: AbortSignal.timeout(8000) })
      if (!r.ok) throw new Error(`Microsoft's keys: ${r.status}`)
      keys = { at: now().getTime(), list: (await r.json()).keys ?? [] }
    }
    return keys.list.find((k) => k.kid === kid) ?? null
  }

  /** Reads Microsoft's statement. Resolves to { person } or { why }. */
  async function check(token, nonce) {
    if (typeof token !== "string" || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return { why: "no statement" }
    const [head, body, signature] = token.split(".")
    let header, claims
    try { header = part(head); claims = part(body) } catch { return { why: "an unreadable statement" } }
    if (header?.alg !== "RS256") return { why: "another kind of signature" }
    const key = await keyFor(header.kid)
    if (!key || key.kty !== "RSA") return { why: "an unknown key" }
    if (!verifySignature("RSA-SHA256", Buffer.from(`${head}.${body}`), createPublicKey({ key: { kty: key.kty, n: key.n, e: key.e }, format: "jwk" }), Buffer.from(signature, "base64url"))) return { why: "a wrong signature" }
    const at = now().getTime() / 1000
    if (claims.iss !== issuer || claims.tid !== tenant) return { why: "another organisation" }
    if (claims.aud !== app) return { why: "another application" }
    if (!(Number(claims.exp) > at - SKEW) || !(Number(claims.nbf ?? claims.iat) < at + SKEW)) return { why: "a statement that is too old or too new" }
    if (typeof claims.nonce !== "string" || !equal(claims.nonce, nonce)) return { why: "an answer to another question" }
    if (!UUID.test(claims.oid ?? "")) return { why: "no account number" }
    return { person: { account: `${tenant}.${claims.oid.toLowerCase()}`, name: String(claims.name ?? "") } }
  }

  return {
    on,
    /** Sends the browser to Microsoft from one of our registered addresses, and back to that one: where to, and the cookie that ties the answer to this browser. */
    start(to = null, at = base) {
      if (!addresses.includes(at)) throw new Error("that address is not registered at Microsoft")
      const t = now().getTime()
      for (const [k, v] of starts) if (v.until <= t) starts.delete(k)
      if (starts.size >= 500) starts.delete(starts.keys().next().value)
      const state = newKey(), nonce = newKey()
      starts.set(state, { nonce, to: safeTo(to), until: t + minutes * 60e3 })
      const ask = new URLSearchParams({ client_id: app, response_type: "id_token", redirect_uri: back(at), response_mode: "form_post", scope: "openid profile", state, nonce })
      // Microsoft's answer is posted from its own site, so this one cookie has to travel along from there.
      return { location: `${HOST}/${tenant}/oauth2/v2.0/authorize?${ask}`, cookie: `${STATE_COOKIE}=${state}; Path=/; Max-Age=${minutes * 60}; HttpOnly; Secure; SameSite=None` }
    },
    /** Microsoft's answer. Resolves to { person: { account, name }, to } or { no: "cancelled" | "expired" | "refused" | "unreachable", to }. */
    async back(form, cookieHeader) {
      const state = form.get("state") ?? ""
      const mine = cookieOf(cookieHeader, STATE_COOKIE)
      const started = starts.get(state)
      if (!mine || !state || !equal(mine, state) || !started || started.until <= now().getTime()) return { no: "expired", to: null }
      starts.delete(state)
      if (form.get("error")) {
        const code = /AADSTS\d{4,9}/.exec(form.get("error_description") ?? "")?.[0]
        log(`sign-in: Microsoft said no (${String(form.get("error")).replace(/[^\w-]/g, "").slice(0, 40)}${code ? ` ${code}` : ""})`)
        return { no: form.get("error") === "access_denied" ? "cancelled" : "refused", to: started.to }
      }
      try {
        const { person, why } = await check(form.get("id_token"), started.nonce)
        if (!person) { log(`sign-in: Microsoft's answer was not accepted: ${why}`); return { no: "refused", to: started.to } }
        return { person, to: started.to }
      } catch (error) { log(`sign-in: ${String(error?.message ?? error).slice(0, 120)}`); return { no: "unreachable", to: started.to } }
    },
    /** Takes the start cookie away again. */
    clear: `${STATE_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None`,
  }
}
