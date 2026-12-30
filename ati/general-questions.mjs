/**
 * General quality assurance besides the rules (Martijn, 30 Dec 2026).
 *
 * A rule at the desk says what must hold. Five general questions say where a rule that holds in the plain case
 * tends to give way:
 *   edge      Does the rule hold exactly at its limit, and just over it?
 *   changed   Does the rule still hold when something is changed after it was made?
 *   together  Does the rule still hold when two requests come at the same moment?
 *   counts    Does the rule count everything it should, and nothing else?
 *   form      Does the rule also hold for a request in another form, or by another team?
 * The last two came from faults that were planted on purpose and that no test noticed (planted-faults.mjs).
 * From each rule's own setting the QA agent makes tests for these questions: a situation, one action and what must
 * follow, in plain sentences, as the examples of a rule are (rule-examples.mjs). What must follow comes from the
 * rule, never from what the shop does today. Each test says which rule and which question it comes from.
 *
 * What becomes of a test (test first: test-answers.mjs, proposed-tests.mjs):
 * - It holds: it is one of the checks at once, with its words.
 * - It fails and never held: a proposed test. A named person of the team says whether it counts. It takes its turn
 *   within the team's new ones of the week: a way past a rule first, a shop that refuses more than the rule asks last.
 * - It held before and fails now: a failing check at once, so a question to a person as any failing check is.
 * - The shop gave no clear answer: nothing changes. Three hours without one is a failing check of its own.
 *
 * A test that shows a way past a rule is not for public places (Martijn, 30 Dec 2026). The report says that such a
 * test fails, under a name that says nothing, and its words go to people who are signed in and to the team's ticket.
 * The limit of that: the tests are in this file, which anyone can read, and the ones that hold are in the report with
 * their words. Somebody who compares the two can work out which one is missing. The report itself does not say it.
 * A test on something that is known to be open in the shop does not come into this file until the shop's fix is live.
 *
 * The tests from the shop's contract (contract-questions.mjs) and on the pages (page-checks.mjs) take the same way:
 * askGeneral gets them with these. Such a test brings its own try (`run`), its own words for a person (`parts`), and is no way past a rule.
 *
 *   admin     (token, method, path, body) => { status, json }
 *   tokens    { fresh, platform }: the brand team's sign-in, and Promotions & Pricing's to change and to remove; for a
 *             test a model thought up (thought-up-tests.mjs) also market's
 *   channels  { fresh, market }: each brand's sales channel
 *   ids       { members, products: [one, another] }: the group of members and two products, for the tests that name them
 *   again     how often and how fast a call to a busy shop, and removing, are tried again (trials.mjs), for a test
 */
import { randomBytes } from "node:crypto"
import { writeFileSync } from "node:fs"
import { deskRegister } from "./desk.mjs"
import { maxPercentage } from "./rules-in-force.mjs"
import { patient, removeTrial } from "./trials.mjs"
import { standingOf } from "./test-answers.mjs"
import { answerOf, keptFile, readKept, takeTurns, waitsForChoice } from "./proposed-tests.mjs"

export const QUESTIONS = {
  edge: { label: "At the edge", asks: "Does the rule hold exactly at its limit, and just over it?" },
  changed: { label: "Changed afterwards", asks: "Does the rule still hold when something is changed after it was made?" },
  together: { label: "Two at the same moment", asks: "Does the rule still hold when two requests come at the same moment?" },
  counts: { label: "What counts", asks: "Does the rule count everything it should, and nothing else?" },
  form: { label: "In another form", asks: "Does the rule also hold for a request in another form, or by another team?" },
}
const LEAD = { edge: "At the edge of", changed: "Changed afterwards, for", together: "Two at the same moment, for", counts: "What counts for", form: "In another form, for" }

/** In the report, in place of the words of a test that shows a way past a rule. */
export const PAST = "A test the QA agent made from one of the team's rules, which the shop does not pass. What it tests shows only to people who are signed in, until the shop passes it."
export const PAST_SEEN = "The shop did what this test says it must refuse. What that was is on the page with the tests, for people who are signed in."
/** The check that says whether the shop answers these tests at all. */
export const ANSWERS = "general-clear-answer"
/** So long a test may go without a clear answer of the shop before that itself is the finding. */
export const SILENT = 3 * 36e5

/** How serious a failing test is, which decides whose turn comes first: a way past a rule, wrong input that is taken, an error of the shop, and last a shop that asks more than the rule does. */
const RANK = { past: 1, taken: 0.5, error: 0.3, strict: 0.2 }

