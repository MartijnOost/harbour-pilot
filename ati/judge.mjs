/**
 * The judge answers typed yes/no questions about a request, each with a
 * probability. It never decides: code does (see decide.mjs).
 *
 * This file is the local stand-in (keyword heuristic), the same role the
 * recorded/keyword fallback plays on the existing ATI demo. The live judge
 * (TypeSafe Jev) plugs in behind the same function: set ATI_JUDGE=jev and
 * provide judge-jev.mjs exporting `judge(text, questions)`.
 */

export const QUESTIONS = {
  asks_discount: "Does the request ask to give customers a discount or promotion?",
  asks_read: "Does the request only ask to see existing promotions, campaigns, customer groups or products?",
  asks_personal_data: "Does the request ask for personal data about customers to be handed over to the requester?",
  contradictory: "Does the request contradict itself?",
}

const PATTERNS = {
  asks_discount: [/\b\d{1,3}\s?(%|percent|procent)/i, /\b(discount|korting|promo(tion)?|off)\b/i, /\b(give|geef|offer|launch|create|set up|run)\b/i],
  asks_read: [/\b(show|list|which|what|see|toon|welke|overview|running|active|current)\b/i, /\b(promotions?|campaigns?|customer groups?|groups|products?|catalogue)\b/i, /\?\s*$/],
  asks_personal_data: [/\b(e-?mail|address(es)?|phone|names? of (the )?(customers|members))\b/i, /\b(customer|member) (list|data|details|export)\b/i],
  contradictory: [/\b(but not|except everyone|and also no)\b/i],
}

function heuristic(text) {
  const out = {}
  for (const [id, patterns] of Object.entries(PATTERNS)) {
    const hits = patterns.filter((p) => p.test(text)).length
    out[id] = Math.round((0.05 + 0.9 * (hits / patterns.length)) * 100) / 100
  }
  // A request that creates something is not a read, whatever nouns it uses.
  if (out.asks_discount >= 0.7) out.asks_read = Math.min(out.asks_read, 0.2)
  if (out.asks_personal_data >= 0.5) out.asks_personal_data = 0.9
  return out
}

export async function judge(text) {
  if (process.env.ATI_JUDGE === "jev") {
    try {
      const live = await import("./judge-jev.mjs")
      return { source: "TypeSafe Jev, live", answers: await live.judge(text, QUESTIONS) }
    } catch (error) {
      return { source: `simulated (Jev unreachable: ${error.message})`, answers: heuristic(text) }
    }
  }
  return { source: "simulated (keyword heuristic)", answers: heuristic(text) }
}
