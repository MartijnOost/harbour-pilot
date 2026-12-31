/**
 * Room for a trial promotion (Martijn, 31 Dec 2026).
 *
 * The QA agent tries some checks with a trial promotion of its own in the running shop. Promotions together may give at
 * most the maximum discount, so when a team's real promotions already give that much, the shop refuses the trial. It
 * should: nothing is wrong. On 31 Dec 2026 six checks were called failing on the guest copy because of this.
 * So a check that cannot be tried for want of room says "not checked", and why. It does not hold, it does not fail,
 * and nobody is asked about it.
 *
 * The shop's word is not enough for that: a shop that refuses too much would then never be found out. The room is
 * worked out here from the promotions there are. Only when that gives the same answer there was no room.
 */
import { isTrial } from "./trials.mjs"

export const NOT_CHECKED = "not checked"

const time = (date, none) => (date ? new Date(date).getTime() : none)
/** Whom or what a promotion is limited to by one kind of rule, or null when it is not limited. */
const valuesOf = (rules, attribute) => {
  const rule = (rules ?? []).find((r) => r?.attribute === attribute && ["in", "eq"].includes(r.operator ?? "in"))
  return rule ? [rule.values].flat().map((v) => (typeof v === "string" ? v : v?.value)).filter((v) => typeof v === "string") : null
}
const meet = (a, b) => a === null || b === null || a.some((v) => b.includes(v))
const reachOf = (p) => ({
  code: String(p.code ?? ""), value: Number(p.application_method?.value) || 0,
  channels: valuesOf(p.rules, "sales_channel_id"), groups: valuesOf(p.rules, "customer.groups.id"), products: valuesOf(p.application_method?.target_rules, "items.product.id"),
  from: time(p.campaign?.starts_at, -Infinity), to: time(p.campaign?.ends_at, Infinity),
})
const day = (at) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Brussels", day: "numeric", month: "long", year: "numeric" }).format(at)

/**
 * Why there was no room for a trial, in words, or null when that is not what happened.
 *   answer      what the shop answered to making the trial
 *   trial       the body of that call
 *   promotions  every promotion there is now, with its rules and its campaign
 *   max         the maximum discount, in percent
 */
export function noRoom({ answer, trial, promotions, max, now = new Date() }) {
  if (answer?.status !== 400 || answer.json?.type !== "not_allowed" || !/^Together with .* this would give /.test(String(answer.json?.message ?? ""))) return null
  const own = reachOf(trial)
  if (own.value > max) return null
  const next = (promotions ?? []).filter((p) => p.status === "active" && p.application_method?.type === "percentage").map(reachOf)
    .filter((o) => o.value > 0 && o.to >= now.getTime() && own.from <= o.to && o.from <= own.to && meet(own.channels, o.channels) && meet(own.groups, o.groups) && meet(own.products, o.products))
  const sum = (list) => Math.round(list.reduce((n, o) => n + o.value * 100, 0)) / 100
  // Without the QA agent's own trials: what those take up is its own affair, and no reason to skip a check.
  const real = next.filter((o) => !isTrial(o))
  if (!real.length || sum([...next, own]) <= max) return null
  const last = Math.max(...real.map((o) => o.to))
  return `Not checked: there is no room for a trial promotion of ${own.value}%. Together, promotions may give at most ${max}%, and ${real.length === 1 ? "one that runs or is planned gives" : `${real.length} that run or are planned give`} ${sum(real)}% (${real.slice(0, 6).map((o) => `${o.code}: ${o.value}%`).join(", ")}${real.length > 6 ? ", and more" : ""}). So the shop was right to refuse the trial.${last < Infinity ? ` The last of them ends on ${day(last)}.` : ""}`
}

/** Every promotion the shop has, page by page. Null when the shop did not give the whole list: then nothing is concluded. */
export async function allPromotions(admin, token) {
  const out = []
  for (;;) {
    const r = await admin(token, "GET", `/admin/promotions?limit=100&offset=${out.length}`)
    if (r.status !== 200 || !Array.isArray(r.json?.promotions)) return null
    out.push(...r.json.promotions)
    if (r.json.promotions.length < 100) return out
  }
}