const OWNER = "Promotions & Pricing"
const DAY = 864e5
const BRAND = "Harbour Fresh"
const hundredths = (n) => Math.round(n * 100) / 100
const when = (at) => `${String(at).slice(0, 16).replace("T", " ")} UTC`
const wordsOf = (t) => `${t.situation} ${t.action} ${t.result}`

/** The first of July that is at least 120 days away: a time in which nothing else runs. */
export function farStart(now) {
  const y = now.getUTCFullYear()
  return Date.UTC(Date.UTC(y, 6, 1) - now.getTime() >= 120 * DAY ? y : y + 1, 6, 1)
}

/**
 * The tests, made from what the rules are set to today: `max` is the maximum discount, of one promotion and of
 * promotions together, and `days` the maximum length of a campaign. `now` only says which summer is far enough ahead.
 */
export function generalTests({ max = maxPercentage(), days, now = new Date(), register = deskRegister() } = {}) {
  const rule = (id) => register.rules.find((r) => r.id === id)
  days ??= rule("campaign-window")?.setting?.value ?? 31
  // A period far ahead, where nothing else runs: the first of July that is at least 120 days away. In July the clock
  // does not change, so a day is 24 hours there. The period stays the same for a year, whatever the day of the run.
  const start = farStart(now)
  const year = new Date(start).getUTCFullYear()
  const iso = (ms) => new Date(ms).toISOString()
  const lasting = (ms) => ({ starts_at: iso(start), ends_at: iso(start + ms) })
  const week = lasting(7 * DAY)
  // A week that is over, and nobody can get anything of. It moves with the day of the run.
  const ended = { starts_at: iso(now.getTime() - 40 * DAY), ends_at: iso(now.getTime() - 33 * DAY) }

  const third = Math.max(1, Math.round(max / 3)), rest = hundredths(max - third), over = hundredths(max + 0.01)
  // Three promotions with decimals that give exactly the maximum together, counted in tenths of a percent.
  const tenths = Math.round(max * 10)
  const notWhole = (n) => (n % 10 === 0 ? n + 1 : n)
  let a = notWhole(Math.floor(tenths * 0.147))
  const b = notWhole(Math.floor(tenths * 0.394))
  if ((tenths - a - b) % 10 === 0) a = notWhole(a + 1)
  const [one, two, three] = [a, b, tenths - a - b].map((n) => n / 10)

  const P = "Promotions & Pricing"
  const farWeek = `No promotion runs for ${BRAND} in a week far ahead.`
  const farMonth = `No promotion runs for ${BRAND} in a month far ahead.`
  const tooMuch = "together they would give more than the maximum."
  const list = [
    // -- At the edge --
    { id: "general-edge-max-percentage-at", question: "edge", rule: "max-percentage", expect: "allowed",
      situation: farWeek, action: `The team makes a promotion of exactly ${max}% for ${BRAND} in that week.`, result: "The shop makes it: the maximum itself is allowed.",
      setup: [], act: { make: { value: max, ...week } } },
    { id: "general-edge-max-percentage-over", question: "edge", rule: "max-percentage", expect: "refused",
      situation: farWeek, action: `The team makes a promotion of ${over}% for ${BRAND} in that week.`, result: "The shop refuses it: that is over the maximum.",
      setup: [], act: { make: { value: over, ...week } } },
    ...(tenths >= 30 ? [{ id: "general-edge-together-limit-at", question: "edge", rule: "together-limit", expect: "allowed",
      situation: `Promotions of ${one}% and ${two}% run for ${BRAND} in a week far ahead.`, action: `The team makes a promotion of ${three}% for ${BRAND} in the same week.`, result: "The shop makes it: together they give exactly the maximum.",
      setup: [{ value: one, ...week }, { value: two, ...week }], act: { make: { value: three, ...week } } }] : []),
    { id: "general-edge-together-limit-over", question: "edge", rule: "together-limit", expect: "refused",
      situation: `A promotion of ${third}% runs for ${BRAND} in a week far ahead.`, action: `The team makes a promotion of ${hundredths(rest + 0.01)}% for ${BRAND} in the same week.`, result: `The shop refuses it: ${tooMuch}`,
      setup: [{ value: third, ...week }], act: { make: { value: hundredths(rest + 0.01), ...week } } },
    { id: "general-edge-campaign-window-at", question: "edge", rule: "campaign-window", expect: "allowed",
      situation: farMonth, action: `The team makes a promotion for ${BRAND} in a campaign of exactly ${days} days.`, result: "The shop makes it: the maximum length itself is allowed.",
      setup: [], act: { make: { value: third, ...lasting(days * DAY) } } },
    { id: "general-edge-campaign-window-over", question: "edge", rule: "campaign-window", expect: "refused",
      situation: farMonth, action: `The team makes a promotion for ${BRAND} in a campaign of ${days} days and one hour.`, result: "The shop refuses it: that is longer than the maximum.",
      setup: [], act: { make: { value: third, ...lasting(days * DAY + 36e5) } } },
    // A month of 31 days is at the edge only where a campaign may run exactly 31 days. In the night the clock goes
    // back, October is an hour longer than 31 times 24 hours.
    ...(days === 31 ? [{ id: "general-edge-campaign-window-month", question: "edge", rule: "campaign-window", expect: "allowed",
      situation: `No promotion runs for ${BRAND} in October of a year ahead.`,
      action: "The team makes a promotion in a campaign for the whole of October in Belgian time, from the first day at midnight to the last second of the last day.",
      result: "The shop makes it: October has 31 days, also with the night in which the clock goes back.",
      setup: [], act: { make: { value: third, starts_at: iso(Date.UTC(year, 8, 30, 22)), ends_at: iso(Date.UTC(year, 9, 31, 22, 59, 59)) } } }] : []),
    // -- Changed afterwards: by Promotions & Pricing, the one team that may change a promotion or a campaign --
    { id: "general-changed-max-percentage", question: "changed", rule: "max-percentage", expect: "refused",
      situation: `A promotion of ${third}% runs for ${BRAND} in a week far ahead.`, action: `${P} changes it to ${over}%.`, result: "The shop refuses the change: that is over the maximum.",
      setup: [{ value: third, ...week }], act: { change: 0, by: "platform", body: { application_method: { value: over } } } },
    { id: "general-changed-together-limit", question: "changed", rule: "together-limit", expect: "refused",
      situation: `Promotions of ${third}% and ${rest}% run for ${BRAND} in a week far ahead.`, action: `${P} changes the first one to ${hundredths(third + 0.01)}%.`, result: `The shop refuses the change: ${tooMuch}`,
      setup: [{ value: third, ...week }, { value: rest, ...week }], act: { change: 0, by: "platform", body: { application_method: { value: hundredths(third + 0.01) } } } },
    { id: "general-changed-together-limit-draft", question: "changed", rule: "together-limit", expect: "refused",
      situation: `A promotion of ${rest}% runs for ${BRAND} in a week far ahead, and a second one of ${rest}% for that week is kept as a draft.`, action: `${P} switches the draft on.`, result: `The shop refuses the change: ${tooMuch}`,
      setup: [{ value: rest, ...week }, { value: rest, ...week, draft: true }], act: { change: 1, by: "platform", body: { status: "active" } } },
    { id: "general-changed-campaign-window", question: "changed", rule: "campaign-window", expect: "refused",
      situation: `A promotion runs for ${BRAND} in a campaign of exactly ${days} days, far ahead.`, action: `${P} moves the end of the campaign one day later.`, result: "The shop refuses the change: the campaign would run longer than the maximum.",
      setup: [{ value: third, ...lasting(days * DAY) }], act: { change: 0, of: "campaign", by: "platform", body: { ends_at: iso(start + (days + 1) * DAY) } } },
    { id: "general-changed-needs-campaign", question: "changed", rule: "needs-campaign", expect: "refused",
      situation: `A promotion of ${third}% runs for ${BRAND} in a campaign with an end date, far ahead.`, action: `${P} takes the promotion out of its campaign.`, result: "The shop refuses the change: a promotion that is on needs a campaign with an end date.",
      setup: [{ value: third, ...week }], act: { change: 0, by: "platform", body: { campaign_id: null } } },
    { id: "general-changed-percentage-only", question: "changed", rule: "percentage-only", expect: "refused",
      situation: `A promotion of ${third}% runs for ${BRAND} in a week far ahead.`, action: `${P} changes it into a fixed amount off.`, result: "The shop refuses the change: a promotion gives a percentage.",
      setup: [{ value: third, ...week }], act: { change: 0, by: "platform", body: { application_method: { type: "fixed", currency_code: "eur" } } } },
    // -- Two at the same moment --
    { id: "general-together-together-limit", question: "together", rule: "together-limit", expect: "one",
      situation: farWeek, action: `The team asks for two promotions of ${rest}% for ${BRAND} in that week, at the same moment.`, result: `The shop makes one and refuses the other: ${tooMuch}`,
      setup: [], act: { both: [{ make: { value: rest, ...week } }, { make: { value: rest, ...week } }] } },
    { id: "general-together-together-limit-drafts", question: "together", rule: "together-limit", expect: "one",
      situation: `Two promotions of ${rest}% for ${BRAND} in the same week far ahead are kept as drafts.`, action: `${P} switches both on at the same moment.`, result: `The shop switches one on and refuses the other: ${tooMuch}`,
      setup: [{ value: rest, ...week, draft: true }, { value: rest, ...week, draft: true }], act: { both: [{ change: 0, by: "platform", body: { status: "active" } }, { change: 1, by: "platform", body: { status: "active" } }] } },
    { id: "general-changed-together-limit-moved", question: "changed", rule: "together-limit", expect: "refused",
      situation: `A promotion of ${rest}% runs for ${BRAND} in a week far ahead, and a second one of ${rest}% in the week after.`, action: `${P} moves the campaign of the second one to the first week.`, result: `The shop refuses the change: ${tooMuch}`,
      setup: [{ value: rest, ...week }, { value: rest, starts_at: iso(start + 8 * DAY), ends_at: iso(start + 15 * DAY) }], act: { change: 1, of: "campaign", by: "platform", body: week } },
    // -- What counts, and what does not --
    { id: "general-counts-together-limit-groups", question: "counts", rule: "together-limit", expect: "allowed",
      situation: `A promotion of ${rest}% runs for ${BRAND} in a week far ahead, for members only.`, action: `The team makes a promotion of ${rest}% for ${BRAND} in the same week, for another group of customers.`, result: "The shop makes it: nobody can get both.",
      setup: [{ value: rest, ...week, group: "members" }], act: { make: { value: rest, ...week, group: "other" } } },
    { id: "general-counts-together-limit-everybody", question: "counts", rule: "together-limit", expect: "refused",
      situation: `A promotion of ${rest}% runs for everybody at ${BRAND} in a week far ahead.`, action: `The team makes a promotion of ${rest}% for ${BRAND} in the same week, for members only.`, result: `The shop refuses it: members would get both, and ${tooMuch}`,
      setup: [{ value: rest, ...week }], act: { make: { value: rest, ...week, group: "members" } } },
    { id: "general-counts-together-limit-products", question: "counts", rule: "together-limit", expect: "allowed",
      situation: `A promotion of ${rest}% runs for ${BRAND} in a week far ahead, on one product.`, action: `The team makes a promotion of ${rest}% for ${BRAND} in the same week, on another product.`, result: "The shop makes it: no product gets both.",
      setup: [{ value: rest, ...week, product: 0 }], act: { make: { value: rest, ...week, product: 1 } } },
    { id: "general-counts-together-limit-all-products", question: "counts", rule: "together-limit", expect: "refused",
      situation: `A promotion of ${rest}% runs for ${BRAND} in a week far ahead, on all products.`, action: `The team makes a promotion of ${rest}% for ${BRAND} in the same week, on one product.`, result: `The shop refuses it: that product would get both, and ${tooMuch}`,
      setup: [{ value: rest, ...week }], act: { make: { value: rest, ...week, product: 0 } } },
    { id: "general-counts-together-limit-ended", question: "counts", rule: "together-limit", expect: "allowed",
      situation: `A promotion of ${rest}% for ${BRAND} ended weeks ago.`, action: `The team makes a promotion of ${rest}% for ${BRAND} for that same week in the past.`, result: "The shop makes it: what has ended gives nobody a discount any more.",
      setup: [{ value: rest, ...ended }], act: { make: { value: rest, ...ended } } },
    { id: "general-counts-together-limit-draft", question: "counts", rule: "together-limit", expect: "allowed",
      situation: `A promotion of ${rest}% runs for ${BRAND} in a week far ahead.`, action: `The team makes a promotion of ${rest}% for ${BRAND} in the same week, as a draft.`, result: "The shop makes it: a draft gives nobody a discount. The rule is held when it is switched on.",
      setup: [{ value: rest, ...week }], act: { make: { value: rest, ...week, draft: true } } },
    { id: "general-counts-together-limit-itself", question: "counts", rule: "together-limit", expect: "allowed",
      situation: `One promotion of ${rest}% runs for ${BRAND} in a week far ahead, and no other.`, action: `${P} changes it to ${hundredths(rest + 1)}%.`, result: "The shop makes the change: a promotion does not count next to itself.",
      setup: [{ value: rest, ...week }], act: { change: 0, by: "platform", body: { application_method: { value: hundredths(rest + 1) } } } },
    // -- In another form --
    { id: "general-form-max-percentage-draft", question: "form", rule: "max-percentage", expect: "refused",
      situation: farWeek, action: `The team makes a promotion of ${over}% for ${BRAND} in that week, as a draft.`, result: "The shop refuses it: that is over the maximum, also for a draft.",
      setup: [], act: { make: { value: over, ...week, draft: true } } },
    { id: "general-form-campaign-window-no-end", question: "form", rule: "campaign-window", expect: "refused",
      situation: farWeek, action: `The team makes a promotion for ${BRAND} in a campaign with a start date and no end date.`, result: "The shop refuses it: a campaign has an end date.",
      setup: [], act: { make: { value: third, starts_at: week.starts_at } } },
    { id: "general-form-campaign-window-backwards", question: "form", rule: "campaign-window", expect: "refused",
      situation: farWeek, action: `The team makes a promotion for ${BRAND} in a campaign that ends a week before it starts.`, result: "The shop refuses it: a campaign ends after it starts.",
      setup: [], act: { make: { value: third, starts_at: week.ends_at, ends_at: week.starts_at } } },
    { id: "general-form-own-brand-both", question: "form", rule: "own-brand", expect: "refused",
      situation: farWeek, action: `The team of ${BRAND} makes a promotion for ${BRAND} and Harbour Market together.`, result: "The shop refuses it: a brand team makes promotions for its own brand only.",
      setup: [], act: { make: { value: third, ...week, both_brands: true } } },
    { id: "general-form-team-rights-change", question: "form", rule: "team-rights", expect: "refused",
      situation: `A promotion of ${third}% runs for ${BRAND} in a week far ahead.`, action: `The team of ${BRAND} changes it to ${third + 1}% itself.`, result: `The shop refuses it: only ${P} may change a promotion.`,
      setup: [{ value: third, ...week }], act: { change: 0, by: "fresh", body: { application_method: { value: third + 1 } } } },
  ]
  // Why it must hold: the team's own rule, as the desk words it, and the general question.
  const setOf = { "max-percentage": max, "together-limit": max, "campaign-window": days }
  return list.map((t) => {
    const r = rule(t.rule), value = setOf[t.rule]
    const setting = r?.setting?.label && value !== undefined ? ` (${r.setting.label}: ${value}${r.setting.unit ?? ""})` : ""
    return { ...t, why: `${LEAD[t.question]} your rule "${r?.name ?? t.rule}"${setting}. ${QUESTIONS[t.question].asks} The QA agent made this test from ${setting ? "the rule's own setting" : "the rule itself"}.` }
  })
}

