/**
 * The people who sign in by mail, by name, with the services they answer for.
 *
 * Someone with a Microsoft work account stands in accounts.mjs. This is for a colleague or a workshop guest without
 * one: an admin adds the name on "People and roles" (/ati/people), and that person signs in with a one-time link by
 * mail (sign-in.mjs). Somebody named for every service and the cockpit counts as an admin.
 *
 * Only a name is kept: no address, no password and no key. The own links of before 27 December 2026, and the team key
 * that made them, are gone; the names that were added then still count.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs"

// A name as people write it: it starts with a letter, and holds letters, digits, spaces and a few marks.
const NAME = /^\p{L}[\p{L}\p{N} .,'()-]{0,39}$/u
const tidy = (name) => String(name ?? "").replace(/\s+/g, " ").trim()
const same = (a, b) => tidy(a).toLowerCase() === tidy(b).toLowerCase()

export function makePeople({ file, now = () => new Date(), max = 12, session = () => null } = {}) {
  let all = []
  try { if (file && existsSync(file)) all = JSON.parse(readFileSync(file, "utf8")) } catch { all = [] }
  if (!Array.isArray(all)) all = []
  // What was kept of an own link is left behind here, and is gone from the file at the next change.
  all = all.filter((p) => p && typeof p.name === "string" && typeof p.service === "string").map(({ service, name, added_at }) => ({ service, name, added_at }))
  const save = (next) => { if (file) writeFileSync(file, JSON.stringify(next, null, 1)); all = next }
  const of = (name) => all.filter((p) => same(p.name, name))

  return {
    /** The people of a service, by name, in the order they were added. */
    names: (service) => all.filter((p) => p.service === service).map((p) => ({ name: p.name, since: p.added_at })),

    /** Everybody, each once: { name, services, since }. */
    everyone: () => [...new Set(all.map((p) => p.name.toLowerCase()))].map((n) => { const mine = of(n); return { name: mine[0].name, services: mine.map((p) => p.service), since: mine[0].added_at } }),

    /** The services a name answers for. */
    services: (name) => of(name).map((p) => p.service),

    /** Adds a person for these services; a name that is known already gets them as well. */
    add(services, name) {
      const clean = tidy(name)
      if (!NAME.test(clean)) return { status: 400, message: "Give a name of at most 40 characters that starts with a letter." }
      const known = of(clean)[0]?.name ?? clean
      const fresh = [...new Set([services].flat())].filter((s) => !of(clean).some((p) => p.service === s))
      if (!fresh.length) return { status: 409, message: of(clean).length ? `${known} is already named for this.` : "Choose at least one service." }
      if (fresh.some((s) => all.filter((p) => p.service === s).length >= max)) return { status: 409, message: `A service has at most ${max} named people.` }
      try { save([...all, ...fresh.map((service) => ({ service, name: known, added_at: now().toISOString() }))]) }
      catch { return { status: 500, message: "The name could not be kept on this server, so nobody was added." } }
      return { status: 200, message: `${known} is added and can sign in by mail.`, name: known }
    },

    /** Removes a person everywhere. A browser signed in by that name has no rights from the next click. */
    remove(name) {
      const found = of(name)[0]
      if (!found) return { status: 404, message: "Nobody with that name is named here." }
      try { save(all.filter((p) => !same(p.name, name))) }
      catch { return { status: 500, message: "The change could not be kept on this server, so nobody was removed." } }
      return { status: 200, message: `${found.name} is removed. It counts at once.`, name: found.name }
    },

    /** A name as it was written when the person was named. */
    proper: (name) => of(name)[0]?.name ?? name,

    /** Whether somebody of this name is named in any service. */
    knows: (name) => of(name).length > 0,

    /** Who a browser signed in by mail is: { name, service, services }, or null. Asked for one service, only its person. */
    who(key, service = null) {
      const name = session(key)
      const mine = name ? of(name) : []
      const found = service ? mine.find((p) => p.service === service) : mine[0]
      return found ? { name: found.name, service: found.service, services: mine.map((p) => p.service) } : null
    },
  }
}
