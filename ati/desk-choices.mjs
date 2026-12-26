/**
 * Choosing a rule takes two people.
 *
 * A question to the team can become one of two rules. One named person chooses; the choice is then in review.
 * A second named person approves it or sends it back with a remark. Only an approved choice is in force.
 * Nobody approves their own choice, except an admin (accounts.mjs): the record then says that one person did both
 * (Martijn, 26 Dec 2026). Who chose, who reviewed and when are kept with it.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs"

const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n)
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase()

export function makeChoices({ file, now = () => new Date() } = {}) {
  let all = {}
  try { if (file && existsSync(file)) all = JSON.parse(readFileSync(file, "utf8")) } catch { all = {} }
  if (!all || typeof all !== "object" || Array.isArray(all)) all = {}
  const save = (next) => { if (file) writeFileSync(file, JSON.stringify(next, null, 1)); all = next }

  return {
    get: (id) => all[id] ?? null,
    all: () => ({ ...all }),

    /** A named person chooses yes or no for a question. Resolves to { status, message }. */
    choose(question, value, person) {
      if (!person) return { status: 403, message: "Only a named person of this service can choose. Open your own link first." }
      if (!question) return { status: 404, message: "This decision is not open any more." }
      if (!["yes", "no"].includes(value)) return { status: 400, message: "Choose one of the two rules." }
      const had = all[question.id]
      if (had?.state === "in review") return { status: 409, message: `${had.chosen_by} already chose. It waits for a colleague's review.` }
      if (had?.state === "in force") return { status: 409, message: "This is already in force." }
      const choice = { id: question.id, value, statement: clip(value === "yes" ? question.if_yes : question.if_no, 400), state: "in review", chosen_by: person.name, chosen_at: now().toISOString() }
      try { save({ ...all, [question.id]: choice }) } catch { return { status: 500, message: "The choice could not be kept on this server, so nothing was chosen." } }
      return { status: 200, message: "Chosen. It now waits for a colleague's review.", choice }
    },

    /** A second named person approves or sends back. On "approve" the caller puts the rule in force and then calls done(). */
    review(id, action, remark, person) {
      if (!person) return { status: 403, message: "Only a named person of this service can review. Open your own link first." }
      const had = all[id]
      if (!had || had.state !== "in review") return { status: 409, message: "Nothing waits for a review here." }
      if (same(had.chosen_by, person.name) && !person.both) return { status: 403, message: "You chose this rule yourself. A colleague has to review it." }
      if (action === "approve") return { status: 200, choice: had }
      if (action !== "back") return { status: 400, message: "Approve it, or send it back." }
      const why = clip(remark, 300)
      if (!why) return { status: 400, message: "Write a remark first, so that your colleague knows why it comes back." }
      const choice = { ...had, state: "sent back", reviewed_by: person.name, reviewed_at: now().toISOString(), remark: why }
      try { save({ ...all, [id]: choice }) } catch { return { status: 500, message: "The review could not be kept on this server." } }
      return { status: 200, message: `Sent back to ${had.chosen_by} with your remark.`, choice }
    },

    /** The approved choice is in force. */
    done(id, person) {
      const choice = { ...all[id], state: "in force", reviewed_by: person.name, reviewed_at: now().toISOString(), ...(same(all[id].chosen_by, person.name) ? { one_person: true } : {}) }
      try { save({ ...all, [id]: choice }) } catch { /* the answer itself is kept; this is the record of who */ }
      return choice
    },
  }
}