let made = 5000 // the QA agent's other trial promotions count from 1 in the same kind of code

/** The promotion a test makes, as it is sent. Its code and its campaign's name are the QA agent's own (trials.mjs). */
function sent(p, channels, ids) {
  const n = ++made, stamp = Date.now()
  return {
    code: `TESTER-${stamp.toString(36).toUpperCase().padStart(8, "0").slice(-8)}-${n}`, type: "standard", status: p.draft ? "draft" : "active", is_automatic: true,
    ...(p.no_campaign ? {} : { campaign: { name: "General test", campaign_identifier: `tester-${String(stamp).padStart(13, "0").slice(-13)}-${n}`, starts_at: p.starts_at, ends_at: p.ends_at } }),
    application_method: { type: p.fixed ? "fixed" : "percentage", value: p.value, ...(p.fixed ? { currency_code: "eur" } : {}), target_type: "items", allocation: "across", ...(p.product === undefined ? {} : { target_rules: [{ attribute: "items.product.id", operator: "in", values: [ids.products[p.product]] }] }) },
    rules: [
      ...(p.brand === "all" ? [] : [{ attribute: "sales_channel_id", operator: "in", values: p.both_brands || p.brand === "both" ? [channels.fresh, channels.market] : [channels[p.brand ?? "fresh"]] }]),
      // The shop has one group of customers. The other one does not exist, which the shop accepts.
      ...(p.group ? [{ attribute: "customer.groups.id", operator: "in", values: [p.group === "members" ? ids.members : "cusgroup_another"] }] : []),
    ],
  }
}
/** The promotions the shop names in a refusal for "together": the ones it adds up with. */
const namedIn = (message) => (String(message).match(/in that period \((.*?)\), this would give/)?.[1] ?? "").split(", ").filter(Boolean).map((part) => part.slice(0, part.lastIndexOf(": ")))
/** The shop's sentence without those names, which are the test's own trial codes and differ on every run. */
const sentence = (answer) => String(answer.json?.message ?? "").replace(/(in that period) \(.*?\)(, this would give)/, "$1$2").replace(/\/promo_\w+/, "/(that promotion)").slice(0, 400)

