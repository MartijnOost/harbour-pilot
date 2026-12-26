/**
 * The workshop's page: a guest can click through the steps that are built, every click shows (CLAUDE.md), and the
 * page works for any service, because nothing on it names one.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { workshopPage, makeWorkshops } from "./workshop.mjs"

const html = workshopPage({ nonce: "n" })
const script = /<script nonce="n">([\s\S]*?)<\/script>/.exec(html)[1]

/** A small browser: the elements the page makes, as a tree, and a server that answers when it is told to. */
function open({ workshops, search = "", down = () => false }) {
  const node = (tag) => ({
    tag, attrs: {}, kids: [], textContent: "", append(...k) { this.kids.push(...k) }, replaceChildren(...k) { this.kids = k },
    setAttribute(k, v) { this.attrs[k] = v }, focus() {}, scrollIntoView() {},
  })
  const byId = Object.fromEntries(["seq", "where", "flash"].map((id) => [id, node(id)]))
  const all = (n) => (typeof n === "string" ? [] : [n, ...n.kids.flatMap(all)])
  const text = (n) => (typeof n === "string" ? n : [n.textContent, ...n.kids.map(text)].join(" "))
  const store = new Map(), waiting = [], calls = []
  const world = {
    document: { getElementById: (id) => byId[id], createElement: node, querySelector: () => null, querySelectorAll: () => [] },
    location: { search, pathname: "/ati/workshop" }, history: { replaceState() {} }, URLSearchParams,
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    fetch: (path, init = {}) => new Promise((resolve, reject) => {
      const body = init.body ? JSON.parse(init.body) : {}
      calls.push([path, body])
      waiting.push(async () => {
        if (down(path)) return reject(new Error("down"))
        const [, , , id, act] = path.split("/")
        const [status, json] = !id ? await workshops.start(body) : act === "ask" ? await workshops.ask(id, body.text) : act === "found" ? workshops.seen(id)
          : act === "choose" ? workshops.choose(id, body) : act === "confirm" ? await workshops.confirm(id, body.key) : workshops.view(id) ? [200, workshops.view(id)] : [404, { error: "No workshop under this link." }]
        resolve({ status, json: async () => structuredClone(json) })
      })
    }),
  }
  const tick = () => new Promise((r) => setImmediate(r))
  const settle = async () => { for (let i = 0; i < 8; i++) { while (waiting.length) await waiting.shift()(); await tick() } }
  const look = () => JSON.stringify([...all(byId.seq), byId.flash].map((n) => [n.textContent, n.attrs.class ?? n.className, n.attrs.checked, n.attrs.disabled]))
  const act = async (how) => {
    const before = look(); how(); await tick(); const during = look(); await settle()
    return { before, during, after: look() }
  }
  const find = (tag, ok = () => true) => all(byId.seq).find((n) => n.tag === tag && ok(n))
  new Function(...Object.keys(world), script)(...Object.values(world))
  return {
    calls, settle, words: () => `${byId.flash.textContent} ${text(byId.seq)}`,
    submit: (typed) => { const box = find("textarea") ?? find("input"); box.value = typed; return act(() => find("form").onsubmit({ preventDefault() {} })) },
    press: (label) => act(() => find("button", (b) => b.textContent === label).onclick()),
    pick: (choice, answer) => act(() => find("input", (i) => i.attrs.name === `c-${choice}` && i.attrs.value === answer).onchange()),
  }
}
const shows = (r, what) => { assert.notEqual(r.during, r.before, `${what}: nothing changed at the click`); assert.notEqual(r.after, r.during, `${what}: nothing changed when the answer came`) }

const service = {
  name: "Lending desk", about: "Lending desk knows which books are out.", found_how: "Tried on a copy.",
  choices: [{ id: "late", title: "Late", tried: "We kept a book.", happened: "Nobody asked for it.", question: "Is there a fine?", today: "There is none.", answers: [{ id: "yes", label: "Yes", rule: "Late books cost a fine." }, { id: "no", label: "No", rule: "Late books cost nothing." }] }],
}
const make = (over = {}) => makeWorkshops({ service, judge: async () => ({ source: "test", p: 0.9 }), mail: { start: async () => "asked", check: async ({ code }) => code === "K".repeat(12) }, now: () => new Date("2026-12-26T09:00:00Z"), ...over })

test("the page names no service itself, and carries its nonce", () => {
  assert.doesNotMatch(html, /Catalogue|__NONCE__/)
  assert.match(html, /<script nonce="n">/)
})

test("a guest clicks through steps 1 to 4 of any service, and every click shows", async () => {
  const page = open({ workshops: make() })
  await page.settle()
  shows(await page.submit("guest@example.com"), "start")
  assert.match(page.words(), /A mail with your own link is on its way/)
  const on = await page.press("Next step"); assert.notEqual(on.during, on.before)
  shows(await page.submit("Is Dune out?"), "ask")
  assert.match(page.words(), /Nobody answered\. Lending desk has no agent/)
  await page.press("Next step")
  assert.match(page.words(), /Nobody asked for it/)
  shows(await page.press("Next step"), "found")
  shows(await page.pick("late", "yes"), "choose")
  assert.match(page.words(), /Your rule: .*Late books cost a fine/)
  await page.press("Next step")
  assert.match(page.words(), /This step is being built/)
})

test("when the server does not answer, the page says so and a choice goes back to what is saved", async () => {
  let off = true
  const workshops = make()
  const page = open({ workshops, down: () => off })
  await page.settle()
  shows(await page.submit("guest@example.com"), "start, no answer")
  assert.match(page.words(), /could not be reached/)
  off = false
  await page.submit("guest@example.com"); await page.press("Next step"); await page.submit("Is Dune out?"); await page.press("Next step"); await page.press("Next step")
  off = true
  shows(await page.pick("late", "no"), "choose, no answer")
  assert.match(page.words(), /Your choice was not saved/)
  assert.doesNotMatch(page.words(), /Your rule:/)
})

test("the link from the mail opens the workshop and confirms the address; an old link says the workshop is gone", async () => {
  const workshops = make({ id: () => "W".repeat(12) })
  await workshops.start({ email: "guest@example.com" })
  const page = open({ workshops, search: `?w=${"W".repeat(12)}&k=${"K".repeat(12)}` })
  await page.settle()
  assert.match(page.words(), /Your address is confirmed/)
  const old = open({ workshops: make(), search: `?w=${"X".repeat(12)}` })
  await old.settle()
  assert.match(old.words(), /no longer there/)
})
