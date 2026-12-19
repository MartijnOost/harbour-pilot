/**
 * The rules agent, first part.
 *
 * For one decision it works out what each of the two draft rules would change in the system as a whole,
 * and it answers questions about them. It reads what the desk holds: the decision, the rules in force and
 * the other open decisions. It names no favourite and decides nothing: people choose and review.
 *
 * AI writes the sentences. Code keeps them in bounds: a fixed number of short points, no number the desk
 * does not hold, and a link to another decision only when that decision is really open.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { createHash } from "node:crypto"

const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n)
// Raised when the instructions change, so that what was worked out before is worked out again.
const VERSION = 3

export const CONSEQUENCES = `You are the rules agent of a retailer's system. A team must choose between two draft rules. You get the decision, the rules in force for this service, the other open decisions, the other services of the system, and its history: the requests of recent weeks and how they were handled, asks that came back, QA checks that fail, and decisions people made. Work out what each draft rule would change in the system as a whole: for running promotions, for the rules in force, for other teams, for customers, for the other open decisions. Where the history holds real cases or counts that bear on this decision, use them ("asked 4 times in the last 30 days").

Use only what you are given. Where you cannot tell, say so in a point ("Not known from what the desk holds: ..."). Use no number that is not in what you are given. Name no favourite and give no advice: both lists are equally factual. Do not say whether the shop already does what a rule says: the desk states that itself. Plain business language, no jargon.

Reply with only strict JSON:
{"if_yes": ["one plain sentence, at most 28 words", "..."],
 "if_no": ["..."],
 "related": [{"id": "the id of another open decision that asks the same thing or depends on this one", "why": "one plain sentence, at most 20 words"}]}
At most 4 points per rule, the most important first. At most 3 related decisions; none is fine.`

export const ANSWER = `You are the rules agent of a retailer's system. A person is deciding between two draft rules, or reviewing a colleague's choice, and asks you a question. You get the decision, what you worked out earlier, the rules in force, the other open decisions, the history of the system (recent requests and how they were handled, asks that came back, failing QA checks, decisions people made), and the conversation so far. Use real cases and counts from the history where they help.

Answer the question from what you are given, in plain business language, in at most 80 words. Where you cannot tell, say what is not known and who would know. Use no number that is not in what you are given. Name no favourite, give no advice on which rule to choose, and decide nothing: the people choose.

Reply with only strict JSON: {"say": "your answer"}`

export const ANSWERED = `You are the rules agent of a retailer's system. A rule has just come into force. You get that rule and the open decisions of the same service, each with its two draft rules. Say which open decisions this rule already answers: where one of the two draft rules says the same thing as the rule in force, or follows from it without doubt.

Only list a decision when you are sure. A decision about a related but different subject is not answered. Use only what you are given.

Reply with only strict JSON: {"answered": [{"id": "the id of the open decision", "answer": "yes" or "no", the draft rule that matches, "why": "one plain sentence, at most 25 words"}]}
None is fine: {"answered": []}`

const json = (text) => JSON.parse(String(text).slice(String(text).indexOf("{"), String(text).lastIndexOf("}") + 1))
/** Every number in the sentence must be in what the agent was given. */
const numbersHeld = (sentence, given) => (sentence.match(/\d+(?:[.,]\d+)?/g) ?? []).every((n) => given.includes(n))

/** What the agent is given about one decision. `item` is one of the desk's waiting items; `view` is the desk's view. */
export function about(item, view) {
  return {
    service: view.service?.label ?? "",
    decision: { name: item.name, question: item.question, why_it_matters: item.why, system_today: item.today, from: item.from, draft_rule_if_yes: item.if_yes, draft_rule_if_no: item.if_no },
    rules_in_force: (view.rules ?? []).map((r) => ({ name: r.name, rule: r.rule, setting: r.setting || undefined, times_checked: r.checked ?? undefined })),
    other_open_decisions: (view.waiting ?? []).filter((w) => w.id !== item.id).map((w) => ({ id: w.id, name: w.name, question: w.question })),
    other_services: view.other_services ?? [],
    ...(view.history ? { history: view.history } : {}),
  }
}

/**
 * `model(system, user, max_tokens)` resolves to the model's text, or throws { limit: true } when today's limit is reached.
 */