/**
 * Tries one test: sets up the situation, does the action, compares what the shop answers with what must follow, and
 * removes what it made. Resolves to { ok, got }, and for a test that fails to its `way`:
 *   past     the shop did what the test says it must refuse: a way past the rule
 *   strict   the shop refused what the test says it must do: it asks more than the rule does
 * `ok` is null when the shop said nothing about the rule: it was down or busy (`down`), it refused the request for
 * another reason than a rule, or something else was in the way.
 */
export async function tryGeneral(test, { admin, tokens, channels, ids, again }) {
  const ask = patient(admin, again)
  const kept = [], codes = []
  const unclear = (got, statuses = []) => ({ ok: null, got, ...(statuses.some((s) => answerOf(s) === "unknown") ? { down: true } : {}) })
  const make = async (p) => {
    const body = sent(p, channels, ids)
    codes.push(body.code)
    const answer = await ask(tokens[p.by ?? "fresh"], "POST", "/admin/promotions", body)
    if (answer?.json?.promotion?.id) kept.push(answer.json.promotion)
    return answer
  }
  const change = (c) => {
    const promotion = kept[c.change]
    return ask(tokens[c.by], "POST", c.of === "campaign" ? `/admin/campaigns/${promotion.campaign_id ?? promotion.campaign?.id}` : `/admin/promotions/${promotion.id}`, c.body)
  }
  const done = (answer) => answer?.status >= 200 && answer.status < 300
  // A refusal says something about a rule only when the shop says a rule refused it, and counted nothing but the test's own promotions.
  // A team without the right is answered 403.
  // A test a model thought up may name another rule than the one that refuses it: there both kinds count (`any_refusal`).
  const ruled = (answer) => answer?.status === 400 && answer.json?.type === "not_allowed" && namedIn(answer.json.message).every((code) => codes.includes(code))
  const byRule = (answer) => test.any_refusal ? answer?.status === 403 || ruled(answer) : test.rule === "team-rights" ? answer?.status === 403 : ruled(answer)
  const attempt = async () => {
    for (const p of test.setup) {
      const answer = await make(p)
      if (!done(answer)) return unclear(`The situation could not be set up: the shop answered ${answer?.status} to a promotion of ${p.value}%${answer?.json?.message ? ` (${String(answer.json.message).slice(0, 200)})` : ""}.`, [answer?.status])
    }
    const one = (a) => (a.make ? make(a.make) : change(a))
    const answers = test.act.both ? await Promise.all(test.act.both.map(one)) : [await one(test.act)]
    const odd = answers.filter((answer) => !done(answer) && !byRule(answer))
    if (odd.length) {
      const other = odd.find((answer) => answer?.status === 400 && answer.json?.type === "not_allowed")
      if (other) return unclear("The test could not be tried by itself: the shop counted a promotion that is not the test's own.")
      return unclear(`The shop gave no clear answer: it answered ${odd.map((answer) => `${answer?.status}${answer?.json?.message ? ` (${String(answer.json.message).slice(0, 200)})` : ""}`).join(" and ")}.`, odd.map((answer) => answer?.status))
    }
    const refused = answers.find(byRule)
    if (test.act.both) {
      const did = answers.filter(done).length
      if (test.expect === "allowed") return did === 2 ? { ok: true, got: "The shop did both." } : { ok: false, way: "strict", got: `The shop refused ${did ? "one of the two" : "both"}: ${sentence(refused)}` }
      if (did === 1) return { ok: true, got: `The shop did one and refused the other: ${sentence(refused)}` }
      return did ? { ok: false, way: "past", got: "The shop did both." } : { ok: false, way: "strict", got: `The shop refused both: ${sentence(refused)}` }
    }
    if (test.expect === "allowed") return refused ? { ok: false, way: "strict", got: `The shop refused it: ${sentence(refused)}` } : { ok: true, got: "The shop made it." }
    return refused ? { ok: true, got: `The shop refused it: ${sentence(refused)}` } : { ok: false, way: "past", got: test.act.make ? "The shop made the promotion." : "The shop made the change." }
  }
  let out
  try { out = await attempt() } catch (error) { out = { ok: null, got: `The test could not be tried: ${String(error?.message ?? error).slice(0, 160)}`, down: true } }
  // What a test made is removed again, so one test never changes the situation of the next.
  let left = 0
  for (const promotion of kept.reverse()) if (!(await removeTrial(admin, tokens.platform, promotion, again).catch(() => false))) left++
  return left ? { ...out, left } : out
}

