/**
 * How good are the QA agent's own tests? (Martijn, 30 Dec 2026: the sixth step of the QA agent.)
 *
 * A test that never goes red proves nothing. So one small fault at a time is planted on purpose in the rules of the
 * stand-in shop (standin-promotions.mjs), and the QA agent's tests are tried on it: the examples of the rules
 * (ontology/rule-examples.json) and the tests from the rules' own settings (general-questions.mjs). A fault is caught
 * when a test that holds on the stand-in as it is, fails on the one with the fault. A test that gives no clear answer
 * catches nothing.
 *
 * The stand-in is held to the real shop by the job `Real shop`, so what is caught here would be caught there. The
 * faults are changes in the stand-in's own text: a fault whose place is not there any more is an error, not a pass.
 * Nothing is planted in the shop, and no fault here says anything about the shop itself.
 *
 * A few of the QA agent's checks are written by hand in tester.mjs and cannot run here. A fault that only such a check
 * notices names it (`by_hand`). Those were tried once, on 30 Dec 2026, on a private copy of the real shop with these
 * faults in its code: all four checks failed there, and held again without them.
 *
 * The score is kept in ontology/own-score.json, which a test holds to what is measured, and goes in the QA agent's
 * report. It is of these faults only: the ones somebody thought of. It is no proof that nothing else can go wrong.
 */
import { readFileSync } from "node:fs"
import { loadExamples, tryExamples } from "./rule-examples.mjs"
import { generalTests, tryGeneral } from "./general-questions.mjs"

const SCORE_FILE = new URL("../ontology/own-score.json", import.meta.url)
const SOURCE = new URL("./standin-promotions.mjs", import.meta.url)
const NOW = new Date("2026-12-30T12:00:00.000Z")
const OVER = "if (!others.length || sum <= max) return null"

/** Each fault: the rule it breaks, what it is in plain words, and the change in the stand-in's text. */
export const FAULTS = [
  // One promotion
  { id: "max-too-high", rule: "max-percentage", what: "One promotion may give 10 points more than the maximum.", find: "Number(method.value) > max) return", put: "Number(method.value) > max + 10) return" },
  { id: "max-just-over", rule: "max-percentage", what: "One promotion may give a little more than the maximum.", find: "Number(method.value) > max) return", put: "Number(method.value) > max + 0.5) return" },
  { id: "max-at-refused", rule: "max-percentage", what: "Exactly the maximum is refused.", find: "Number(method.value) > max) return", put: "Number(method.value) >= max) return" },
  { id: "max-only-made", rule: "max-percentage", what: "The maximum is not held when a promotion is changed.", find: "const wrong = percentageError(is)", put: "const wrong = null" },
  { id: "max-draft-on", rule: "max-percentage", what: "The maximum is not held for a draft when it is made.", find: "const wrong = percentageError(method)\n    if (wrong) return refuse(wrong)", put: "const wrong = percentageError(method)\n    if (wrong && body.status !== \"draft\") return refuse(wrong)" },
  { id: "fixed-allowed", by_hand: "rule-fixed-amount", rule: "percentage-only", what: "A fixed amount off is accepted when a promotion is made.", find: "const wrong = percentageError(method)\n", put: "const wrong = method.type === \"fixed\" ? null : percentageError(method)\n" },
  { id: "fixed-on-change", rule: "percentage-only", what: "A promotion can be changed into a fixed amount off.", find: "if (turnedOn || is.type !== was.type || Number", put: "if (turnedOn || Number" },
  // Together
  { id: "together-too-high", rule: "together-limit", what: "The limit together is 10 points too high.", find: OVER, put: OVER.replace("<= max", "<= max + 10") },
  { id: "together-at-refused", rule: "together-limit", what: "Exactly the limit together is refused.", find: OVER, put: OVER.replace("<= max", "< max") },
  { id: "together-off", rule: "together-limit", what: "Promotions together are not checked.", find: OVER, put: "return null" },
  { id: "together-largest", rule: "together-limit", what: "Only the largest promotion counts.", find: ": fresh.value + others.reduce((n, o) => n + o.value, 0)", put: ": Math.max(fresh.value, ...others.map((o) => o.value))" },
  { id: "together-first", rule: "together-limit", what: "Only the first running promotion is counted.", find: ": fresh.value + others.reduce((n, o) => n + o.value, 0)", put: ": fresh.value + (others[0]?.value ?? 0)" },
  { id: "together-brands", rule: "together-limit", what: "Promotions of other brands are counted too.", find: "meet(fresh.channels, o.channels) && ", put: "" },
  { id: "together-periods", rule: "together-limit", what: "Promotions in other periods are counted too.", find: "fresh.from <= o.to && o.from <= fresh.to && ", put: "" },
  { id: "together-groups", rule: "together-limit", what: "Promotions for other customer groups are counted too.", find: " && meet(fresh.groups, o.groups)", put: "" },
  { id: "together-products", rule: "together-limit", what: "Promotions on other products are counted too.", find: " && meet(fresh.products, o.products)", put: "" },
  { id: "together-everyone", rule: "together-limit", what: "A promotion for everybody is not counted next to one for a group of customers.", find: "meet(fresh.groups, o.groups)", put: "(fresh.groups === o.groups || (!!fresh.groups && !!o.groups && meet(fresh.groups, o.groups)))" },
  { id: "together-all-products", rule: "together-limit", what: "A promotion on all products is not counted next to one on a single product.", find: "meet(fresh.products, o.products)", put: "(fresh.products === o.products || (!!fresh.products && !!o.products && meet(fresh.products, o.products)))" },
  { id: "together-ended", rule: "together-limit", what: "Promotions that ended are counted too.", find: "!!r && r.to >= at)", put: "!!r)" },
  { id: "together-drafts", rule: "together-limit", what: "Stored drafts are counted as if they ran.", find: "promotions.filter(isOn).filter((p) => !changed", put: "promotions.filter((p) => !changed" },
  { id: "together-draft-made", rule: "together-limit", what: "A draft that is made is checked as if it ran.", find: "if (body.status && body.status !== \"active\") return null\n", put: "" },
  { id: "together-on-change", rule: "together-limit", what: "Promotions together are not checked when one is changed.", find: "return fresh ? togetherError(fresh, runningNextTo(after)) : null", put: "return null" },
  { id: "together-self", rule: "together-limit", what: "A promotion that is changed is added to itself.", find: ".filter((p) => !changed.some((c) => c.id && c.id === p.id))", put: "" },
  { id: "together-moved", rule: "together-limit", what: "Promotions together are not checked when a campaign is moved onto another one.", find: "if (together) return together", put: "" },
  { id: "together-at-once", rule: "together-limit", what: "Two calls at the same moment do not see each other.", find: "if (!inTurn) return go()", put: "return go()" },
  { id: "together-names", rule: "together-limit", what: "The refusal does not name the other promotions.", find: " (${others.map((o) => `${o.code}: ${o.value}%`).slice(0, 6).join(\", \")})", put: "" },
  // Campaigns
  { id: "campaign-not-needed", by_hand: "rule-needs-campaign", rule: "needs-campaign", what: "A promotion can be made without a campaign.", find: "if (!body.campaign_id && !body.campaign) return refuse(NEEDS_CAMPAIGN)\n", put: "" },
  { id: "campaign-taken-out", rule: "needs-campaign", what: "A promotion that is on can be taken out of its campaign.", find: "if (!campaign) return NEEDS_CAMPAIGN\n", put: "if (!campaign) return null\n" },
  { id: "window-longer", rule: "campaign-window", what: "A campaign may run a day longer than the maximum.", find: "return length > days ?", put: "return length > days + 1 ?" },
  { id: "window-at-refused", rule: "campaign-window", what: "A campaign of exactly the maximum length is refused.", find: "return length > days ?", put: "return length >= days ?" },
  { id: "window-no-end", rule: "campaign-window", what: "A campaign needs no end date.", find: "if (!starts || !ends) return \"A campaign needs a start and an end date.\"", put: "if (!starts || !ends) return null" },
  { id: "window-backwards", rule: "campaign-window", what: "A campaign may end before it starts.", find: "if (!(length > 0)) return \"A campaign must end after it starts.\"\n", put: "" },
  { id: "window-on-change", rule: "campaign-window", what: "The length of a campaign is not held when it is changed.", find: "const wrong = campaignWindowError(after.starts_at, after.ends_at)", put: "const wrong = null" },
  // Whose promotion
  { id: "brand-other", by_hand: "rule-own-brand", rule: "own-brand", what: "A brand team can make a promotion for another brand.", find: "values.length === 1 && values[0] === who.channel", put: "values.length === 1" },
  { id: "brand-both", rule: "own-brand", what: "A brand team can make a promotion for its own brand and another one.", find: "values.length === 1 && values[0] === who.channel", put: "values.includes(who.channel)" },
  { id: "brand-none", by_hand: "rule-no-brand", rule: "own-brand", what: "A brand team can make a promotion for every brand.", find: "if (!(rule && ", put: "if (rule && !(" },
  { id: "rights-change", rule: "team-rights", what: "A brand team can change a promotion.", find: "(method === \"POST\" && !id)", put: "method === \"POST\"" },
]

