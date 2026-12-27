/**
 * Who may do what, for people who sign in with an account (microsoft.mjs).
 *
 *   super admin   One account, recognised by its fingerprint in ontology/super-admin.sha256. No screen gives this
 *                 role: it changes with a pull request. Names admins, switches the mail link, looks as another role.
 *   admin         Everything in every service and the cockpit; gives and takes the roles below. May choose and
 *                 approve the same rule, and the record then says that one person did both.
 *   member        Chooses and approves rules for the services named, never their own choice.
 *   reader        Looks.
 *   (none)        Signed in, but nobody gave a role yet: sees nothing that needs one.
 *
 * Kept: a fingerprint of the account number, the name Microsoft gives, the role, and who gave it. No mail address.
 * A name is given once: a second account with a name that is taken gets a number behind it, because a rule keeps
 * the name of who chose it.
 */
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync, existsSync } from "node:fs"

export const fingerprint = (v) => createHash("sha256").update(String(v)).digest("hex")
export const ROLES = { admin: "Admin", member: "Team member", reader: "Reader" }
const tidy = (v) => String(v ?? "").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60)
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase()

export function makeAccounts({ file, superAdmin = "", services = {}, now = () => new Date(), max = 200 } = {}) {
  const chief = /^[0-9a-f]{64}$/.test(superAdmin) ? superAdmin : null
  let kept = { accounts: [], log: [], mail: true }
  try { if (file && existsSync(file)) kept = { ...kept, ...JSON.parse(readFileSync(file, "utf8")) } } catch { /* start empty: nobody has a role but the super admin */ }
  if (!Array.isArray(kept.accounts)) kept.accounts = []
  if (!Array.isArray(kept.log)) kept.log = []
  const at = () => now().toISOString()
  const save = (next) => { if (file) writeFileSync(file, JSON.stringify(next, null, 1)); kept = next }
  const roleOf = (a) => (a.id === chief ? "super" : ROLES[a.role] ? a.role : null)
  const shown = (a) => ({ id: a.id, name: a.name, role: roleOf(a), services: roleOf(a) === "member" ? (a.services ?? []).filter((s) => services[s]) : [], since: a.since })
  const line = (by, what) => [...kept.log, { at: at(), by: by.name, what }].slice(-100)
  const wrong = (status, message) => ({ status, message })

  /** Whether `by` may change this account to this role. A reason when not. */
  function stops(by, a, role) {
    if (!by?.admin) return "Only an admin can give or take a role."
    if (a.id === chief) return "The super admin cannot be changed here."
    if ((role === "admin" || a.role === "admin") && !by.super) return "Only the super admin can name or remove an admin."
    return null
  }

  return {
    /** An account that signed in just now. Kept the first time, so that a role can be given to it. */
    seen({ account, name }) {
      const id = fingerprint(account)
      const had = kept.accounts.find((a) => a.id === id)
      if (had) return shown(had)
      const wanted = tidy(name) || "Someone without a name"
      let free = wanted
      for (let n = 2; kept.accounts.some((a) => same(a.name, free)); n++) free = `${wanted} (${n})`
      const a = { id, name: free, role: null, services: [], since: at() }
      // A full list drops the oldest account that nobody gave a role.
      let list = kept.accounts
      if (list.length >= max) { const drop = list.find((x) => !roleOf(x)); list = list.filter((x) => x !== drop) }
      save({ ...kept, accounts: [...list, a] })
      return shown(a)
    },
    get: (id) => { const a = kept.accounts.find((x) => x.id === id); return a ? shown(a) : null },
    byName: (name) => { const a = kept.accounts.find((x) => same(x.name, tidy(name))); return a ? shown(a) : null },
    all: () => kept.accounts.map(shown),
    log: () => [...kept.log].reverse(),
    mail: () => kept.mail !== false,

    /** Gives a role, changes it, or takes it away (role null). Resolves to { status, message }. */
    give(by, id, { role = null, services: wanted = [] } = {}) {
      const a = kept.accounts.find((x) => x.id === id)
      if (!a) return wrong(404, "Nobody is known under this number. The person signs in once first.")
      if (role !== null && !Object.hasOwn(ROLES, role)) return wrong(400, "Choose one of the roles.")
      const no = stops(by, a, role)
      if (no) return wrong(403, no)
      const list = role === "member" && Array.isArray(wanted) ? [...new Set(wanted)].filter((s) => Object.hasOwn(services, s)) : []
      if (role === "member" && !list.length) return wrong(400, "Choose at least one service for a team member.")
      const what = role ? `${a.name}: ${ROLES[role]}${list.length ? ` for ${list.map((s) => services[s]).join(", ")}` : ""}` : `${a.name}: no role any more`
      try { save({ ...kept, accounts: kept.accounts.map((x) => (x === a ? { ...a, role, services: list } : x)), log: line(by, what) }) }
      catch { return wrong(500, "The change could not be kept on this server, so nothing changed.") }
      return { status: 200, message: role ? `${a.name} is now ${ROLES[role].toLowerCase()}${list.length ? ` for ${list.map((s) => services[s]).join(", ")}` : ""}. It counts at once.` : `${a.name} has no role any more. It counts at once.` }
    },
    /** Names somebody who signs in by mail, or removes that name (people.mjs). Naming an admin is for the super admin. */
    named(by, { people, name, services: wanted, remove = false }) {
      if (!by?.admin) return wrong(403, "Only an admin can add or remove a person.")
      const list = Array.isArray(wanted) ? [...new Set(wanted)].filter((s) => Object.hasOwn(services, s)) : []
      const everything = (own) => Object.keys(services).every((s) => own.includes(s))
      const had = people.services(name)
      if (!by.super && (everything(had) || (!remove && everything([...had, ...list])))) return wrong(403, "Someone named for everything is an admin. Only the super admin can name or remove an admin.")
      if (!remove && kept.accounts.some((a) => same(a.name, tidy(name)))) return wrong(409, "Somebody of this name signed in with Microsoft. Give that account its role above.")
      if (!remove && !list.length) return wrong(400, "Choose at least one service.")
      const r = remove ? people.remove(name) : people.add(list, name)
      if (r.status === 200) try { save({ ...kept, log: line(by, remove ? `${r.name}: may not sign in by mail any more` : `${r.name}: signs in by mail for ${list.map((s) => services[s]).join(", ")}`) }) } catch { /* the name itself is kept; only this line is not */ }
      return r
    },
    /** Switches signing in by mail on or off. */
    setMail(by, on) {
      if (!by?.super) return wrong(403, "Only the super admin can switch the mail link on or off.")
      try { save({ ...kept, mail: !!on, log: line(by, `the mail link: ${on ? "on" : "off"}`) }) } catch { return wrong(500, "The change could not be kept on this server, so nothing changed.") }
      return { status: 200, message: on ? "Signing in by mail is on." : "Signing in by mail is off, and everyone who was signed in that way is signed out." }
    },
  }
}