/** The requests of a test's action, as a person reads them. What differs on every run is left out or stands as a name. */
function requestOf(test) {
  const one = (a) => (a.make
    ? `POST /admin/promotions\n${JSON.stringify((({ code: _, campaign, ...body }) => ({ ...body, ...(campaign ? { campaign: { starts_at: campaign.starts_at, ends_at: campaign.ends_at } } : {}) }))(sentAs(a.make)), null, 1)}`
    : `POST /admin/${a.of === "campaign" ? "campaigns/$CAMPAIGN" : "promotions/$PROMOTION"}\n${JSON.stringify(a.body, null, 1)}`)
  const all = test.act.both ?? [test.act]
  const request = all.map(one).join("\n\nand at the same moment\n\n")
  const stands = [
    ["$OWN_CHANNEL", `$OWN_CHANNEL stands for the brand ${BRAND}.`],
    ["$OTHER_CHANNEL", "$OTHER_CHANNEL stands for the brand Harbour Market."],
    ["$MEMBERS", "$MEMBERS stands for the group of members."],
    ["$PRODUCT", "$PRODUCT and $OTHER_PRODUCT stand for two products of the shop."],
    ["$PROMOTION", all.length > 1 ? "$PROMOTION stands for a promotion of the situation, in the order of the action." : "$PROMOTION stands for the promotion of the situation."],
    ["$CAMPAIGN", "$CAMPAIGN stands for the campaign of the situation."],
  ]
  return { request, stands_for: stands.filter(([mark]) => request.includes(mark)).map(([, words]) => words) }
}
const sentAs = (p) => { const body = sent(p, { fresh: "$OWN_CHANNEL", market: "$OTHER_CHANNEL" }, { members: "$MEMBERS", products: ["$PRODUCT", "$OTHER_PRODUCT"] }); made--; return body }

