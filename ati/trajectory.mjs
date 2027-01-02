/**
 * The trajectory of a Genesis agent: one conversation read as behaviour (Martijn, 2 Jan 2027, after Cobus Greyling's
 * "From Agent Traces to Agent Trajectories"). An agent that decides while it works has no program to read beforehand:
 * what it did, in order, is the program. So that is what people see, what is judged, and what the agent learns from.
 *
 *   in order    every step, numbered: what the customer said, what the agent decided, what it tried and what that showed,
 *               what went wrong, how it went on, and what the customer did then
 *   no plumbing tokens, times and names of models stay in the relay's log
 *   labelled    by code, from what happened. The agent never labels its own step
 *   how it ended, with whether it had to recover on the way
 */
export const YES = 0.7, NO = 0.3

/** The kinds of steps, in words for people and for the agent itself. */
export const KINDS = {
  shown: "It says first", message: "The customer", decision: "It decides", tool: "It tries", found: "That shows", failure: "That goes wrong",
  answer: "It answers", recovery: "It recovers and answers", fallback: "A fixed sentence goes out", after: "Then",
}

/** One conversation as numbered steps: [{ n, kind, text }]. `hello` is what the customer saw first. */
export function steps(talk, hello = "") {
  const out = hello ? [{ kind: "shown", text: hello }] : []
  for (const l of talk.lines) {
    if (l.who !== "agent") { out.push({ kind: "message", text: l.text }); continue }
    for (const s of l.path ?? []) out.push({ kind: s.kind, text: s.text })
    out.push({ kind: l.held ? "fallback" : (l.path ?? []).some((s) => s.kind === "failure") ? "recovery" : "answer", text: l.text })
  }
  if (!talk.lines.length) out.push({ kind: "after", text: "The customer saw it and did not use it." })
  if (talk.after) out.push({ kind: "after", text: talk.after.replace(/^What the customer did then: /, "") })
  return out.map((s, i) => ({ n: i + 1, ...s }))
}
export const recovered = (talk) => steps(talk).some((s) => s.kind === "recovery")

/** How it ended, in words. */
export function outcome(talk) {
  if (!talk.lines.length) return "Not used"
  const p = talk.marks?.helped
  if (typeof p !== "number") return "Not looked at yet"
  return `${p >= YES ? "Closer to the job" : p <= NO ? "No closer to the job" : "Not clear whether it helped"}${recovered(talk) ? ", after a recovery" : ""}`
}
export const inLines = (list) => list.map((s) => `${s.n}. ${KINDS[s.kind]}: ${s.text}`)
