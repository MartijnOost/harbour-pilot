import { test } from "node:test"
import assert from "node:assert/strict"
import { findingTicket, themeOf, branchOf } from "./developer.mjs"

const proposal = { file: "backend/apps/backend/src/lib/x.ts", edits: [{ find: "a < 30", replace: "a <= 30" }], explanation: "The limit now includes 30.", also_affects: "Promotions of exactly 30% pass." }

test("a finding with a suggested change becomes a ticket that points to its pull request", () => {
  const t = findingTicket({ id: "rule-Limit_30", title: "A promotion of 30% is refused", seen: "POST gave 400", proposal })
  assert.equal(t.product, "promotions-pricing")
  assert.deepEqual(t.labels, ["finding", "developer-agent"])
  assert.match(t.summary, /^Finding: A promotion of 30% is refused/)
  assert.match(t.description, /Suggested change, drafted by the developer agent/)
  assert.match(t.description, /a <= 30/)
  assert.ok(t.description.includes(encodeURIComponent(`is:pr head:${branchOf("rule-Limit_30")}`)))
  assert.match(t.description, /The team decides when this is done/)
})

test("a finding the agent has no change for still becomes a ticket, and says there is no pull request", () => {
  const t = findingTicket({ id: "meaning-1", title: "Stacking is unclear", seen: "", why_not: "The team has to decide the rule first." })
  assert.match(t.description, /has no suggested change/)
  assert.match(t.description, /The team has to decide the rule first\./)
  assert.match(t.description, /There is no pull request for this ticket\./)
  assert.doesNotMatch(t.description, /Suggested change/)
})

test("a theme is one the board accepts, and differs per finding", () => {
  const board = /^[a-z0-9][a-z0-9-]{0,29}$/
  for (const id of ["rule-Limit_30", "A very long finding id that goes on and on and on and on", "--x--", "rights.other/brand"]) assert.match(themeOf(id), board)
  assert.notEqual(themeOf("a-very-long-finding-id-number-one"), themeOf("a-very-long-finding-id-number-two"))
  assert.equal(themeOf("x"), themeOf("x"))
})

test("the branch name is the one the workflow uses", () => {
  assert.equal(branchOf("Rights:Other Brand"), "agent-fix/rights-other-brand")
})

test("a reason is cut at the end of a sentence, not mid-word", async () => {
  const { sentences } = await import("./developer.mjs")
  const first = "The first sentence is long enough to be most of what is kept here, as it should be."
  assert.equal(sentences(first + " Then a second one that goes on and on and on.", 100), first)
  assert.equal(sentences("Short.", 100), "Short.")
  const one = "word ".repeat(200)
  const cut = sentences(one, 100)
  assert.ok(cut.endsWith("…") && cut.length <= 100 && !cut.includes("wor…"))
})

test("tickets from the developer agent ask the board not to count them", () => {
  assert.equal(findingTicket({ id: "x", title: "t", seen: "", why_not: "no" }).count, false)
})
