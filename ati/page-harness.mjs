/**
 * Runs a page's own script with stand-ins for the browser, so a test can press its buttons.
 *
 * It exists for one rule (CLAUDE.md, "Every click shows"): a click changes the screen at once, and again when
 * the answer is there. `press(el)` gives the screen before the click, right after it, and after the answer.
 */
export function runPage(html, { nonce = "n", stored = null, absent = [], all = {}, one = {}, answer = () => ({ status: 200, body: {} }), search = "", hash = "", pathname = "/ati/desk" } = {}) {
  const script = new RegExp(`<script nonce="${nonce}">([\\s\\S]*?)</script>`).exec(html)[1]
  const made = []
  const el = (id = "", over = {}) => {
    const on = {}
    const kids = []
    const attrs = {}
    const me = {
      id, textContent: "", hidden: false, disabled: false, className: "", value: "", placeholder: "", href: "", dataset: {}, style: {}, on, children: kids,
      addEventListener: (ev, fn) => { on[ev] = fn }, click() { return on.click?.({ target: me, preventDefault() {} }) },
      focus() { me.focused = true }, select() {}, scrollIntoView() {}, remove() { me.removed = true },
      appendChild(c) { kids.push(c); return c }, get lastChild() { return kids.at(-1) },
      setAttribute: (k, v) => { attrs[k] = String(v) }, getAttribute: (k) => attrs[k] ?? null, removeAttribute: (k) => { delete attrs[k] },
      querySelector: () => null, querySelectorAll: () => [], closest: (sel) => (over.closest?.[sel] === undefined ? null : over.closest[sel] === "self" ? me : over.closest[sel]),
      ...over.props,
    }
    made.push(me)
    return me
  }
  const byId = {}
  const store = new Map(stored ? [["harbour-desk-key", stored]] : [])
  const calls = []
  const waiting = []
  const docOn = {}
  const world = {
    document: {
      getElementById: (id) => (absent.includes(id) ? null : (byId[id] ??= el(id))),
      querySelector: (sel) => one[sel] ?? null, querySelectorAll: (sel) => all[sel] ?? [],
      addEventListener: (ev, fn) => { docOn[ev] = fn }, createElement: () => el(), createTextNode: (t) => ({ textContent: t }),
      body: el("body"),
    },
    location: { hash, search, pathname, reloads: 0, reload() { world.location.reloads++ } },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    history: { replaceState() {} },
    window: { addEventListener() {} },
    navigator: {},
    setTimeout: (fn) => { world.later.push(fn) },
    URLSearchParams,
    fetch: (path, init = {}) => {
      const body = init.body ? JSON.parse(init.body) : null
      calls.push([path, body])
      return new Promise((resolve, reject) => waiting.push(() => {
        const a = answer(path, body)
        if (a === "down") return reject(new Error("down"))
        resolve({ ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => a.body })
      }))
    },
    later: [],
  }
  new Function(...Object.keys(world), script)(...Object.values(world))
  const tick = () => new Promise((r) => setImmediate(r))
  /** Lets every waiting request answer, and what follows from it. */
  const settle = async () => { for (let i = 0; i < 6; i++) { while (waiting.length) waiting.shift()(); await tick() } }
  /** What a person would see: every element's words and state. */
  const seen = () => JSON.stringify(made.map((e) => [e.textContent, e.hidden, e.disabled, e.className, e.placeholder, e.children.length, !!e.focused]))
  /** Presses something and gives the screen before, right after, and after the answer. */
  const press = async (target, how = (t) => t.click()) => {
    const before = seen()
    const going = how(target)
    await tick()
    const during = seen()
    await settle()
    await going
    return { before, during, after: seen() }
  }
  return { el, byId, $: (id) => world.document.getElementById(id), calls, store, world, settle, seen, press, clickOn: (target) => docOn.click?.({ target }) }
}
