/**
 * The way into the made-up wholesaler's Salesforce account, for the agent a salesperson will talk to (Martijn, 29 Dec 2026).
 *
 * The agent has a login of its own there, without a password. This server makes a key and keeps it. Salesforce gets only
 * the public half, a certificate, at /ati/wholesaler/certificate. So no password passes a person, a chat or a repository.
 * Where the account is, and under which name the agent comes in, stand in examples/wholesaler/account.locked: locked with
 * this server's own key (/ati/explore/key), because this repository is public.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"

const LOCKED = new URL("./examples/wholesaler/account.locked", import.meta.url)
const API = "/services/data/v68.0"
const YEARS = 5

// ---- A certificate: Salesforce takes a public key in no other form, and Node can read one but not make one -----------
const der = (tag, ...parts) => {
  const body = Buffer.concat(parts), n = body.length
  return Buffer.concat([Buffer.from(n < 128 ? [tag, n] : n < 256 ? [tag, 0x81, n] : [tag, 0x82, n >> 8, n & 255]), body])
}
const SHA256_RSA = Buffer.from("300d06092a864886f70d01010b0500", "hex")
const COMMON_NAME = Buffer.from("0603550403", "hex")
const moment = (d) => der(0x17, Buffer.from(`${d.toISOString().slice(2, 19).replace(/[-:T]/g, "")}Z`))
export function certificateFor(privateKey, { name, from, until }) {
  const who = der(0x30, der(0x31, der(0x30, COMMON_NAME, der(0x0c, Buffer.from(name)))))
  const serial = randomBytes(12)
  serial[0] = (serial[0] & 0x7f) | 0x40
  const body = der(0x30, der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, serial), SHA256_RSA, who, der(0x30, moment(from), moment(until)), who, createPublicKey(privateKey).export({ type: "spki", format: "der" }))
  const whole = der(0x30, body, SHA256_RSA, der(0x03, Buffer.from([0]), sign("sha256", body, privateKey)))
  return `-----BEGIN CERTIFICATE-----\n${whole.toString("base64").match(/.{1,64}/g).join("\n")}\n-----END CERTIFICATE-----\n`
}

/**
 * @param file   where the key and its certificate are kept, readable by this server only
 * @param keys   makeKeys of outside-systems.mjs, which opens what was locked for this server
 * @param goOn   throws while a person has stopped all agents; asked before every call
 */