/**
 * Who a browser's key is, whatever way that person came in. One answer for every page and every button:
 * { name, service, services, role, admin, super, both, as } or null. Asked for one service, it answers only for a
 * person who has that service.
 *
 *   by account   What the role says, from this moment: a role that is taken away counts at the next click.
 *   by mail      Who that name is, but never the super admin: the mail goes to a mailbox more people may read. The name
 *                is an account's with a role, or one an admin added (people.mjs); named for everything means admin.
 */
export function makeWho({ people, signIn, accounts, all }) {
  const person = (name, role, own = [], more = {}) => {
    const admin = role === "super" || role === "admin"
    return { name, role, services: admin ? [...all] : own, admin, super: role === "super", both: admin, as: null, ...more }
  }
  function known(key) {
    const s = signIn.session(key)
    if (s?.account) {
      const a = accounts.get(s.account)
      if (!a) return null
      if (a.role === "super" && s.as) return person(a.name, s.as.role, s.as.role === "member" ? s.as.services : [], { as: s.as, real: "super" })
      return person(a.name, a.role, a.services)
    }
    if (s && !accounts.mail()) return null
    const a = s && accounts.byName(s.name)
    if (a?.role) return person(a.name, a.role === "super" ? "admin" : a.role, a.services)
    const old = people.who(key)
    return old && person(old.name, all.every((x) => old.services.includes(x)) ? "admin" : "member", old.services)
  }
  return (key, service = null) => {
    const p = known(key)
    if (!p || (service && !p.services.includes(service))) return null
    return { ...p, service: service ?? p.services[0] ?? null }
  }
}
