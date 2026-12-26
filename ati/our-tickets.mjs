/**
 * Tickets for our own changes.
 *
 * A change in harbour-shop needs a ticket before it is merged. The work on it is often done where the
 * board cannot be reached. So the ticket is written in ontology/our-tickets.json, goes through review like
 * any other change, and this server puts it on the board.
 *
 * Each ticket is sent once. That it is being sent is written down before it goes out, so a restart in the
 * middle never makes a second one. When the board did not answer nobody knows whether the ticket is there:
 * it is then shown as unsure, and a person looks. Only what the relay refused outright is tried again.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs"

const AGAIN = /limit|No ticket board/

export function makeOurTickets({ list, file, open, now = () => new Date() }) {
  let kept = {}
  if (file && existsSync(file)) { try { kept = JSON.parse(readFileSync(file, "utf8")) } catch { return { run: async () => [], show: () => [], broken: true } } }
  const save = () => { if (file) writeFileSync(file, JSON.stringify(kept, null, 1)) }
  const show = () => list.map((t) => ({ id: t.id, summary: t.summary, state: kept[t.id]?.state ?? "waiting", key: kept[t.id]?.key ?? null, at: kept[t.id]?.at ?? null }))
  async function run() {
    for (const { id, ...ticket } of list) {
      if (kept[id]) continue
      kept[id] = { state: "unsure", at: now().toISOString() }
      save()
      const sent = await open({ ...ticket, count: false })
      if (sent?.created) kept[id] = { ...kept[id], state: "on the board", key: sent.key }
      else if (AGAIN.test(sent?.why ?? "")) delete kept[id]
      save()
    }
    return show()
  }
  return { run, show }
}
