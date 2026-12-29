/**
 * The two example systems that are not Harbour's, for the explorer's screen on the first Harbour (Martijn, 27 Dec 2026):
 * a made-up lender on Apache Fineract and a made-up courier company on Traccar, each on its own server.
 *
 * Their logins never pass a person, a chat or this repository. This server makes a pair of keys. The public one is at
 * /ati/explore/key. Each example server locks a few of its logins with it and shows the result at /_explorer.txt; only
 * this server can open that. The owner's login of either system is never among them.
 */
import { constants, createPrivateKey, createPublicKey, generateKeyPairSync, privateDecrypt } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"

const contractOf = (name) => JSON.parse(readFileSync(new URL(`./examples/${name}/contract.json`, import.meta.url), "utf8"))
const basic = (name, password) => `Basic ${Buffer.from(`${name}:${password}`).toString("base64")}`

export const SYSTEMS = [
  {
    id: "lender", name: "Customers and loans", contract: "fineract",
    about: "It lends money to small businesses: pay later for what they buy in a partner's webshop, and loans for vans. It decides who gets how much, pays out, and sees that it is paid back.",
    where: "https://lender.transformaitive.com", api: "/fineract-provider/api/v1", more: { "fineract-platform-tenantid": "default" },
    says: "A made-up lender on Apache Fineract",
    logins: {
      officer: { label: "The loan officer", about: "an employee of Example Lending who talks with customers, takes loan requests and books repayments" },
      manager: { label: "The credit manager", about: "an employee of Example Lending who may approve, pay out, refuse and write off loans" },
      shop: { label: "The partner shop", about: "the login of an outside webshop, whose customers may pay later. It asks for loans for them" },
    },
  },
  {
    id: "courier", name: "Vehicles and deliveries", contract: "traccar",
    about: "It follows the vans and trucks of a courier company: where they are, which trips they made, who drives them, and who may see that.",
    where: "https://traccar.transformaitive.com", api: "/api", more: {},
    says: "A made-up courier company on Traccar",
    logins: {
      planner: { label: "The planner", about: "an employee of the courier company who plans the vehicles and drivers, and may add vehicles" },
      driver: { label: "The driver of Van 1", about: "a driver, who sees only Van 1" },
      customer: { label: "A customer", about: "a customer of the courier company who may follow Truck 1, and only look" },
    },
  },
]

/** This server's pair of keys, made at the first use and kept in a file only this server reads. */
export function makeKeys({ file }) {
  let secret = null
  const mine = () => {
    if (secret) return secret
    if (existsSync(file)) return (secret = createPrivateKey(readFileSync(file, "utf8")))
    const made = generateKeyPairSync("rsa", { modulusLength: 3072 }).privateKey
    // A key that cannot be kept is not given out: after a restart nothing would open what was locked with it.
    writeFileSync(file, made.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 })
    return (secret = made)
  }
  /** What one lock holds, or null when it was made for another key. */
  const openOne = (lock) => {
    try { return JSON.parse(privateDecrypt({ key: mine(), padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, Buffer.from(lock, "base64")).toString("utf8")) } catch { return null }
  }
  return {
    openOne,
    open: () => createPublicKey(mine()).export({ type: "spki", format: "pem" }),
    /** Opens the lines of an example server: a name and a locked login on each. A line for another key is left out. */
    unlock(text) {
      const out = {}
      for (const line of String(text).split("\n")) {
        const m = /^([a-z]+) ([A-Za-z0-9+/=]{100,1000})$/.exec(line.trim())
        if (!m) continue
        const l = openOne(m[2])
        if (typeof l?.name === "string" && typeof l.password === "string") out[m[1]] = { name: l.name, password: l.password }
      }
      return out
    },
  }
}

// ---- Reading Fineract's answers --------------------------------------------------------------------------

const NOISE = /Options$|^(timeline|daysIn|charge|.*Strategy|isTopup|lastClosed|.*Accounted|accountingRule|.*Recalc.*|.*Capitaliz.*|.*[bB]uyDown.*|.*Delinquency.*)/
const isDate = (v) => v.length === 3 && v.every(Number.isInteger) && v[0] > 1999 && v[0] < 2200 && v[1] >= 1 && v[1] <= 12 && v[2] >= 1 && v[2] <= 31
/** Fineract writes a choice as {id, code, value}, a date as [2026,12,27], and every setting that is off. Shown as the word, the date, and without what is off. */
export function plainFineract(v) {
  if (Array.isArray(v)) return isDate(v) ? v.map((x) => String(x).padStart(2, "0")).join("-") : v.map(plainFineract)
  if (!v || typeof v !== "object") return v
  if (typeof v.value === "string" && "code" in v) return v.value
  if (v.code && v.displaySymbol) return v.code
  return Object.fromEntries(Object.entries(v).filter(([k, x]) => x !== false && (k === "charges" || !NOISE.test(k))).map(([k, x]) => [k, plainFineract(x)]))
}
/** How the answers of a system are read, by the name in its contract file (`answers`). */
export const READERS = {
  fineract: (json, ok) => (ok ? plainFineract(json) : { message: (json?.errors ?? []).map((e) => e.defaultUserMessage).filter(Boolean).join("; ") || json?.defaultUserMessage || json?.developerMessage || json?.error || "refused" }),
}

// ---- For the explorer -------------------------------------------------------------------------------------

/**
 * What a look at one of the systems needs. The logins are fetched at the start of each look, so one that was renewed is
 * the new one, and none is kept here.
 * @param goOn throws while a person has stopped all agents; asked before every call
 */
export async function lookAt(id, { keys, goOn = () => {}, fetchFn = fetch, systems = SYSTEMS } = {}) {
  const s = systems.find((x) => x.id === id)
  if (!s) throw new Error("there is no such system")
  goOn()
  let text = ""
  try {
    const r = await fetchFn(`${s.where}/_explorer.txt`, { signal: AbortSignal.timeout(10000), redirect: "error" })
    if (r.ok) text = await r.text()
  } catch { throw new Error(`${s.where.replace("https://", "")} could not be reached`) }
  const given = keys.unlock(text)
  const logins = Object.fromEntries(Object.entries(s.logins).filter(([name]) => given[name]).map(([name, l]) => [name, { ...l, headers: async () => { goOn(); return { ...s.more, authorization: basic(given[name].name, given[name].password) } } }]))
  if (!Object.keys(logins).length) throw new Error(`${s.where.replace("https://", "")} has not handed over its test logins`)
  const contract = contractOf(s.contract)
  return { api: s.where + s.api, contract, logins, read: READERS[contract.answers], tidy: true }
}
