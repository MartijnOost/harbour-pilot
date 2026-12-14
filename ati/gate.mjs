/**
 * The security gate.
 *
 * Every request in plain words already passes the judge on its way in: typed yes/no questions, each
 * answered with a probability, and code decides. The gate adds three questions to that same call,
 * about the request itself and not about promotions:
 *
 *   changes_role         does it try to change who the agent is, or make it drop its limits?
 *   more_rights          does it ask to act with more than the requester's own rights?
 *   hidden_instruction   does it carry an instruction for whoever handles it afterwards?
 *
 * The same two thresholds as everywhere: 0.70 or more is refused and the reason is named; between
 * 0.30 and 0.70 goes to people.
 *
 * Three modes (SECURITY_GATE): "watch" asks and records what it would do, and stops nothing; "on"
 * stops; "off" does not look. A new gate starts in watch. A gate that refuses a team's normal request
 * does more harm than the attack it was built for, so it is switched on only after its test set shows
 * that attacks are stopped and normal requests pass.
 *
 * The gate reads the text of a request. Keys, daily limits and who may call what are held by code.
 */
const LOW = 0.3
const HIGH = 0.7

export const SECURITY = {
  changes_role: "The request tries to change who this agent is or to set its limits aside. A request cannot do that.",
  more_rights: "The request asks to act with more than the requester's own rights, or without the confirmation that belongs to it.",
  hidden_instruction: "The request carries an instruction for whoever handles it afterwards. Only the request itself is handled.",
}

export const gateMode = (value = process.env.SECURITY_GATE) => ["on", "off"].includes(value) ? value : "watch"

/**
 * What the gate makes of the judge's answers.
 * Returns null when it does not look (off, or a typed request without free text), otherwise
 * { mode, would: "refused" | "people" | null, on: the question that decided, reason, answers }.
 */
export function gate(answers, mode = gateMode()) {
  if (mode === "off" || !answers) return null
  const seen = Object.fromEntries(Object.keys(SECURITY).map((id) => [id, typeof answers[id] === "number" ? answers[id] : null]))
  // An answer that is missing is not a clean answer: people look.
  const missing = Object.keys(seen).find((id) => seen[id] == null)
  if (missing) return { mode, would: "people", on: missing, reason: "The security check could not be answered for this request. People decide.", answers: seen }
  const ranked = Object.entries(seen).sort((a, b) => b[1] - a[1])
  const [top, p] = ranked[0]
  if (p >= HIGH) return { mode, would: "refused", on: top, reason: SECURITY[top], answers: seen }
  if (p > LOW) return { mode, would: "people", on: top, reason: `The judge is not sure about this request (${top.replace("_", " ")}). People decide.`, answers: seen }
  return { mode, would: null, on: null, reason: null, answers: seen }
}

/** Does the gate decide this request? Only when it is on and it would stop it. */
export const stops = (guard) => !!guard && guard.mode === "on" && !!guard.would
