/**
 * Links for people outside, to talk with the agent that asks about a job (Martijn, 2 Jan 2027: 167 a and 171 y).
 *
 * Ten links in all, one for each person, made by an admin who sends it on. The server sends nothing and asks no name.
 * Closed until two things are true: the line on the privacy page is live (ontology/talk-links.json), and the super
 * admin had a conversation up to its summary.
 *
 * Kept of a link: its number, its dates, whether it was used, and a fingerprint. The link itself is shown once.
 * With the same link the person can take their summary back. After 360 days a summary and its link remove themselves.
 */
import { createHash, randomBytes } from "node:crypto"
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs"

export const LINKS = { people: 10, days: 14, kept: 360, starts: 6 }
const DAY = 864e5
const print = (key) => createHash("sha256").update(`talk:${key}`).digest("hex")
const no = (status, message) => ({ status, message })

/** `live()` the address of the privacy line or "", `jobs()` the open jobs, `forget(job, id)` removes a summary everywhere. */
export function makeTalkLinks({ file, live, jobs, forget, base = "", log = () => {}, now = () => new Date() }) {
  let state = { made: 0, tried: null, links: [] }, unreadable = false
  try { if (existsSync(file)) { const s = JSON.parse(readFileSync(file, "utf8")); if (!Array.isArray(s.links)) throw new Error("no links in it"); state = { ...state, ...s } } } catch { unreadable = true; log("The file with the links for conversations cannot be read, so they are closed.") }
  const save = () => { try { writeFileSync(`${file}.new`, JSON.stringify(state, null, 1), { mode: 0o600 }); renameSync(`${file}.new`, file); return true } catch (error) { log(`The links for conversations could not be kept: ${String(error.message).slice(0, 100)}`); return false } }
  const t = () => now().getTime(), at = () => now().toISOString()
  const over = (l) => !l.kept && t() - Date.parse(l.made) >= LINKS.days * DAY
  const waits = () => [...(unreadable ? ["the file with the links can be read again"] : []), ...(live() ? [] : ["the line on the privacy page is live"]), ...(state.tried ? [] : ["Martijn had a conversation himself, up to the summary"])]
  const isOpen = () => !waits().length
  const byKey = (key) => (typeof key === "string" && key.length >= 20 && key.length <= 80 ? state.links.find((l) => l.print === print(key)) ?? null : null)
  const GONE = "This link does not work any more. Ask the person who sent it to you for a new one."
  /** A change that could not be kept is undone here too, so what people see is what is on the disk. */
  const change = (f) => { const was = structuredClone(state); f(); if (save()) return true; state = was; return false }

  return {
    isOpen, waits,
    /** For the page of the job: no fingerprints. A link that ran out unused makes room again. */
    view: (job) => ({ open: isOpen(), waits: waits(), left: LINKS.people - state.links.filter((l) => !over(l)).length, links: state.links.filter((l) => l.job === job).map((l) => ({ id: l.id, n: l.n, made: l.made, state: l.kept ? "kept" : over(l) ? "over" : l.starts ? "started" : "new" })) }),
    /** The super admin reached the summary of a conversation the agent held. */
    tried(person) {
      if (!person?.super || state.tried || unreadable) return
      if (change(() => { state.tried = at() })) log("The interview was tried up to its summary by the super admin.")
    },
    make(job, person) {
      if (!person?.admin) return no(403, "Only an admin can make a link.")
      if (!isOpen()) return no(409, `Links are closed until ${waits().join(", and ")}.`)
      if (!Object.hasOwn(jobs(), job) || !jobs()[job].plan) return no(404, "This job is not open, or its interview plan is still being drafted.")
      if (state.links.filter((l) => !over(l)).length >= LINKS.people) return no(409, `There are ${LINKS.people} links, and that is the most. Take one back that was not used.`)
      const key = randomBytes(24).toString("base64url")
      const l = { n: state.made + 1, job, made: at(), print: print(key), starts: 0 }
      l.id = `l-${l.print.slice(0, 10)}`
      if (!change(() => { state.made++; state.links = [...state.links.filter((x) => !over(x)), l] })) return no(500, "The link could not be kept on this server, so there is none.")
      return { status: 200, url: `${base}/ati/talk#${key}`, message: `This is link ${l.n}, for one person. It is shown only now, so copy it. It works for ${LINKS.days} days.` }
    },
    /** An admin takes back a link nobody used to the end. A summary is for the person who told it, and for who steers the job. */
    withdraw(id, person) {
      if (!person?.admin) return no(403, "Only an admin can take a link back.")
      const l = state.links.find((x) => x.id === id)
      if (!l) return no(404, "That link is gone already.")
      if (l.kept) return no(409, "This person's summary is kept. Only they can take it back, with their link.")
      return change(() => { state.links = state.links.filter((x) => x !== l) }) ? { status: 200, message: `Link ${l.n} does not work any more.` } : no(500, "That could not be kept on this server.")
    },
    /** What somebody with a link finds. */
    look(key) {
      const l = byKey(key)
      if (l?.kept) return { status: 200, state: "kept", message: "" }
      if (!l || over(l)) return no(404, GONE)
      if (!isOpen()) return no(409, "Conversations are closed for the moment. Please try again later.")
      const j = jobs()[l.job]
      return j?.plan ? { status: 200, state: "new", topic: j.plan.topic, message: "" } : no(409, "This subject is closed in the meantime. Thank you for wanting to help.")
    },
    /** The person behind a link, as interviews.mjs knows them, or null. */
    guest(key) { const l = byKey(key); return l && !l.kept && !over(l) && isOpen() ? { name: `link ${l.id}`, guest: l.id, job: l.job } : null },
    /** Before a conversation starts: a restart of the server loses one, so a link starts more than once, but not without end. */
    begins(id) {
      const l = state.links.find((x) => x.id === id)
      if (!l || l.starts >= LINKS.starts) return no(429, "This link was started too many times. Ask for a new one.")
      return change(() => { state.links.find((x) => x.id === id).starts++ }) ? null : no(500, "It could not start just now. Try again in a moment.")
    },
    /** The summary this person agreed to is kept with the job. Where that cannot be written down, the summary goes again. */
    keeps(id, evidence) {
      if (change(() => { Object.assign(state.links.find((x) => x.id === id), { kept: at(), evidence }) })) return true
      const l = state.links.find((x) => x.id === id)
      if (l) forget(l.job, evidence)
      return false
    },
    takeBack(key) {
      const l = byKey(key)
      if (!l?.kept) return no(404, "There is nothing kept with this link.")
      if (!forget(l.job, l.evidence)) return no(500, "It could not be removed just now. Try again in a moment.")
      // The place stays used: it was one of the ten people.
      change(() => { const x = state.links.find((y) => y.id === l.id); x.print = "taken back"; delete x.evidence })
      return { status: 200, message: "Your summary is removed. This link does not work any more." }
    },
    /** What is 360 days old removes itself. */
    tidy() {
      for (const l of state.links.filter((x) => x.kept && t() - Date.parse(x.kept) >= LINKS.kept * DAY)) if (!l.evidence || forget(l.job, l.evidence)) change(() => { state.links = state.links.filter((x) => x.id !== l.id) })
    },
  }
}