export function makeWholesaler({ file, keys, locked = LOCKED, goOn = () => {}, fetchFn = fetch, now = () => new Date(), log = () => {} }) {
  let kept = null, token = null, last = null, busy = null, named = null
  const mine = () => {
    if (kept) return kept
    if (existsSync(file)) return (kept = JSON.parse(readFileSync(file, "utf8")))
    const made = generateKeyPairSync("rsa", { modulusLength: 3072 }).privateKey, from = now(), until = new Date(from)
    until.setUTCFullYear(until.getUTCFullYear() + YEARS)
    const next = { key: made.export({ type: "pkcs8", format: "pem" }), certificate: certificateFor(made, { name: "Example Wholesale agent", from, until }) }
    // A key that cannot be kept is not given out: after a restart nothing would fit the certificate Salesforce has.
    writeFileSync(file, JSON.stringify(next), { mode: 0o600 })
    return (kept = next)
  }
  /** Where the account is and who the agent is there, or null while that is not set up. Only an address of Salesforce counts. */
  const account = () => {
    if (!existsSync(locked)) return null
    const a = keys.openOne(readFileSync(locked, "utf8").trim())
    if (!a) return null
    const at = new URL(a.address)
    if (at.protocol !== "https:" || !at.hostname.endsWith(".my.salesforce.com") || at.href !== `${a.address}/`) throw new Error("that is not the address of a Salesforce account")
    return a
  }
  async function signIn() {
    goOn()
    const a = account()
    if (!a) throw new Error("the account is not set up yet")
    const part = (x) => Buffer.from(JSON.stringify(x)).toString("base64url")
    const says = `${part({ alg: "RS256" })}.${part({ iss: a.client, sub: a.login, aud: "https://login.salesforce.com", exp: Math.floor(now().getTime() / 1000) + 180 })}`
    const assertion = `${says}.${sign("sha256", Buffer.from(says), createPrivateKey(mine().key)).toString("base64url")}`
    const r = await fetchFn(`${a.address}/services/oauth2/token`, { method: "POST", body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }), redirect: "error", signal: AbortSignal.timeout(15000) })
    const json = await r.json().catch(() => null)
    if (!r.ok || !json?.access_token) throw new Error(`Salesforce refused the agent's sign-in: ${json?.error ?? r.status}${json?.error_description ? `, ${json.error_description}` : ""}`)
    return (token = { value: json.access_token, address: a.address })
  }
  /** One call as the agent. A token that ran out is renewed once; any other refusal is an answer. */
  async function call(method, path, body) {
    for (let again = false; ; again = true) {
      goOn()
      const t = token ?? (await signIn())
      const r = await fetchFn(`${t.address}${API}${path}`, { method, headers: { authorization: `Bearer ${t.value}`, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), redirect: "error", signal: AbortSignal.timeout(20000) })
      if (r.status === 401 && !again) { token = null; continue }
      const text = await r.text()
      let json = null
      try { json = text ? JSON.parse(text) : null } catch { /* said below by its number */ }
      return { ok: r.ok, status: r.status, json }
    }
  }
  /** Whether the agent gets in, for anyone who asks. It asks Salesforce at most once in ten minutes, and only when somebody looks. */
  async function ready() {
    if (last && now() - new Date(last.checked) < 10 * 60e3) return last
    return (busy ??= (async () => {
      let state
      try {
        const r = await call("GET", `/query?q=${encodeURIComponent("SELECT Id FROM Product2 LIMIT 1")}`)
        state = r.ok && r.json?.records?.length ? { ready: true, says: "The agent signs in under its own name and can read the price list." } : { ready: false, says: `The agent signs in, and could not read the products (${r.status}).` }
      } catch (error) {
        if (error.stopped) return { ready: false, says: "All agents are stopped.", checked: now().toISOString() }
        const text = String(error.message)
        state = { ready: false, says: /not set up|refused the agent/.test(text) ? `${text[0].toUpperCase()}${text.slice(1, 200)}.` : "Salesforce could not be reached." }
        log(`The wholesaler's account: ${text.slice(0, 200)}`)
      }
      return (last = { ...state, checked: now().toISOString() })
    })().finally(() => { busy = null }))
  }
  /** The logins of the salesperson and the sales manager there. They are named like the agent's own, which stands in the locked file. */
  async function people() {
    if (named) return named
    const a = account(), at = a?.login?.split("@")[1]
    if (!/^[\w.-]+$/.test(at ?? "")) throw new Error("the account is not set up yet")
    const name = { sales: `sales@${at}`, manager: `manager@${at}` }
    const r = await call("GET", `/query?q=${encodeURIComponent(`SELECT Id, Username FROM User WHERE IsActive = true AND Username IN ('${name.sales}', '${name.manager}')`)}`)
    if (!r.ok) throw new Error(`Salesforce did not give the logins (${r.status})`)
    const found = Object.fromEntries(Object.entries(name).map(([who, n]) => [who, r.json?.records?.find((x) => x.Username === n)]))
    if (!found.sales || !found.manager) throw new Error("the login of the salesperson or the sales manager is not there, or is switched off")
    return (named = { sales: { id: found.sales.Id }, manager: { id: found.manager.Id } })
  }
  /** Where a person opens a record there. */
  const link = (id) => `${account().address}/${encodeURIComponent(id)}`
  return { certificate: () => mine().certificate, call, ready, people, link }
}