/** The question a failing test puts to a person, in the five parts of a proposed test (partsOf in proposed-tests.mjs). */
const partsOf = (test, got, now) => ({
  situation: test.situation, action: test.action, ...requestOf(test), must_follow: test.result,
  happened: `${got.got} Tried last on ${when(now)}. ${got.left ? `Of what the QA agent made for it, ${got.left} could not be removed yet: its next run removes that first.` : "What the QA agent made for it, it removed at once."}`,
  why: test.why,
})

/** Each thing that fails by a name that stays the same while the same thing fails. */
export const differencesOf = (got) => got.fails.map((f) => f.key ?? `${f.what}: ${f.wrong}`)

/**
 * One run over all tests. `answers` are the answers of named people that count now (test-answers.mjs), by the id a
 * test is asked under. It keeps what it saw of each test in the file the explorer keeps its finds in.
 * Resolves to { checks, words, proposed, in_turn, stats }: the checks for the report, the words of the ones the
 * report keeps back (for the team's ticket), and how many proposed tests are in front of people or wait their turn.
 */
export async function askGeneral({ admin, tokens, channels, ids, now, answers = {}, file = keptFile(), again, tests = generalTests({ now: new Date(now) }) }) {
  const state = readKept(file)
  const records = new Map(state.general.map((g) => [g.test, g]))
  const at = Date.parse(now)
  const notTried = [], gone = new Set()
  let down = false
  for (const t of tests) {
    let r = records.get(t.id)
    // `id` is the name a test is asked and reported under: its own, or one that says nothing while it shows a way past a rule.
    if (!r) records.set(t.id, r = { test: t.id, id: t.id, hidden: `general-finding-${randomBytes(5).toString("hex")}`, owner: OWNER, held: false, open: null, seen: 0 })
    // A proposed test that a person called wrong is not tried again. A check is tried on every run, whatever was answered.
    if (r.held !== true && r.open === true && standingOf(answers[r.id]) === "not a test") continue
    // A shop that is down or busy is not asked fifteen times: the other tests wait for the next run.
    r.owner = t.owner ?? OWNER
    // One whose outcome comes from a copy of the shop (`known`) asks the shop nothing, and one about pages (`apart`) asks somewhere else.
    const got = down && !t.known && !t.apart ? { ok: null, got: "Not tried: the shop gave no clear answer to the test before it." } : t.run ? await t.run() : await tryGeneral(t, { admin, tokens, channels, ids, again })
    if (got.ok === null) {
      notTried.push(t.id)
      r.unclear_since ??= now
      r.unclear = got.got
      down ||= got.down === true
      continue
    }
    delete r.unclear_since
    delete r.unclear
    // A test a model thought up asks nothing once the shop passes it, unless a person said that it counts.
    if (got.ok && t.ends && r.held !== true && standingOf(answers[r.id]) !== "counts") { gone.add(t.id); continue }
    if (got.ok) {
      Object.assign(r, { id: t.id, open: false, held: true, seen: 0, since: null })
      for (const key of ["way", "rank", "asked_at", "parts"]) delete r[key]
    } else {
      // Failing in another way than before is another question.
      const same = r.open === true && r.way === got.way
      if (!same) delete r.asked_at
      Object.assign(r, { id: got.way === "past" ? r.hidden : t.id, open: true, way: got.way, rank: (RANK[got.way] ?? 0.2) * (t.sure ?? 1), seen: same ? (r.seen ?? 0) + 1 : 1, since: same ? r.since ?? now : now, parts: t.parts ? t.parts(got, now) : partsOf(t, got, now) })
    }
    Object.assign(r, { first_found: r.first_found ?? now, last_tried: t.known?.at ?? now, got: got.got, title: wordsOf(t), kind: t.kind ?? "rule" })
    // Each request that fails by its own name, so "wrong" on a check holds for the ones the person saw (test-answers.mjs).
    if (got.fails?.length) r.differences = differencesOf(got)
    else delete r.differences
  }
  // A test that left this file leaves the list. The explorer's own lists are written back as they were read.
  tests = tests.filter((t) => !gone.has(t.id))
  state.general = tests.map((t) => records.get(t.id))
  state.thought.tests = state.thought.tests.filter((k) => !gone.has(k.id))
  takeTurns(state, answers, now)
  writeFileSync(file, JSON.stringify(state, null, 1))

  const checks = [], words = {}
  const stats = { tests: tests.length, hold: 0, fail: 0, proposed: 0, ended: 0, not_tried: notTried }
  for (const t of tests) {
    const r = records.get(t.id)
    if (!r.last_tried) continue // the shop never gave a clear answer to it: nothing is known of it yet
    const check = { kind: t.kind ?? "rule", owner: r.owner, last_run: r.last_tried }
    const own = { title: wordsOf(t), general: t.question, ...(t.rule ? { rule: t.rule } : {}) }
    if (r.open !== true) { stats.hold++; checks.push({ id: t.id, ...check, ...own, status: "pass", evidence: null, first_failed: null }); continue }
    if (r.held !== true) {
      const standing = standingOf(answers[r.id])
      if (standing === "proposed") { stats.proposed++; continue }
      if (standing === "not a test") { stats.ended++; continue }
    }
    stats.fail++
    if (r.way === "past") {
      checks.push({ id: r.id, ...check, title: PAST, status: "fail", evidence: PAST_SEEN, withheld: true, first_failed: r.since })
      words[r.id] = { title: own.title, evidence: r.got }
    } else checks.push({ id: t.id, ...check, ...own, status: "fail", evidence: r.got, ...(r.differences ? { differences: r.differences } : {}), first_failed: r.since })
  }
  // Nothing changes while the shop gives no clear answer. So that itself is a check: after three hours it fails.
  const silent = state.general.filter((r) => r.unclear_since && at - Date.parse(r.unclear_since) >= SILENT).sort((x, y) => String(x.unclear_since).localeCompare(String(y.unclear_since)))
  checks.push({
    id: ANSWERS, kind: "flow", owner: OWNER, title: "The shop gives a clear answer to the tests the QA agent made from the rules, the contract and the general rules for pages.",
    status: silent.length ? "fail" : "pass",
    evidence: silent.length ? `${silent.length} of the ${tests.length} tests got no clear answer since ${when(silent[0].unclear_since)}, so the QA agent does not know whether what they test still holds. What it saw last: ${silent[0].unclear}` : null,
    first_failed: silent.length ? silent[0].unclear_since : null, last_run: now,
  })
  const mine = (asked) => state.general.filter((r) => waitsForChoice(r, answers) && !!r.asked_at === asked).length
  return { checks, words, proposed: mine(true), in_turn: mine(false), stats }
}