/** The stand-in with one fault in it, or as it is. Throws when the place of the fault is not there exactly once. */
export async function shopWith(fault, source = readFileSync(SOURCE, "utf8")) {
  let text = source
  if (fault) {
    if (source.split(fault.find).length !== 2) throw new Error(`The place of the fault "${fault.id}" is in the stand-in ${source.split(fault.find).length - 1} times`)
    text = source.replace(fault.find, () => fault.put)
  }
  return (await import(`data:text/javascript;charset=utf-8,${encodeURIComponent(`${text}\n// ${fault?.id ?? "as it is"}`)}`)).promotionShop
}

/** All tests on one shop: a map from the test's name to whether it holds (true, false, or null without a clear answer). */
export async function outcomes(promotionShop, { now = NOW, tests = generalTests({ max: 30, days: 31, now }), examples = loadExamples() } = {}) {
  const again = { tries: 2, pause: 1 }, out = new Map()
  for (const e of await tryExamples(examples, { ...promotionShop({ now }), now, again })) out.set(`example ${e.rule} ${e.id}`, e.ok)
  for (const t of tests) out.set(t.id, (await tryGeneral(t, { ...promotionShop({ now }), again })).ok)
  return out
}

/** What is kept of the last measure: { measured_on, faults, caught }, or null. */
export function ownScore(file = SCORE_FILE) {
  try { const s = JSON.parse(readFileSync(file, "utf8")); return Number.isInteger(s.faults) && Number.isInteger(s.caught) ? { measured_on: s.measured_on, faults: s.faults, caught: s.caught } : null } catch { return null }
}

/** The score: { caught, faults, missed, by }, where `by` says for each fault which tests went red here. */
export async function score(options = {}) {
  const clean = await outcomes(await shopWith(null), options), by = {}
  for (const f of options.faults ?? FAULTS) {
    const got = await outcomes(await shopWith(f), options)
    by[f.id] = [...clean].filter(([id, ok]) => ok === true && got.get(id) === false).map(([id]) => id)
  }
  const missed = Object.keys(by).filter((id) => !by[id].length)
  return { faults: Object.keys(by).length, caught: Object.keys(by).length - missed.length, missed, by }
}
