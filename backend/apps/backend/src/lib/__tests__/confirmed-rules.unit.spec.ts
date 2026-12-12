import { afterEach, describe, expect, it } from "@jest/globals"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  countCheck,
  maxPercentage,
  parseRules,
  resetForTests,
  rulesInForce,
} from "../confirmed-rules"

const file = (content: string) => {
  const path = join(mkdtempSync(join(tmpdir(), "harbour-rules-")), "rules.json")
  writeFileSync(path, content)
  return path
}
const rule = (value: unknown, kind = "max_percentage") =>
  JSON.stringify({
    rules: [{ id: "max-percentage", statement: "A promotion may give at most X% discount.", enforce: { kind, value } }],
  })

describe("confirmed rules", () => {
  afterEach(() => {
    delete process.env.HARBOUR_RULES_FILE
    resetForTests()
  })

  it("keeps a valid rule", () => {
    const { rules, problems } = parseRules(rule(25))
    expect(rules).toHaveLength(1)
    expect(rules[0].enforce.value).toBe(25)
    expect(problems).toHaveLength(0)
  })

  it("drops what the API cannot enforce exactly, and says why", () => {
    expect(parseRules("not json").problems[0]).toMatch(/not valid JSON/)
    expect(parseRules(rule("25")).rules).toHaveLength(0)
    expect(parseRules(rule(0)).rules).toHaveLength(0)
    expect(parseRules(rule(101)).rules).toHaveLength(0)
    expect(parseRules(rule(25, "something_else")).problems[0]).toMatch(/cannot enforce/)
  })

  it("uses the confirmed value when there is one", () => {
    process.env.HARBOUR_RULES_FILE = file(rule(25))
    expect(maxPercentage(30)).toMatchObject({ value: 25, source: "confirmed" })
  })

  it("falls back to the built-in value when the file is missing or wrong", () => {
    process.env.HARBOUR_RULES_FILE = "/nowhere/rules.json"
    expect(maxPercentage(30)).toMatchObject({ value: 30, source: "built_in" })
    resetForTests()
    process.env.HARBOUR_RULES_FILE = file(rule(500))
    expect(maxPercentage(30)).toMatchObject({ value: 30, source: "built_in" })
  })

  it("reports the share of checks that ran on confirmed rules", () => {
    process.env.HARBOUR_RULES_FILE = file(rule(25))
    countCheck("max-percentage", "confirmed")
    countCheck("team-rights", "built_in")
    countCheck("team-rights", "built_in")
    countCheck("team-rights", "built_in")
    const report = rulesInForce()
    expect(report.confirmed_rules).toHaveLength(1)
    expect(report.checks.on_confirmed_rules).toBe(1)
    expect(report.checks.on_built_in_rules).toBe(3)
    expect(report.checks.share_on_confirmed_rules).toBe(25)
  })
})