export function makeRulesAgent({ file, model, now = () => new Date() } = {}) {
  // What was worked out per decision, which open decisions a rule in force already answers, and which rules were held against them.
  let kept = { version: VERSION, consequences: {}, answered: {}, checked: {} }
  try {
    const read = file && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null
    if (read?.version === VERSION) kept = { ...kept, ...read }
  } catch { /* worked out again */ }
  const save = () => { try { if (file) writeFileSync(file, JSON.stringify(kept, null, 1)) } catch { /* worked out again next time */ } }
  const working = new Map()
  const hash = (v) => createHash("sha1").update(typeof v === "string" ? v : JSON.stringify(v)).digest("hex").slice(0, 12)

  const points = (list, given) => (Array.isArray(list) ? list : [])
    .map((p) => clip(typeof p === "string" ? p : p?.point, 220))
    .filter((p) => p.length > 8 && numbersHeld(p, given))
    .slice(0, 4)

  return {
    /** What was worked out earlier for this decision as it stands now, or null. */
    held(item, view) {
      const k = kept.consequences[item.id]
      return k && k.based_on === hash([about(item, view).decision, now().toISOString().slice(0, 10)]) ? k : null
    },

    /** Works out what each draft rule would change. Kept until the decision itself changes. Resolves to [status, body]. */
    async consequences(item, view) {
      const had = this.held(item, view)
      if (had) return [200, had]
      if (!model) return [503, { error: "The rules agent is not connected here." }]
      if (working.has(item.id)) return working.get(item.id)
      const run = (async () => {
        const context = about(item, view)
        const given = JSON.stringify(context)
        try {
          const reply = json(await model(CONSEQUENCES, given, 3000))
          const open = new Map(context.other_open_decisions.map((d) => [d.id, d.name]))
          const result = {
            based_on: hash([context.decision, now().toISOString().slice(0, 10)]),
            at: now().toISOString(),
            if_yes: points(reply.if_yes, given), if_no: points(reply.if_no, given),
            related: (Array.isArray(reply.related) ? reply.related : []).filter((r) => open.has(String(r?.id))).slice(0, 3)
              .map((r) => ({ id: String(r.id), name: open.get(String(r.id)), why: clip(r.why, 160) })).filter((r) => numbersHeld(r.why, given)),
          }
          if (!result.if_yes.length || !result.if_no.length) return [502, { error: "The rules agent gave nothing usable. Try again." }]
          kept.consequences = { ...kept.consequences, [item.id]: result }
          save()
          return [200, result]
        } catch (error) {
          return error?.limit ? [429, { error: "Today's limit for the rules agent is reached. The two rules can still be chosen." }] : [502, { error: "The rules agent did not answer. Try again." }]
        }
      })().finally(() => working.delete(item.id))
      working.set(item.id, run)
      return run
    },

    /** Whether this rule in force was already held against the open decisions. */
    checked: (statement) => !!kept.checked[hash(clip(statement, 400))],

    /** An open decision that a rule in force already answers, or null. */
    answered: (id) => kept.answered[id] ?? null,

    /**
     * Holds a rule that just came into force against the open decisions of the service. Resolves to the
     * decisions it already answers (possibly none), or null when it could not be worked out. Nothing is decided:
     * the decisions stay open for people to choose and review.
     */
    async heldAgainst(rule, view) {
      const statement = clip(rule?.statement, 400)
      if (!statement || !model) return null
      const open = (view.waiting ?? []).filter((w) => w.if_yes && w.if_no && w.kind !== "review")
      const at = now().toISOString()
      if (!open.length) { kept.checked = { ...kept.checked, [hash(statement)]: at }; save(); return [] }
      const given = JSON.stringify({ rule_in_force: { name: clip(rule.name, 80), rule: statement }, open_decisions: open.map((w) => ({ id: w.id, name: w.name, question: w.question, draft_rule_if_yes: w.if_yes, draft_rule_if_no: w.if_no })) })
      let reply
      try { reply = json(await model(ANSWERED, given, 1500)) } catch { return null }
      const byId = new Map(open.map((w) => [w.id, w]))
      const found = (Array.isArray(reply?.answered) ? reply.answered : [])
        .filter((a) => byId.has(String(a?.id)) && ["yes", "no"].includes(a?.answer))
        .slice(0, 5)
        .map((a) => { const w = byId.get(String(a.id)); return { id: w.id, name: w.name, question: w.question, value: a.answer, statement: a.answer === "yes" ? w.if_yes : w.if_no, why: clip(a.why, 180), rule_name: clip(rule.name, 80), rule_statement: statement, at } })
        .filter((a) => numbersHeld(a.why, given))
      for (const a of found) kept.answered = { ...kept.answered, [a.id]: a }
      kept.checked = { ...kept.checked, [hash(statement)]: at }
      save()
      return found
    },

    /** Answers one question about the decision. Nothing of the conversation is kept. Resolves to [status, body]. */
    async answer(item, view, question, messages = []) {
      const asked = clip(question, 500)
      if (asked.length < 3) return [400, { error: "Type your question first." }]
      if (!model) return [503, { error: "The rules agent is not connected here." }]
      const context = { ...about(item, view), worked_out_earlier: this.held(item, view) ?? undefined,
        conversation: (Array.isArray(messages) ? messages : []).slice(-6).map((m) => ({ who: m?.who === "agent" ? "you" : "person", said: clip(m?.text, 500) })), question: asked }
      const given = JSON.stringify(context)
      try {
        const say = clip(json(await model(ANSWER, given, 1500)).say, 700)
        if (!say) return [502, { error: "The rules agent gave no answer. Try again." }]
        if (!numbersHeld(say, given)) return [200, { say: "I cannot answer that with figures the desk holds. Ask it another way, or ask the team that owns the figures.", held_back: true }]
        return [200, { say }]
      } catch (error) {
        return error?.limit ? [429, { error: "Today's limit for the rules agent is reached." }] : [502, { error: "The rules agent did not answer. Try again." }]
      }
    },
  }
}

/** The mail to the team when a rule in force already answers open decisions. `base` is the address of the wrap. */
export function answeredMail(rule, found, base = "") {
  const n = found.length
  return {
    kind: "triage",
    subject: `[Rules desk] "${clip(rule.name, 60)}" already answers ${n === 1 ? "an open decision" : `${n} open decisions`}`.slice(0, 110),
    text: [
      `This rule is in force for ${clip(rule.service, 60) || "the service"}:`,
      "",
      `  ${clip(rule.name, 80)}: ${clip(rule.statement, 400)}`,
      "",
      `The rules agent found ${n === 1 ? "an open decision" : `${n} open decisions`} it already answers:`,
      ...found.flatMap((a) => ["", `- ${a.name}`, `  ${a.question}`, `  The draft rule that matches: ${a.statement}`, `  Why: ${a.why}`, `  Open it: ${base}/ati/desk/decision/${encodeURIComponent(a.id)}`]),
      "",
      "Nothing has changed. A named person still chooses, and a colleague reviews.",
      "The rules agent's reading is written by AI and can be wrong.",
      "",
      `The rules desk: ${base}/ati/desk`,
    ].join("\n"),
  }
}
