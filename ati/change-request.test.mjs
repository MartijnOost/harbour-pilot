import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { shopFiles, requestTicket, changeRequest, forPullRequests, proposals } from "./developer.mjs"
import { turn, NODES } from "./visitor-agent.mjs"

const OUT = new URL("./proposals.json", import.meta.url)
const fx = (name, obj) => { const p = join(tmpdir(), `cr-${process.pid}-${name}`); writeFileSync(p, JSON.stringify(obj)); return p }
const clean = () => { if (existsSync(OUT)) rmSync(OUT) }

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "shop-"))
  mkdirSync(join(dir, "backend/apps/storefront/src/modules/layout"), { recursive: true })
  mkdirSync(join(dir, "backend/apps/storefront/src/types"), { recursive: true })
  mkdirSync(join(dir, "backend/apps/backend/src/scripts"), { recursive: true })
  writeFileSync(join(dir, "backend/apps/storefront/src/modules/layout/footer.tsx"), "export const Footer = () => <a>Medusa GitHub</a>\n")
  writeFileSync(join(dir, "backend/apps/storefront/src/types/global.d.ts"), "declare const x: number\n")
  writeFileSync(join(dir, "backend/apps/backend/src/scripts/seed-harbour.ts"), "export default 1\n")
  return dir
}

test("the files a change request may touch: the shop's pages and its data script, no types", () => {
  const dir = repo()
  assert.deepEqual(shopFiles(dir), ["backend/apps/backend/src/scripts/seed-harbour.ts", "backend/apps/storefront/src/modules/layout/footer.tsx"])
})

test("a change request: the agent picks a file and drafts, then the ticket is written with both", async () => {
  clean()
  const dir = repo()
  process.env.DEVELOPER_PICK_FIXTURE = fx("pick.json", { file: "modules/layout/footer.tsx", also_needed: "" })
  process.env.DEVELOPER_FIXTURE = fx("draft.json", { edits: [{ find: "<a>Medusa GitHub</a>", replace: "<a>Harbour Fresh</a>" }], explanation: "The footer no longer links to Medusa." })
  const sent = []
  const out = await changeRequest({ reference: "ab12cd34", request: "Remove the Medusa links from the footer.", as: "Harbour Fresh marketing", product: "shop", product_label: "Shop front", now: new Date().toISOString(), repo: dir, ticket: async (t) => { sent.push(t); return { created: true, key: "SHOP-1" } } })
  assert.deepEqual(out, { ticket: "SHOP-1", drafted: true })
  assert.equal(sent.length, 1)
  assert.equal(sent[0].product, "shop")
  assert.match(sent[0].description, /Harbour Fresh marketing asked Shop front: Remove the Medusa links/)
  assert.match(sent[0].description, /<a>Harbour Fresh<\/a>/)
  const prs = forPullRequests(proposals())
  assert.equal(prs.length, 1); assert.equal(prs[0].ticket, "SHOP-1"); assert.equal(prs[0].request, true)
  assert.equal(prs[0].file, "backend/apps/storefront/src/modules/layout/footer.tsx")
  delete process.env.DEVELOPER_PICK_FIXTURE; delete process.env.DEVELOPER_FIXTURE; clean()
})

test("no ticket from the board means no pull request, and the request is kept to try again", async () => {
  clean()
  const dir = repo()
  process.env.DEVELOPER_PICK_FIXTURE = fx("pick2.json", { file: "", why_not: "Categories are shop data, not page code." })
  const out = await changeRequest({ reference: "ef56", request: "Remove the clothing categories.", as: "Harbour Fresh marketing", product: "shop", product_label: "Shop front", now: new Date().toISOString(), repo: dir, ticket: async () => ({ created: false, why: "The ticket board did not answer." }) })
  assert.equal(out.ticket, null); assert.equal(out.drafted, false)
  const state = proposals()
  assert.equal(state.requests.length, 1); assert.equal(state.requests[0].key, null)
  assert.match(state.requests[0].ticket.description, /has no suggested change:\nCategories are shop data/)
  assert.equal(forPullRequests(state).length, 0)
  delete process.env.DEVELOPER_PICK_FIXTURE; clean()
})

test("the ticket's theme is one the board accepts", () => {
  const t = requestTicket({ reference: "AB12-cd34", request: "x", as: "a", product: "shop", product_label: "Shop front", why_not: "no" })
  assert.match(t.theme, /^[a-z0-9][a-z0-9-]{0,29}$/)
  assert.deepEqual(t.labels, ["change-request", "developer-agent"])
})

test("a Harbour team's request for the shop front becomes a change request; a typed role's does not", async () => {
  assert.ok(NODES.find((n) => n.id === "shop" && n.board && !n.front_door))
  process.env.VISITOR_AGENT_FIXTURE = fx("a.json", { say: "", request: "Show the products on the shop's home page." })
  process.env.VISITOR_LINT_FIXTURE = fx("l.json", { about_promotions: 0.05, about_catalogue: 0.1, about_orders: 0.02, about_accounts: 0.02, about_shop: 0.95, new_capability: 0.3, for_someone_else: 0.02 })
  const messages = [{ who: "you", text: "Show the products on the shop's home page." }]
  const queued = [], kept = []
  const deps = { reference: "r1", changeRequest: (r) => { queued.push(r); return { queued: true } }, unplaced: (e) => kept.push(e), frontDoor: async () => { throw new Error("not asked") } }
  const out = await turn({ role: { id: "fresh-marketing", label: "Harbour Fresh marketing" }, messages, product: "shop" }, deps)
  assert.equal(out.routed.change_request, true); assert.equal(queued.length, 1); assert.equal(queued[0].product, "shop"); assert.equal(kept.length, 0)
  assert.match(out.say, /change request \(reference r1\)/)
  const typed = await turn({ role: { id: "fresh-marketing", label: "store manager", typed: true, proposes: true }, messages, product: "shop" }, deps)
  assert.equal(typed.routed.change_request, undefined); assert.equal(queued.length, 1); assert.equal(kept.length, 1)
  delete process.env.VISITOR_AGENT_FIXTURE; delete process.env.VISITOR_LINT_FIXTURE
})
