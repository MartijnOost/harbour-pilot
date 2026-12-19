import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { deskRegister, deskView, deskPage } from "./desk.mjs"
import { confirmedRules } from "./rules-in-force.mjs"
import { standingQuestions } from "./ontology.mjs"

const register = deskRegister()
const confirmed = [{ id: "max-percentage", statement: "A promotion may give at most 25% discount.", enforce: { kind: "max_percentage", value: 25 } }]
const checks = {
  since: "2026-12-17T19:52:03.000Z",
  by_rule: { "team-rights": { confirmed: 0, built_in: 1505 }, "max-percentage": { confirmed: 310, built_in: 0 }, "needs-campaign": { confirmed: 0, built_in: 242 } },
  on_confirmed_rules: 310, on_built_in_rules: 1747, share_on_confirmed_rules: 15.1,
}
const q = (over) => ({ id: "q1", about: "Promotions that run together", question: "May promotions that run at the same time give more than one promotion may?", why_it_matters: "A member got 37% off.", yes_no: true, today: "yes", if_yes: "They may.", if_no: "They may not.", ...over })
const view = (over = {}) => deskView({ register, confirmed, checks, questions: [], people: [], others: [], ...over })

test("the wording file names the six rules the shop checks, each once", () => {
  assert.deepEqual(register.service, { id: "promotions-pricing", label: "Promotions & Pricing" })
  assert.deepEqual(register.rules.map((r) => r.id), ["max-percentage", "percentage-only", "needs-campaign", "campaign-window", "own-brand", "team-rights"])
  assert.equal(new Set(register.rules.map((r) => r.name)).size, 6)
  // Every id here is one the shop counts a check under, so no wording can drift away from a rule that exists.
  const shop = readFileSync(new URL("../backend/apps/backend/src/lib/harbour-rules.ts", import.meta.url), "utf8")
  const counted = [...shop.matchAll(/countCheck\("([a-z-]+)"/g)].map((m) => m[1])
  assert.deepEqual([...new Set(counted)].sort(), register.rules.map((r) => r.id).sort())
})

test("a rule is general: no number in its name or its wording, the number is the setting", () => {
  for (const r of register.rules) {
    assert.doesNotMatch(r.rule, /\d/, `${r.id}: the rule holds a number`)
    assert.doesNotMatch(r.name, /\d/, `${r.id}: the name holds a number`)
    assert.match(r.rule, /\.$/, `${r.id}: the rule is a sentence`)
  }
})

test("the settings in the wording file are the ones the shop falls back to", () => {
  const shop = readFileSync(new URL("../backend/apps/backend/src/lib/harbour-rules.ts", import.meta.url), "utf8")
  const builtIn = (name) => Number(new RegExp(`${name} \\?\\? (\\d+)`).exec(shop)[1])
  const setting = (id) => register.rules.find((r) => r.id === id).setting
  assert.equal(setting("campaign-window").value, builtIn("HARBOUR_MAX_CAMPAIGN_DAYS"))
  assert.equal(setting("max-percentage").value, builtIn("HARBOUR_MAX_PERCENTAGE"))
})

test("a rule kept as data shows the value the team confirmed, not the one in the wording file", () => {
  const rules = view().rules
  const max = rules.find((r) => r.id === "max-percentage")
  assert.deepEqual([max.setting, max.kept_as, max.checked], ["Maximum discount: 25%", "data", 310])
  const window = rules.find((r) => r.id === "campaign-window")
  assert.deepEqual([window.setting, window.kept_as, window.checked], ["Maximum campaign length: 31 days", "code", 0], "not checked since the shop started")
  assert.deepEqual(rules.find((r) => r.id === "team-rights"), { id: "team-rights", name: "Team rights", rule: "A team can only do what its team rights allow.", setting: "Rights per team", kept_as: "code", checked: 1505 })
  assert.equal(rules.find((r) => r.id === "own-brand").setting, "")
  assert.deepEqual(view().checks, { since: "2026-12-17T19:52:03.000Z", total: 2057, on_data: 310, share_on_data: 15.1 })
})

test("with the real rules file, one of six rules is kept as data", () => {
  const rules = view({ confirmed: confirmedRules() }).rules
  assert.deepEqual(rules.filter((r) => r.kept_as === "data").map((r) => r.id), ["max-percentage"])
  assert.equal(rules.length, 6)
})

test("when the shop does not answer, the rules still show, without counts", () => {
  const v = view({ checks: null })
  assert.equal(v.checks, null)
  assert.deepEqual(v.rules.map((r) => r.checked), [null, null, null, null, null, null])
  assert.match(deskPage(v), /the shop did not answer just now, so the counts are not shown/)
})

test("a rule nobody worded yet still shows, under its own id", () => {
  const v = view({ checks: { ...checks, by_rule: { ...checks.by_rule, "new-limit": { confirmed: 0, built_in: 4 } } }, confirmed: [...confirmed, { id: "min-margin", statement: "A promotion keeps a margin.", enforce: { kind: "max_percentage", value: 5 } }] })
  assert.deepEqual(v.rules.find((r) => r.id === "new-limit"), { id: "new-limit", name: "new-limit", rule: "Not worded for people yet.", setting: "", kept_as: "code", checked: 4, unworded: true })
  assert.deepEqual(v.rules.find((r) => r.id === "min-margin"), { id: "min-margin", name: "min-margin", rule: "A promotion keeps a margin.", setting: "", kept_as: "data", checked: 0, unworded: true })
  assert.equal(v.rules.length, 8)
})

test("an answer of the team leaves the waiting list and shows among the rules in force", () => {
  const answered = q({ id: "done", about: "Promotions that run together", answered: { statement: "They may not.", text: "No", at: "2026-12-19T09:00:00Z" } })
  const held = [
    { statement: "A promotion may give at most 25% discount.", from: "confirmed rule, enforced by the API as written" },
    { statement: "They may not. (meant: a customer never gets more than the maximum)", from: "team answer" },
    { statement: "A campaign belongs to one brand.", from: "confirmed ontology" },
    { statement: "  ", from: "team answer" },
  ]
  const v = view({ questions: [answered, q({ id: "open" })], held })
  assert.deepEqual(v.waiting.map((w) => w.id), ["open"])
  assert.deepEqual(v.rules.slice(6), [
    { id: "answer-1", name: "Promotions that run together", rule: "They may not. (meant: a customer never gets more than the maximum)", setting: "", kept_as: "answer", checked: null },
    { id: "answer-2", name: "Answer of the team", rule: "A campaign belongs to one brand.", setting: "", kept_as: "answer", checked: null },
  ], "the rule kept as data has its own row already, and is not listed twice")
  const page = deskPage(v)
  assert.match(page, /8 rules\. 1 is kept as data, 5 are still in the shop's code, 2 are an answer of the team\./)
  assert.match(page, /<strong>Promotions that run together\.<\/strong> They may not\. \(meant: a customer never gets more than the maximum\)<\/th>\n<td><span class="muted">None<\/span><\/td>\n<td><span class="pill line">Answer<\/span><\/td>\n<td><span class="muted">Not counted<\/span><\/td>/)
  assert.match(page, /Kept as an answer: the team confirmed it in answer to a question\./)
  assert.doesNotMatch(deskPage(view()), /Kept as an answer/, "said only when there is one")
})

test("what waits is every question without an answer, the oldest first", () => {
  const questions = [
    q({ id: "e1", about: "Campaign dates", from: undefined }),
    q({ id: "s2", about: "How a percentage is written", from: "a QA finding", since: "2026-12-14", today: "no" }),
    q({ id: "done", answered: { text: "Yes", at: "2026-12-18T10:00:00Z" } }),
    q({ id: "s1", from: "a QA finding", since: "2026-12-13" }),
    q({ id: "e2", about: "", today: "perhaps" }),
    q({ id: "empty", question: "  " }),
  ]
  const waiting = view({ questions }).waiting
  assert.deepEqual(waiting.map((w) => w.id), ["s1", "s2", "e1", "e2"])
  assert.deepEqual(waiting[0], { kind: "decision", id: "s1", name: "Promotions that run together", question: "May promotions that run at the same time give more than one promotion may?", why: "A member got 37% off.", today: "yes", from: "a QA finding", since: "2026-12-13" })
  assert.deepEqual([waiting[1].today, waiting[2].from, waiting[3].name, waiting[3].today], ["no", "the explorer", "A question for the team", "unknown"])
})

test("the page says how many decisions wait, and which is the oldest", () => {
  const nine = Array.from({ length: 9 }, (_, i) => q({ id: `q${i}`, ...(i === 3 ? { since: "2026-12-13", about: "Promotions that run together" } : {}) }))
  const page = deskPage(view({ questions: nine }), { answerUrl: "https://example.test/harbour#ontology" })
  assert.match(page, /<h1>9 decisions wait <span data-for="for you">for the team<\/span><\/h1>/)
  assert.match(page, /The oldest is from 13 December: &quot;Promotions that run together&quot;\./)
  assert.equal((page.match(/<article class="item">/g) ?? []).length, 9)
  assert.equal((page.match(/href="https:\/\/example\.test\/harbour#ontology"/g) ?? []).length, 9)
  assert.match(page, /From a QA finding · open since 13 December|From the explorer · open since 13 December/)
  assert.match(deskPage(view({ questions: [q()] })), /<h1>1 decision waits /)
  const none = deskPage(view())
  assert.match(none, /<h1>Nothing waits /)
  assert.match(none, /Every question the QA agent and the explorer put to the team has an answer\./)
  assert.doesNotMatch(none, /<article/)
})

test("without a place to answer, an item carries no link", () => {
  assert.doesNotMatch(deskPage(view({ questions: [q()] })), /Answer on the Harbour page/)
})

test("the page shows the six rules with their setting, where they are kept and how often they were checked", () => {
  const page = deskPage(view({ others: ["Catalogue and stock", "Orders, picking and delivery"] }))
  assert.match(page, /<h2>Rules in force for Promotions &amp; Pricing<\/h2>/)
  assert.match(page, /6 rules\. 1 is kept as data, 5 are still in the shop&#39;s code\.|6 rules\. 1 is kept as data, 5 are still in the shop's code\./)
  assert.equal((page.match(/<th scope="row">/g) ?? []).length, 6)
  assert.match(page, /<strong>Maximum discount\.<\/strong> A promotion may give at most the maximum discount\.<\/th>\n<td>Maximum discount: 25%<\/td>\n<td><span class="pill green">Data<\/span><\/td>\n<td>310<\/td>/)
  assert.match(page, /<strong>Team rights\.<\/strong>[^]*?<span class="pill grey">Code<\/span><\/td>\n<td>1,505<\/td>/)
  assert.match(page, /since the shop was last started, on 17 December(?: at|,) 20:52\. 310 of 2,057 checks ran on rules kept as data \(15\.1%\)\./)
  assert.match(page, /Harbour's other services are not on the desk yet: Catalogue and stock; Orders, picking and delivery\./)
})

test("whatever a question or a name holds goes into the page as text", () => {
  const nasty = '<img src=x onerror=alert(1)>"\'</script><script>alert(2)</script>'
  const page = deskPage(view({ questions: [q({ about: nasty, question: nasty, why_it_matters: nasty })], people: [{ name: nasty, key_sha256: "f".repeat(64) }] }), { answerUrl: 'https://example.test/"><script>alert(3)</script>', nonce: "abc123" })
  assert.doesNotMatch(page, /<img/)
  assert.doesNotMatch(page, /alert\(\d\)<\/script>/)
  assert.equal((page.match(/<script/g) ?? []).length, 1, "the page's own script and no other")
  assert.match(page, /<script nonce="abc123">/)
  // With the quoted values taken out, no tag is left with a handler: what was typed stayed inside its quotes.
  for (const tag of page.match(/<[^>]+>/g)) assert.doesNotMatch(tag.replace(/"[^"]*"/g, '""'), /\son[a-z]+\s*=/i, `a handler in ${tag.slice(0, 40)}`)
  assert.doesNotMatch(page, /f{64}/, "a fingerprint never reaches the page")
})

test("the people of the service are shown by name, and can only be named where a team key is set", () => {
  const withPeople = deskPage(view({ people: [{ name: "Martijn" }, { name: "Reviewer" }] }))
  assert.match(withPeople, /<ul id="names" class="names"><li>Martijn<\/li><li>Reviewer<\/li><\/ul>/)
  assert.match(withPeople, /<p id="nobody" class="muted" hidden>Nobody is named yet\.<\/p>/)
  assert.match(withPeople, /<input id="team" type="password" autocomplete="off">/)
  const empty = deskPage(view())
  assert.match(empty, /<p id="nobody" class="muted">Nobody is named yet\.<\/p>/)
  const noKey = deskPage(view(), { canName: false })
  assert.match(noKey, /No team key is set on this server, so nobody can be added here\./)
  assert.doesNotMatch(noKey, /id="team"/)
  assert.deepEqual(view({ people: [{ name: "Martijn", since: "2026-12-19T08:00:00Z", key_sha256: "x" }] }).people, [{ name: "Martijn" }], "the data holds a name and nothing else")
})

test("the page says plainly what is not built yet", () => {
  assert.match(deskPage(view()), /This is the first part of the rules desk: it reads what Harbour knows today\. Choosing a rule here with a colleague's review, conflicts between rules, and questions to the rules agent are not built yet\./)
})

test("a wording file that cannot be read gives a desk without wording, not an error", () => {
  const file = join(mkdtempSync(join(tmpdir(), "desk-")), "desk.json")
  assert.deepEqual(deskRegister(file).rules, [])
  writeFileSync(file, "{ not json")
  assert.deepEqual(deskRegister(file), { service: { id: "promotions-pricing", label: "Promotions & Pricing" }, rules: [] })
  writeFileSync(file, JSON.stringify({ rules: [{ id: "a", name: "Only a name" }, { id: "b", name: "Good", rule: "It holds.", setting: { label: "Limit", value: 3, unit: " days" } }, "junk"] }))
  assert.deepEqual(deskRegister(file).rules, [{ id: "b", name: "Good", rule: "It holds.", setting: { label: "Limit", value: 3, unit: " days" } }])
  // The shop's own counts still show every rule it checks.
  assert.deepEqual(deskView({ register: deskRegister(join(tmpdir(), "nothing-here.json")), confirmed, checks }).rules.map((r) => r.id).sort(), ["max-percentage", "needs-campaign", "team-rights"])
})

test("the standing questions carry the day they were first put to the team", () => {
  const standing = standingQuestions()
  assert.deepEqual(standing.map((s) => [s.about, s.since, s.from]), [["Promotions that run together", "2026-12-13", "a QA finding"], ["How a percentage is written", "2026-12-13", "a QA finding"]])
  const file = join(mkdtempSync(join(tmpdir(), "standing-")), "q.json")
  writeFileSync(file, JSON.stringify({ questions: [{ question: "A?", if_yes: "Y.", if_no: "N.", since: "yesterday" }, { question: "B?", if_yes: "Y.", if_no: "N." }] }))
  assert.deepEqual(standingQuestions(file).map((s) => s.since), [undefined, undefined], "only a real date is taken")
})
