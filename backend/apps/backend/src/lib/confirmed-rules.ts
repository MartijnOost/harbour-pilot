/**
 * Rules the team confirmed, as data.
 *
 * The first step in moving the Harbour rules out of the code: a rule in
 * ontology/promotions-pricing.rules.json is enforced by the API exactly as
 * written. The team changes it by merging a pull request on that file; no
 * code changes and no developer is needed.
 *
 * Code still enforces. This file only decides where the value comes from:
 * the confirmed rule when there is a valid one, else the value built into
 * the code. Every check is counted by where its value came from, so the
 * share of checks that already run on confirmed rules can be measured.
 */
import { existsSync, readFileSync, statSync } from "node:fs"
import { dirname, join } from "node:path"

export type Source = "confirmed" | "built_in"

export type ConfirmedRule = {
  id: string
  statement: string
  enforce: { kind: "max_percentage"; value: number }
}

const FILE = join("ontology", "promotions-pricing.rules.json")
const RECHECK_MS = 10_000

/** The rules file: where the environment says, else the nearest one above the working directory. */
export function findRulesFile(from: string = process.cwd()): string | null {
  if (process.env.HARBOUR_RULES_FILE) {
    return existsSync(process.env.HARBOUR_RULES_FILE) ? process.env.HARBOUR_RULES_FILE : null
  }
  let dir = from
  for (let i = 0; i < 8; i++) {
    const candidate = join(dir, FILE)
    if (existsSync(candidate)) {
      return candidate
    }
    const up = dirname(dir)
    if (up === dir) {
      break
    }
    dir = up
  }
  return null
}

/** Keeps only rules the API knows how to enforce exactly; says why it dropped the others. */
export function parseRules(text: string): { rules: ConfirmedRule[]; problems: string[] } {
  const problems: string[] = []
  let data: any
  try {
    data = JSON.parse(text)
  } catch {
    return { rules: [], problems: ["The rules file is not valid JSON."] }
  }
  const rules: ConfirmedRule[] = []
  for (const r of Array.isArray(data?.rules) ? data.rules : []) {
    const id = typeof r?.id === "string" ? r.id : "(no id)"
    const value = r?.enforce?.value
    if (typeof r?.id !== "string" || typeof r?.statement !== "string" || !r.statement.trim()) {
      problems.push(`${id}: needs an id and a statement.`)
    } else if (r?.enforce?.kind !== "max_percentage") {
      problems.push(`${id}: the API cannot enforce a rule of kind "${String(r?.enforce?.kind)}".`)
    } else if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 100) {
      problems.push(`${id}: the value must be a number above 0 and at most 100.`)
    } else if (rules.some((x) => x.id === r.id)) {
      problems.push(`${id}: listed twice; the first one counts.`)
    } else {
      rules.push({ id: r.id, statement: r.statement.trim(), enforce: { kind: "max_percentage", value } })
    }
  }
  return { rules, problems }
}

let cache: { path: string | null; mtime: number; rules: ConfirmedRule[]; problems: string[]; checked: number } | null = null

function load() {
  const now = Date.now()
  if (cache && now - cache.checked < RECHECK_MS) {
    return cache
  }
  const path = findRulesFile()
  let mtime = 0
  try {
    mtime = path ? statSync(path).mtimeMs : 0
  } catch {
    mtime = 0
  }
  if (cache && cache.path === path && cache.mtime === mtime) {
    cache.checked = now
    return cache
  }
  let parsed = { rules: [] as ConfirmedRule[], problems: path ? [] : ["No rules file found."] }
  if (path) {
    try {
      parsed = parseRules(readFileSync(path, "utf8"))
    } catch {
      parsed = { rules: [], problems: ["The rules file could not be read."] }
    }
  }
  cache = { path, mtime, rules: parsed.rules, problems: parsed.problems, checked: now }
  return cache
}

/** The highest percentage a promotion may give, and where that value comes from. */
export function maxPercentage(builtIn: number): { value: number; source: Source; statement: string } {
  const rule = load().rules.find((r) => r.enforce.kind === "max_percentage")
  return rule
    ? { value: rule.enforce.value, source: "confirmed", statement: rule.statement }
    : { value: builtIn, source: "built_in", statement: `A promotion may give at most ${builtIn}% discount.` }
}

const started = new Date().toISOString()
const counts: Record<string, Record<Source, number>> = {}

/** Counts one rule check by where its value came from. */
export function countCheck(rule: string, source: Source) {
  counts[rule] ??= { confirmed: 0, built_in: 0 }
  counts[rule][source] += 1
}

/** What is in force and how often each rule was checked since the API started. */
export function rulesInForce() {
  const { rules, problems } = load()
  let confirmed = 0
  let builtIn = 0
  for (const c of Object.values(counts)) {
    confirmed += c.confirmed
    builtIn += c.built_in
  }
  const total = confirmed + builtIn
  return {
    confirmed_rules: rules.map((r) => ({ id: r.id, statement: r.statement })),
    problems,
    checks: {
      since: started,
      by_rule: counts,
      on_confirmed_rules: confirmed,
      on_built_in_rules: builtIn,
      share_on_confirmed_rules: total ? Math.round((confirmed / total) * 1000) / 10 : null,
    },
  }
}

/** For tests only. */
export function resetForTests() {
  cache = null
  for (const key of Object.keys(counts)) {
    delete counts[key]
  }
}
