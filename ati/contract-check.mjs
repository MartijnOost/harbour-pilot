/**
 * Does an answer of the shop match the published contract? A small check: required fields and basic types.
 *
 * It names every difference it sees by its place in the answer, without the number of the item in a list:
 * `promotions[].application_method.currency_code: null, contract says string`. So the same difference reads the
 * same on every run, whatever happens to be first in the list that day, and a person's answer on a failing
 * contract check can hold for exactly the differences that person saw (test-answers.mjs).
 */
const MOST = 60 // differences kept for one answer; more than this is one finding all the same
const ITEMS = 5 // items of a list that are looked at

export function makeContractCheck(spec) {
  function deref(schema) {
    let s = schema
    for (let i = 0; s?.$ref && i < 20; i++) s = s.$ref.split("/").slice(1).reduce((o, k) => o?.[k], spec)
    return s
  }

  /** Every place where `value` is not what `schema` says. */
  function mismatches(value, schema, path = "", out = [], depth = 0) {
    const s = deref(schema)
    if (!s || out.length >= MOST || depth > 6) return out
    if (value === null) {
      if (!s.nullable && s.type && path) out.push(`${path}: null, contract says ${s.type}`)
      return out
    }
    for (const part of s.allOf ?? []) mismatches(value, part, path, out, depth)
    if (s.oneOf || s.anyOf) {
      const options = s.oneOf ?? s.anyOf
      if (!options.some((o) => mismatches(value, o, path, [], depth).length === 0)) out.push(`${path || "body"}: matches none of the contract's alternatives`)
      return out
    }
    const type = s.type ?? (s.properties ? "object" : undefined)
    if (type === "object") {
      if (typeof value !== "object" || Array.isArray(value)) return out.push(`${path || "body"}: ${Array.isArray(value) ? "array" : typeof value}, contract says object`), out
      for (const name of s.required ?? []) if (!(name in value)) out.push(`${path}${path ? "." : ""}${name}: missing, contract says required`)
      for (const [name, sub] of Object.entries(s.properties ?? {})) if (name in value) mismatches(value[name], sub, `${path}${path ? "." : ""}${name}`, out, depth + 1)
    } else if (type === "array") {
      if (!Array.isArray(value)) return out.push(`${path}: ${typeof value}, contract says array`), out
      for (const item of value.slice(0, ITEMS)) mismatches(item, s.items, `${path}[]`, out, depth + 1)
    } else if (type === "string") {
      if (typeof value !== "string") out.push(`${path}: ${typeof value}, contract says string`)
      else if (s.enum && !s.enum.includes(value)) out.push(`${path}: "${value}" is not one of the contract's values`)
    } else if (type === "number" || type === "integer") {
      if (typeof value !== "number") out.push(`${path}: ${typeof value}, contract says ${type}`)
    } else if (type === "boolean") {
      if (typeof value !== "boolean") out.push(`${path}: ${typeof value}, contract says boolean`)
    }
    return out
  }

  /** Each difference once, in a fixed order. */
  const differences = (value, schema) => [...new Set(mismatches(value, schema))].sort()

  /**
   * Holds one answer of the shop against the contract. `answer` is { status, json }.
   * Resolves to { ok: true }, or { ok: false, evidence, differences? }: `differences` only when the answer itself
   * came and differs, not when the call failed or the contract has no answer for it.
   */
  function check(method, path, answer) {
    const schema = spec.paths?.[path]?.[method.toLowerCase()]?.responses?.["200"]?.content?.["application/json"]?.schema
    if (!schema) return { ok: false, evidence: `The contract has no 200 answer for ${method} ${path}` }
    if (answer.status !== 200) return { ok: false, evidence: `${method} ${path} answered ${answer.status}: ${JSON.stringify(answer.json)?.slice(0, 300)}` }
    const found = differences(answer.json, schema)
    if (!found.length) return { ok: true }
    return { ok: false, evidence: `${found.slice(0, 5).join("; ")}${found.length > 5 ? `; and ${found.length - 5} more` : ""}`, differences: found }
  }

  return { check, differences }
}
