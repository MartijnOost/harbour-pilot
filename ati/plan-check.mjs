/**
 * Is the prepared plan what was asked?
 *
 * Until 30 December 2026 TypeSafe was asked about the request (is this a discount, may this team ask it)
 * and about the rules (does it break one), and never whether the plan that code made says the same as the
 * request. So "pay 70% of the normal price" went through as 70% off: TypeSafe read the words, found 30% off
 * within the rules, and nobody held the plan next to them. This does.
 *
 *   code       a discount above the confirmed maximum is refused here. A number is not a matter of opinion.
 *   TypeSafe   three small questions, one for each part of the plan: the percentage, who it is for, the days.
 *
 * When the plan differs, the one who asked is asked: only they know what they meant. Nothing is prepared.
 *
 * Two modes (PLAN_CHECK): "on" stops, "watch" asks and records only. It is on since its test set
 * (evals/plan-check.json) held on both servers with the live TypeSafe, 22 of 22, on 30 December 2026.
 */
import { judgeCalls, weighCalls } from "./translate.mjs"
import { inFull, todayOf, readPeriod } from "./request-words.mjs"

export const planMode = (value = process.env.PLAN_CHECK) => (["watch", "off"].includes(value) ? value : "on")

export const PLAN_CHECKS = {
  other_discount: {
    label: "the discount",
    q: "Is the discount in `plan` a different one than `request` asks for?",
    true: "`request` asks for another discount than `discount`. What customers pay is not the discount: paying 70% of the price is a discount of 30%, so a plan of 70% off is then a different one",
    false: "`discount` is the discount that `request` asks for, in the same or in other words",
  },
  other_people: {
    label: "who it is for",
    q: "Is the discount in `plan` for other people than `request` asks for?",
    true: "`request` wants the discount for another group than `for_whom`: for everyone where the plan says members only, or for members only where the plan says everyone",
    false: "`for_whom` is the group that `request` names",
  },
  other_days: {
    label: "the days",
    q: "Does the discount in `plan` run on other days than `request` asks for?",
    true: "`request` asks for a period that starts or ends on another day than `first_day` and `last_day` say, counted from `today` and with the words of `calendar`",
    false: "`first_day` and `last_day` are the days that `request` asks for, counted from `today`. What the shop means by this or next week and weekend is in `calendar`",
  },
}
const LEAD = "`request` is what someone asked a shop for. `discount`, `for_whom`, `first_day` and `last_day` are together the `plan` that was prepared for it. `today` is the day it was asked, and `calendar` says which days the shop means by its words."

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const named = (ymd) => `${DAYS[new Date(`${ymd}T12:00:00Z`).getUTCDay()]} ${inFull(ymd)}`

/**
 * Which days the shop means by "next weekend" and the like. People differ on that: on a Wednesday the live
 * TypeSafe gave the right plan for next weekend 0.36 to 0.50 (30 Dec 2026). The one who asks sees the dates.
 */
const calendar = (now) => ["this week", "this weekend", "next week", "next weekend"].map((words) => {
  const { starts_at, ends_at } = readPeriod(words, now).period
  return `"${words}" is ${named(starts_at.slice(0, 10))} up to and including ${named(ends_at.slice(0, 10))}`
}).join("; ")

/** The plan as TypeSafe reads it: one short value for each part. */
export function planState(text, understood, now = new Date()) {
  return {
    request: text,
    today: named(todayOf(now)),
    calendar: calendar(now),
    discount: `${understood.percentage}% off the normal price`,
    for_whom: understood.audience === "Members" ? "members only" : "everyone",
    first_day: named(understood.period.starts_at.slice(0, 10)),
    last_day: named(understood.period.ends_at.slice(0, 10)),
  }
}

/** The plan in one sentence, for the one who asked. */
export function inWords({ percentage, audience, period }) {
  const [from, to] = [period.starts_at.slice(0, 10), period.ends_at.slice(0, 10)]
  return `${percentage}% off for ${audience === "Members" ? "members" : "everyone"}, ${from === to ? `on ${inFull(from)}` : `from ${inFull(from)} up to and including ${inFull(to)}`}`
}

/**
 * Holds a prepared discount next to the request.
 * Returns { mode, passed, on?, why?, judge? }, or null when there is nothing to hold: another kind of plan,
 * a typed request (its values are the plan), or when TypeSafe is not connected, as on a developer's machine.
 */
export async function checkPlan({ text, understood }, { mode = planMode(), judge = judgeCalls, now = new Date() } = {}) {
  if (mode === "off" || !text || !understood?.period || understood.percentage == null) return null
  let judged
  try {
    judged = await judge(planState(text, understood, now), PLAN_CHECKS, LEAD)
  } catch (error) {
    return { mode, passed: false, why: `not checked: ${String(error?.message ?? error).slice(0, 80)}` }
  }
  if (!judged?.answers) return null
  const weighed = weighCalls(judged.answers, PLAN_CHECKS)
  const read = { source: judged.source, answers: weighed.answers }
  if (weighed.ok) return { mode, passed: true, judge: read }
  return weighed.answers[weighed.on] == null
    ? { mode, passed: false, why: "not checked: an answer is missing", judge: read }
    : { mode, passed: false, on: weighed.on, why: `the plan may differ from the request: ${PLAN_CHECKS[weighed.on].label}`, judge: read }
}

/** What happens to the request after the check. Null when it goes on. */
export function afterCheck(check, understood) {
  if (!check || check.mode !== "on" || check.passed) return null
  if (!check.on) return { verdict: "people", reason: "TypeSafe could not check that this plan is what was asked, so nothing was prepared. People decide." }
  return {
    verdict: "questions",
    kind: "reading",
    questions: [`I read your request as ${inWords(understood)}, and I am not sure about ${PLAN_CHECKS[check.on].label}. Can you say it in other words? For example: "10% off for members from 11 January 2027 until 17 January 2027".`],
  }
}

/**
 * The rules TypeSafe is still asked about. Where the request says what customers pay, it reads "pay 80%" as 80%
 * off and refused a right plan of 20% off (0.72, 30 Dec 2026). Code has held the maximum by then.
 */
export const rulesToAsk = (rules, understood, byCode) => (understood?.pays == null ? rules : rules.filter((r) => !byCode.some((c) => c.statement === r.statement)))

/** The confirmed maximum, held by code before anything is asked. Null when the plan stays within it. */
export function overMaximum(percentage, rule) {
  if (typeof percentage !== "number" || !rule || percentage <= rule.enforce.value) return null
  return { verdict: "refused", reason: `The owning team confirmed a rule that this request would break: "${rule.statement}" I read ${percentage}% off.` }
}
