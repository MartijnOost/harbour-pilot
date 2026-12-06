/**
 * Live judge: TypeSafe Jev, through the same Lambda the existing ATI demo uses.
 * Request shape taken from transformaitive.nl/evalution-demo:
 *   POST { state, questions: { <id>: { type: "noul", instructions, criteria: { true, false } } } }
 * A "noul" answer is a probability that the statement is true.
 */
const JEV_URL = process.env.JEV_URL

const CRITERIA = {
  asks_discount: { true: "The request wants a discount, promotion or price reduction to be given to customers", false: "The request does not ask to give customers a discount" },
  asks_read: { true: "The request only wants to see or list existing promotions, campaigns, customer groups or products, and changes nothing", false: "The request wants something created or changed, or asks about something else" },
  asks_personal_data: { true: "The requester wants data about identifiable customers handed over or exported to them, such as names, e-mail addresses, a member list or data per customer", false: "The request does not ask for customer data to be handed over. Showing a customer their own data, such as their own balance, in the shop or app does not count" },
  contradictory: { true: "One part of the request asks for something that another part rules out", false: "The request is consistent with itself" },
}

export async function judge(text, questions) {
  if (!JEV_URL) throw new Error("JEV_URL is not set")
  const body = {
    state: { request: text },
    questions: Object.fromEntries(
      Object.entries(questions).map(([id, q]) => [
        id,
        { type: "noul", instructions: `About \`request\`: ${q}`, criteria: CRITERIA[id] },
      ])
    ),
  }
  const response = await fetch(JEV_URL, {
    method: "POST",
    // The relay lets this server in on its own key; browsers get in by their origin.
    headers: { "content-type": "application/json", ...(process.env.JEV_KEY ? { "x-ati-key": process.env.JEV_KEY } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  })
  const json = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(json.error ?? `HTTP ${response.status}`)
  const source = { ...(json.nouls ?? {}), ...(json.answers ?? {}) }
  const answers = {}
  for (const id of Object.keys(questions)) {
    const v = source[id]
    const p = typeof v === "number" ? v : v?.noul ?? v?.probability ?? v?.value
    if (typeof p === "number") answers[id] = p
  }
  if (Object.keys(answers).length !== Object.keys(questions).length) {
    throw new Error("Jev did not answer every question")
  }
  return answers
}
