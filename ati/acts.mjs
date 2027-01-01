/**
 * What was done here, one line for each act: which agent did it, for whom, with whose access, and who said yes.
 *
 * An act changes something, or takes something out of the shop: a call carried out, a ticket written, a rule
 * confirmed, the agents stopped. A request that ended in an answer or a refusal is in the log of requests.
 * No line holds what was asked, only the reference that leads to it.
 *
 * Every line is kept here and copied to AWS within a minute, through the ticket relay, which can add to its log and
 * cannot change or remove a line. This server has no other way to that log, so what was done stays readable when
 * somebody changes the file here. The QA agent is a process of its own: it adds to the same file, and only the server
 * sends. What could not be sent stays here and goes later; after a cut a line can arrive twice, never not at all.
 */
import { appendFileSync, closeSync, existsSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs"
import { hostname } from "node:os"

/** Everybody who can act, with the name in the log. A new agent gets its line here; another name is refused. */
export const AGENTS = {
  service: "Promotions & Pricing agent",
  asker: "The asker's own agent",
  developer: "Developer agent",
  opportunity: "Opportunity agent",
  qa: "QA agent",
  explorer: "Service explorer",
  workshop: "Workshop agent",
  customer: "A made-up customer",
  genesis: "Genesis agent",
  sales: "Wholesaler's sales agent",
  code: "Harbour's own code, no agent",
  person: "A person",
}
/** Names that are gone, for the lines that were kept under them. Nobody acts under these. */
const GONE = { assessor: "Assessing agent (until 31 December 2026)" }
const FILE = () => process.env.ACTS_FILE || new URL("./acts.jsonl", import.meta.url).pathname
const clip = (v, n) => { const t = String(v ?? "").replace(/[\s\u0000-\u001f\u007f]+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t }

/** Who said yes, in words: a name where one is known, and always how it came in. */
export const yesOf = (c) => (!c ? null : c.who ? `${c.who}, ${c.how}` : c.how)
/** How a choice about an open question came in (triage.choose passes it on). A mail proves the mailbox, not the person. */
export const answered = (who) => (who?.via === "teams" ? { who: who.by, how: "in Teams" } : { how: who?.how ?? "through the link in the mail to the team" })

/** One act as the line that goes to AWS. The relay keeps 300 characters, so each part has its own room. */
export function lineOf(a, host = hostname()) {
  const own = a.for && a.access && a.for.startsWith(a.access)
  return [`ACT ${String(a.at).slice(0, 19)}Z ${clip(host, 15)}`, AGENTS[a.agent] ?? GONE[a.agent] ?? "?", `${clip(a.did, 66)}${a.ok === false ? " (failed)" : ""}`,
    a.for && `for ${clip(a.for, own ? 58 : 40)}`, a.access && (own ? "their own access" : `access ${clip(a.access, 28)}`), a.confirmed && `yes: ${clip(yesOf(a.confirmed), 42)}`, a.ref && clip(a.ref, 12)].filter(Boolean).join(" | ")
}

/**
 * send   puts at most 50 lines in the log on AWS and resolves to true when they are there; without it nothing is sent
 *        (the QA agent)
 */
export function makeActs({ file = FILE(), send = null, every = Number(process.env.ACTS_EVERY) || 60e3, now = () => new Date(), log = console.error } = {}) {
  const mark = `${file}.sent`
  let busy = false, said = false, taken = false
  const size = () => (existsSync(file) ? statSync(file).size : 0)
  const from = () => { let n = 0; try { n = Number(readFileSync(mark, "utf8")) || 0 } catch { /* nothing was sent yet */ } return n > size() ? 0 : n }

  /** Never throws for the work it is about: that was done already. A name that is not on the list is a mistake in the code. */
  function add({ agent, did, for: asker, access, ref, confirmed, ok }) {
    if (!Object.hasOwn(AGENTS, agent)) throw new Error(`no agent is called "${agent}" in acts.mjs`)
    const line = {
      at: now().toISOString(), agent, did: clip(did, 160), ...(asker ? { for: clip(asker, 90) } : {}), ...(access ? { access: clip(access, 60) } : {}), ...(ref ? { ref: clip(ref, 12) } : {}),
      ...(confirmed ? { confirmed: { ...(confirmed.who ? { who: clip(confirmed.who, 60) } : {}), how: clip(confirmed.how, 80) } } : {}), ...(ok === false ? { ok: false } : {}),
    }
    try { appendFileSync(file, `${JSON.stringify(line)}\n`) } catch (error) { log(`An act could not be kept: ${clip(error.message, 100)}. ${lineOf(line)}`) }
    return line
  }

  /** Sends what is not on AWS yet, 50 lines at a time. Resolves to how many went. */
  async function flush() {
    if (!send || busy) return 0
    busy = true
    let went = 0
    try {
      for (let at = from(), end = size(); at < end;) {
        const buffer = Buffer.alloc(Math.min(end - at, 65536)), fd = openSync(file, "r")
        let got
        try { got = readSync(fd, buffer, 0, buffer.length, at) } finally { closeSync(fd) }
        // Whole lines only: the last one can still be on its way into the file.
        const lines = [], bytes = buffer.subarray(0, got)
        let next = 0
        for (let i; lines.length < 50 && (i = bytes.indexOf(10, next)) >= 0; next = i + 1) lines.push(bytes.subarray(next, i).toString("utf8"))
        if (!next) break
        const out = lines.filter(Boolean).map((l) => { try { return lineOf(JSON.parse(l)) } catch { return `ACT a line that cannot be read: ${clip(l, 200)}` } })
        if (out.length && !(await Promise.resolve(send(out)).catch(() => false))) { if (!said) log("The copy of the acts on AWS is behind: the relay did not take it. It is tried again."); said = true; taken = false; break }
        said = false; taken = true; at += next; went += out.length
        writeFileSync(mark, String(at))
      }
    } catch (error) { if (!said) log(`The copy of the acts could not be made: ${clip(error.message, 100)}`); said = true } finally { busy = false }
    return went
  }
  if (send) setInterval(() => flush(), every).unref?.()

  const all = () => { try { return readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) } catch { return [] } }
  return { add, flush, /** Whether the log on AWS took the last lines: a guest copy has no way in there. */ copied: () => taken, behind: () => size() - from(), last: (n) => all().slice(-n).reverse() }
}

/** An act for the control room. Without `names` it says how the yes came in, not whose it was. */
export const shownAct = (a, { names = false } = {}) => ({ at: a.at, agent: AGENTS[a.agent] ?? GONE[a.agent] ?? a.agent, did: a.did, for: a.for ?? null, access: a.access ?? null, ref: a.ref ?? null, yes: yesOf(names ? a.confirmed : a.confirmed && { how: a.confirmed.how }), ok: a.ok !== false })
