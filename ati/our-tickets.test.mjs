import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { makeOurTickets } from "./our-tickets.mjs"

const now = () => new Date("2026-12-26T09:00:00Z")
const list = [{ id: "a", product: "shop", summary: "One", description: "Text", labels: [] }]
const setting = (answer) => {
  const file = join(mkdtempSync(join(tmpdir(), "ours-")), "kept.json"), sent = []
  const make = (more = list) => makeOurTickets({ list: more, file, now, open: async (t) => { sent.push(t); return typeof answer === "function" ? answer(readFileSync(file, "utf8")) : answer } })
  return { file, sent, make }
}

test("a ticket is sent once, also after a restart, and a new one in the list still goes", async () => {
  const s = setting({ created: true, key: "SHOP-30" })
  assert.deepEqual((await s.make().run()).map((t) => [t.state, t.key]), [["on the board", "SHOP-30"]])
  await s.make().run()
  assert.equal(s.sent.length, 1)
  assert.equal("id" in s.sent[0], false)
  await s.make([...list, { ...list[0], id: "b" }]).run()
  assert.equal(s.sent.length, 2)
})

test("that it is being sent is written down before it goes out", async () => {
  const s = setting((onDisk) => { assert.equal(JSON.parse(onDisk).a.state, "unsure"); throw new Error("the server stopped here") })
  await assert.rejects(s.make().run())
  await s.make().run(); assert.equal(s.sent.length, 1)
  assert.equal(s.make().show()[0].state, "unsure")
})

test("a board that did not answer is not asked again; a limit or no board is", async () => {
  const silent = setting({ created: false, why: "The ticket board did not answer." })
  await silent.make().run(); await silent.make().run(); assert.equal(silent.sent.length, 1)
  for (const why of ["Today's limit for tickets is reached.", "No ticket board is connected here."]) {
    const s = setting({ created: false, why })
    await s.make().run(); assert.equal(s.make().show()[0].state, "waiting")
    await s.make().run(); assert.equal(s.sent.length, 2)
  }
})

test("a damaged file sends nothing: it may hide what was sent", async () => {
  const s = setting({ created: true, key: "SHOP-30" })
  writeFileSync(s.file, "{half")
  await s.make().run(); assert.equal(s.sent.length, 0)
})

test("the real list: every ticket is complete, for a service we have, and has its own id", () => {
  const real = JSON.parse(readFileSync(new URL("../ontology/our-tickets.json", import.meta.url), "utf8"))
  assert.equal(new Set(real.map((t) => t.id)).size, real.length)
  for (const t of real) {
    assert.match(t.id, /^[a-z0-9-]{5,60}$/)
    assert.ok(["promotions-pricing", "catalogue", "orders", "accounts", "shop"].includes(t.product), t.id)
    assert.ok(t.summary.length > 10 && t.summary.length <= 200 && t.description.length > 40 && t.description.length < 6000, t.id)
  }
})
