/**
 * Named people per service.
 *
 * A rule is going to need two people: one who chooses it and a colleague who reviews it. That only means
 * something when the system knows who is who. So a service has named people, and each of them has an own
 * link to the rules desk.
 *
 *   adding     Whoever holds the team's key adds a person by name. The answer holds that person's own link,
 *              once. It is not kept here and cannot be shown again.
 *   being      The link carries a key. Whoever opens it is that person on that device.
 *   removing   Whoever holds the team's key removes a person. Their link stops working at once.
 *
 * Only a name is kept, with the fingerprint of the key. No address and no password: a person who loses the
 * link asks for a sign-in link by mail (sign-in.mjs), or is removed and added again.
 */
import { createHash, randomBytes } from "node:crypto"
import { readFileSync, writeFileSync, existsSync } from "node:fs"

const fingerprint = (key) => createHash("sha256").update(String(key)).digest("hex")
const KEY = /^[A-Za-z0-9_-]{24,80}$/
// A name as people write it: it starts with a letter, and holds letters, digits, spaces and a few marks.
const NAME = /^\p{L}[\p{L}\p{N} .,'()-]{0,39}$/u
const same = (a, b) => a.toLowerCase() === b.toLowerCase()

export function makePeople({ file, now = () => new Date(), newKey = () => randomBytes(24).toString("base64url"), max = 12, session = () => null } = {}) {
  let all = []
  try { if (file && existsSync(file)) all = JSON.parse(readFileSync(file, "utf8")) } catch { all = [] }
  if (!Array.isArray(all)) all = []
  all = all.filter((p) => p && typeof p.name === "string" && typeof p.service === "string" && typeof p.key_sha256 === "string")
  const save = (next) => { if (file) writeFileSync(file, JSON.stringify(next, null, 1)); all = next }

  return {
    /** The people of a service, by name, in the order they were added. Never a key. */
    names: (service) => all.filter((p) => p.service === service).map((p) => ({ name: p.name, since: p.added_at })),

    /** Adds a person. Resolves to { status, message } and, when it worked, the person's key: the only time it is known. */
    add(service, name, { link = null } = {}) {
      const clean = String(name ?? "").replace(/\s+/g, " ").trim()
      if (!NAME.test(clean)) return { status: 400, message: "Give a name of at most 40 characters that starts with a letter." }
      const mine = all.filter((p) => p.service === service)
      const twin = mine.find((p) => same(p.name, clean))
      if (twin) return { status: 409, message: `${twin.name} is already named here. Remove that name first to give it a new link.` }
      if (mine.length >= max) return { status: 409, message: `A service has at most ${max} named people.` }
      // A person who is signed in already keeps that one link: it then counts for this service too.
      const known = typeof link === "string" && KEY.test(link) && all.some((p) => p.key_sha256 === fingerprint(link))
      const key = known ? link : newKey()
      try { save([...all, { service, name: clean, key_sha256: fingerprint(key), added_at: now().toISOString() }]) }
      catch { return { status: 500, message: "The name could not be kept on this server, so nobody was added." } }
      return { status: 200, message: `${clean} is added.`, name: clean, key }
    },

    /** Removes a person. Their link stops working at once. */
    remove(service, name) {
      const clean = String(name ?? "").replace(/\s+/g, " ").trim()
      const found = all.find((p) => p.service === service && same(p.name, clean))
      if (!found) return { status: 404, message: "Nobody with that name is named here." }
      try { save(all.filter((p) => p !== found)) }
      catch { return { status: 500, message: "The change could not be kept on this server, so nobody was removed." } }
      return { status: 200, message: `${found.name} is removed. That link no longer works.`, name: found.name }
    },

    /**
     * The owner: one person named in every service given, under one link. Asked again, the owner gets a new
     * link and the earlier one stops working. For as long as there is no proper login, this is how the owner
     * always gets in: with the team key, on any device.
     */
    owner(services, name) {
      const clean = String(name ?? "").replace(/\s+/g, " ").trim()
      if (clean.length < 2 || clean.length > 40 || !/^[\p{L}\p{N} .'-]+$/u.test(clean)) return { status: 400, message: "Write the name as it should be shown: letters, digits and spaces, at most 40." }
      const key = newKey()
      const kept = all.filter((p) => !(services.includes(p.service) && same(p.name, clean)))
      try { save([...kept, ...services.map((service) => ({ service, name: clean, key_sha256: fingerprint(key), added_at: now().toISOString() }))]) }
      catch { return { status: 500, message: "The change could not be kept on this server." } }
      return { status: 200, message: `${clean} is signed in for every service and for the cockpit.`, name: clean, key }
    },

    /** A name as it was written when the person was named. */
    proper: (name) => all.find((p) => same(p.name, String(name ?? "")))?.name ?? name,

    /** Whether somebody of this name is named in any service. */
    knows: (name) => all.some((p) => same(p.name, String(name ?? "").replace(/\s+/g, " ").trim())),

    /** Who a key belongs to: { name, service }, or null. */
    who(key, service = null) {
      if (typeof key !== "string" || !KEY.test(key)) return null
      const print = fingerprint(key)
      // One link can count for several services: asked for one service, the person of that service answers.
      let mine = all.filter((p) => p.key_sha256 === print)
      // A browser signed in by mail (sign-in.mjs) is the person of that name, in each service the name is named.
      if (!mine.length) { const name = session(key); if (name) mine = all.filter((p) => same(p.name, name)) }
      const found = (service && mine.find((p) => p.service === service)) || (service ? null : mine[0])
      return found ? { name: found.name, service: found.service, services: mine.map((p) => p.service) } : null
    },
  }
}
