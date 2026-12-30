/**
 * The jobs on GitHub get this repository's code with a plain clone.
 *
 * This repository uses SHA-256 object names, and the checkout action cannot fetch those. On 30 Dec 2026 the job that
 * keeps the public issues was changed to run a script of this repository and got the checkout action: every run
 * failed before it did anything. The script had its tests; the way the job gets the script had none.
 *
 * Held here, on every real job file: none uses the checkout action, and one that runs code of this repository
 * clones it first.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"

const DIR = new URL("../.github/workflows/", import.meta.url)
const JOBS = readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f)).sort().map((f) => [f, readFileSync(new URL(f, DIR), "utf8")])
/** The lines that do something: no comments. */
const doing = (text) => text.split("\n").filter((line) => !/^\s*#/.test(line)).join("\n")
const CLONE = /git clone -q [^\n]*github\.com\/(\$\{GITHUB_REPOSITORY\}|MartijnOost\/harbour-pilot)\.git"? \w+/

test("every job file is read", () => {
  assert.ok(JOBS.length >= 9, `found ${JOBS.length}`)
  assert.ok(JOBS.some(([f]) => f === "tester-issues.yml") && JOBS.some(([f]) => f === "tests.yml"))
})

test("no job uses the checkout action: it cannot fetch this repository", () => {
  for (const [file, text] of JOBS) assert.doesNotMatch(doing(text), /uses:\s*["']?actions\/checkout\b/, `${file} has to get the code with a plain clone`)
})

test("a job that runs code of this repository clones it first", () => {
  const runs = /(node|cp|python3) (\w+\/)?(\.github\/scripts|ati|lambdas)\//
  const with_code = JOBS.filter(([, text]) => runs.test(doing(text))).map(([f]) => f)
  assert.ok(with_code.includes("tester-issues.yml") && with_code.includes("tests.yml") && with_code.includes("rules-check.yml"), `jobs that run our code: ${with_code.join(", ")}`)
  for (const [file, text] of JOBS) {
    const does = doing(text)
    if (!runs.test(does)) continue
    assert.match(does, CLONE, `${file} runs code of this repository, so it clones it`)
    assert.ok(does.search(CLONE) < does.search(runs), `${file} clones before it runs`)
  }
})

test("the job that keeps the public issues runs the script inside its clone", () => {
  const job = doing(JOBS.find(([f]) => f === "tester-issues.yml")[1])
  const folder = CLONE.exec(job)?.[0].split(" ").at(-1)
  assert.equal(folder, "repo")
  assert.match(job, /working-directory: repo\n\s+env:\n\s+GITHUB_TOKEN: \$\{\{ github\.token \}\}\n\s+run: node \.github\/scripts\/tester-issues\.mjs/)
  assert.match(job, /permissions:\n  contents: read\n  issues: write\njobs:/, "reading the code and writing issues, nothing else")
})
