// This repository is public. Before a merge, this reads every file in it and stops when one holds something that
// looks like a key, or a mail address that is not made up. A person's address never belongs here.
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"

const KEYS = [
  ["a GitHub key", /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/],
  ["an AWS key", /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ["an Atlassian key", /\bATATT3x[A-Za-z0-9_\-=]{20,}/],
  ["a Slack key", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ["a model provider's key", /\bsk-(?:ant-)?[A-Za-z0-9_-]{30,}/],
  ["a private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["a server's public key", /\bssh-(?:ed25519|rsa) AAAA[A-Za-z0-9+/]{40,}/],
]
// Made-up addresses: the made-up retailer's own, the reserved example names, and two that are a tool's, not a person's.
const MADE_UP = /(^|\.)(harbour\.test|example\.(com|org|net)|[a-z0-9-]+\.example)$/i
const ALLOWED = new Set(["you@company.com", "git@github.com", "noreply@anthropic.com", "demo@transformaitive.com"])
const ADDRESS = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g

export function findings(text) {
  const found = []
  text.split("\n").forEach((line, i) => {
    for (const [what, pattern] of KEYS) if (pattern.test(line)) found.push({ line: i + 1, what })
    for (const address of line.match(ADDRESS) ?? []) {
      const domain = address.slice(address.lastIndexOf("@") + 1)
      // A file name such as logo@2x.png is not an address.
      if (/\.(png|jpe?g|svg|gif|webp|js|mjs|css)$/i.test(address)) continue
      if (!MADE_UP.test(domain) && !ALLOWED.has(address.toLowerCase())) found.push({ line: i + 1, what: `the address ${address}` })
    }
  })
  return found
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean)
  let bad = 0
  for (const file of files) {
    let text
    try { text = readFileSync(file, "utf8") } catch { continue }
    if (text.includes("\u0000")) continue // not text
    // This file and its test name the patterns themselves.
    if (file === ".github/scripts/public-check.mjs" || file === "ati/public-check.test.mjs") continue
    for (const f of findings(text)) { bad++; console.log(`${file}:${f.line} holds ${f.what}`) }
  }
  console.log(bad ? `${bad} thing(s) that do not belong in a public repository.` : `Nothing in ${files.length} files that does not belong in a public repository.`)
  process.exit(bad ? 1 : 0)
}
