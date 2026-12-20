/**
 * The code explorer: a second explorer, for the code behind an interface.
 *
 * The contract says what is declared, probing shows what happens, and the code
 * says what was implemented, including why. This explorer reads only the code
 * behind one interface (and its recent history) and reports what the code
 * states, with file and line. It does not judge what the team meant.
 *
 * It runs wherever the repository is checked out: here on the pilot server,
 * and equally in a GitHub Action or a Bitbucket pipeline at a client.
 * It reads again only when the code changed.
 */
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"

const AGENT_URL = process.env.AGENT_URL
const KEY = process.env.JEV_KEY
export const REPO = fileURLToPath(new URL("..", import.meta.url))
const OUT = new URL("./code-findings.json", import.meta.url)
const VERSION = 1

/** The code behind the Promotions & Pricing interface: what the team itself added to the product. */
const SCOPE = ["backend/apps/backend/src/lib", "backend/apps/backend/src/api"]
const SKIP = /(^|\/)(admin|README|__tests__)|\.(md|json|png|svg)$/

const SYSTEM = `You are a code explorer. You read the code behind one team's API and report what the code states, so that people who cannot read code can check it against what they meant.

Report only what is in the code you are given. Do not guess at intent and do not judge. Every statement names the file and the line it rests on, exactly as numbered in the input.

Write for the people on the team: plain language, short sentences, no code and no field paths in the statements.

Reply with only strict JSON (double quotes, no comments, no markdown):
{
 "rules": [{ "statement": "a rule the code enforces, as one plain sentence", "applies_when": "the condition under which the code applies it, or empty when it always applies", "file": "", "line": 0 }],
 "allowed": [{ "statement": "something the code lets through on purpose or by leaving it unchecked, relevant to a rule above", "file": "", "line": 0 }],
 "hints": [{ "statement": "what a comment, a name or a message in the code says about what was meant", "file": "", "line": 0 }],
 "history": ["at most 3 plain sentences on what the recent changes to this code were about"]
}
At most 14 rules, 8 allowed, 8 hints.`

export function files() {
  const out = []
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      const rel = relative(REPO, path)
      if (SKIP.test(rel)) continue
      if (statSync(path).isDirectory()) walk(path)
      else if (/\.(ts|js|mjs)$/.test(name)) out.push(rel)
    }
  }
  for (const dir of SCOPE) if (existsSync(join(REPO, dir))) walk(join(REPO, dir))
  return out.sort()
}

function history(paths) {
  // The shop's files sit in their own checkout of harbour-shop under backend/, with their own history.
  const shop = paths.filter((p) => p.startsWith("backend/")).map((p) => p.slice("backend/".length))
  const own = paths.filter((p) => !p.startsWith("backend/"))
  const log = (dir, list) => {
    if (!list.length) return []
    try { return execFileSync("git", ["-C", dir, "log", "-n", "12", "--date=short", "--format=%ad %s", "--", ...list], { encoding: "utf8" }).trim().split("\n").filter(Boolean) } catch { return [] }
  }
  return [...log(join(REPO, "backend"), shop), ...log(REPO, own)].sort().reverse().slice(0, 12)
}

export function codeFindings() {
  try { return existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : null } catch { return null }
}

export async function exploreCode({ now }) {
  const paths = files()
  const sources = paths.map((p) => ({ path: p, text: readFileSync(join(REPO, p), "utf8") })).filter((f) => f.text.length < 30000)
  const based_on = createHash("sha1").update(JSON.stringify([VERSION, sources])).digest("hex").slice(0, 12)
  const previous = codeFindings()
  if (previous?.based_on === based_on) return { reread: false, based_on, files: sources.length }
  if (!AGENT_URL && !process.env.CODE_FIXTURE) return { reread: false, based_on, error: "no model to read with" }
  try {
    const numbered = sources.map((f) => `=== ${f.path}\n${f.text.split("\n").map((line, i) => `${i + 1}: ${line}`).join("\n")}`).join("\n\n")
    let text
    if (process.env.CODE_FIXTURE) text = readFileSync(process.env.CODE_FIXTURE, "utf8")
    else {
      const response = await fetch(AGENT_URL, {
        method: "POST",
        headers: { "content-type": "application/json", ...(KEY ? { "x-ati-key": KEY } : {}) },
        body: JSON.stringify({ system: SYSTEM, user: `Recent changes to this code:\n${history(paths).join("\n") || "(no history available)"}\n\nThe code:\n\n${numbered}`.slice(0, 19500), max_tokens: 8000 }),
        signal: AbortSignal.timeout(80000),
      })
      const json = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(json.error ?? `HTTP ${response.status}`)
      text = json.text
    }
    const d = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1))
    // Only statements that point at a real line of a file that was read are kept.
    const lines = Object.fromEntries(sources.map((f) => [f.path, f.text.split("\n").length]))
    const real = (list, max) => (Array.isArray(list) ? list : [])
      .filter((x) => x && typeof x.statement === "string" && lines[x.file] && Number.isInteger(x.line) && x.line >= 1 && x.line <= lines[x.file])
      .slice(0, max)
      .map((x) => ({ statement: x.statement.slice(0, 260), ...(x.applies_when ? { applies_when: String(x.applies_when).slice(0, 200) } : {}), file: x.file, line: x.line }))
    const findings = {
      based_on, read_at: now,
      files: sources.map((f) => f.path),
      rules: real(d.rules, 14), allowed: real(d.allowed, 8), hints: real(d.hints, 8),
      history: (Array.isArray(d.history) ? d.history : []).slice(0, 3).map((h) => String(h).slice(0, 240)),
    }
    writeFileSync(OUT, JSON.stringify(findings, null, 1))
    return { reread: true, based_on, files: sources.length, rules: findings.rules.length }
  } catch (error) {
    return { reread: false, based_on, error: String(error.message ?? error).slice(0, 160) }
  }
}
