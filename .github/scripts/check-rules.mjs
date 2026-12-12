// Checks ontology/promotions-pricing.rules.json before it can be merged.
// The API falls back to the limits built into the code when it cannot read a rule, so a
// broken file must never reach main unnoticed.
import { readFileSync } from "node:fs"

const [, , file = "ontology/promotions-pricing.rules.json"] = process.argv
const problems = []
let data
try { data = JSON.parse(readFileSync(file, "utf8")) } catch (error) { problems.push(`The file is not valid JSON: ${error.message}`) }
if (data && !Array.isArray(data.rules)) problems.push('The file needs a list called "rules".')
const seen = new Set()
for (const r of data?.rules ?? []) {
  const id = typeof r?.id === "string" && r.id ? r.id : "(no id)"
  if (id === "(no id)") problems.push("A rule has no id.")
  if (seen.has(id)) problems.push(`${id}: listed twice.`)
  seen.add(id)
  if (typeof r?.statement !== "string" || !r.statement.trim()) problems.push(`${id}: needs a statement in plain language.`)
  if (r?.enforce?.kind !== "max_percentage") { problems.push(`${id}: the API cannot enforce a rule of kind "${r?.enforce?.kind}" yet. Known kinds: max_percentage.`); continue }
  const v = r.enforce.value
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0 || v > 100) problems.push(`${id}: the value must be a number above 0 and at most 100 (found: ${JSON.stringify(v)}).`)
  else if (!r.statement.includes(String(v))) problems.push(`${id}: the statement does not mention the value ${v}. The words and the number must say the same.`)
}
if (problems.length) { console.error(problems.map((p) => `- ${p}`).join("\n")); process.exit(1) }
console.log(`${file}: ${data.rules.length} rule(s), all enforceable as written.`)
for (const r of data.rules) console.log(`- ${r.statement}`)
