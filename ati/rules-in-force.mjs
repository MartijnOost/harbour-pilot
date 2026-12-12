/**
 * The rules the team confirmed as data (ontology/promotions-pricing.rules.json).
 *
 * The API enforces these exactly as written. The QA agent and the explorer read the same
 * file, so that when the team changes a value, they check against the new value and not
 * against a number that was typed into their own code.
 */
import { readFileSync, existsSync } from "node:fs"

const FILE = new URL("../ontology/promotions-pricing.rules.json", import.meta.url)
const BUILT_IN_MAX_PERCENTAGE = 30 // what the API falls back to without a confirmed rule

export function confirmedRules(file = FILE) {
  try {
    if (!existsSync(file)) return []
    const data = JSON.parse(readFileSync(file, "utf8"))
    return (Array.isArray(data?.rules) ? data.rules : []).filter((r) =>
      typeof r?.id === "string" && typeof r?.statement === "string" && r.statement.trim() &&
      r?.enforce?.kind === "max_percentage" && typeof r.enforce.value === "number" &&
      Number.isFinite(r.enforce.value) && r.enforce.value > 0 && r.enforce.value <= 100)
  } catch { return [] }
}

/** The highest percentage a promotion may give today. */
export function maxPercentage(file = FILE) {
  return confirmedRules(file).find((r) => r.enforce.kind === "max_percentage")?.enforce.value ?? BUILT_IN_MAX_PERCENTAGE
}
