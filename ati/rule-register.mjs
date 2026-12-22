/**
 * The rules of a service, and how one comes into force.
 *
 * A team's decision is a rule. It does not live in a comment on some ticket: it is proposed here, gets a ticket
 * of its own on the team's board (label "rule"), and comes into force when a named person of the service
 * confirms it at the rules desk. The ticket follows the desk, never the other way round: after the yes the
 * relay moves it to Validated; a rule's ticket that someone put on Validated by hand goes back to In Review.
 *
 * A rule can replace an earlier one. The earlier rule stays in the register as "replaced", with what replaced
 * it, so the history of a decision can be read in one place.
 *
 *   ticket   opens a ticket: ({ product, summary, description, labels, relates }) => { key } or null
 *   follow   lets a rule's ticket follow the desk: (key, confirmed) => { status, moved } or null
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { createHash } from "node:crypto"

const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n)
const same = (a, b) => clip(a, 600).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() === clip(b, 600).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
const BROWSE = "https://transformaitive.atlassian.net/browse/"

export function makeRuleRegister({ file = null, services = {}, ticket = null, follow = null, base = "", now = () => new Date(), log = () => {} } = {}) {
  let rules = []
  try { if (file && existsSync(file)) rules = JSON.parse(readFileSync(file, "utf8")) } catch { rules = [] }
  if (!Array.isArray(rules)) rules = []
  const save = () => { if (file) { try { writeFileSync(file, JSON.stringify(rules, null, 1)) } catch (error) { log(`The rules could not be kept: ${clip(error.message, 100)}`) } } }
  const at = () => now().toISOString()
  const labelOf = (service) => services[service] ?? service
  const deskOf = (rule) => `${base}/ati/desk?service=${rule.service}#${rule.id}`
  const shown = (r) => ({ ...r, desk: deskOf(r), ...(r.ticket ? { ticket_url: BROWSE + r.ticket } : {}) })
  const confirmedListeners = []

  /** Opens the rule's ticket, once. A ticket that could not be opened is tried again on the next look. */
  async function open(rule) {
    if (rule.ticket || !ticket) return
    const earlier = rule.replaces ? rules.find((x) => x.id === rule.replaces) : null
    const description = [
      `A rule of ${labelOf(rule.service)}, proposed ${rule.proposed_by ? `by ${rule.proposed_by}` : "at the rules desk"}.`, "",
      `The rule: ${rule.statement}`,
      ...(earlier ? ["", `It replaces: ${earlier.statement}${earlier.ticket ? ` (${BROWSE}${earlier.ticket})` : ""}`] : []),
      ...(rule.why ? ["", `Why: ${rule.why}`] : []),
      ...(rule.from?.key ? ["", `Where it was decided: ${BROWSE}${rule.from.key}${rule.from.ref ? ` (request ${rule.from.ref})` : ""}`] : []),
      "", `It is not in force yet. A named person of ${labelOf(rule.service)} confirms it at the rules desk: ${deskOf(rule)}`,
      "This ticket follows the desk: it moves to Validated after that yes. Moving it by hand changes nothing.",
    ].join("\n")
    const sent = await Promise.resolve(ticket({
      product: rule.service, summary: `Rule: ${clip(rule.statement, 90)}`, description, labels: ["rule", "needs-person"],
      relates: [rule.from?.key, earlier?.ticket].filter(Boolean),
    })).catch(() => null)
    if (sent?.key) { rule.ticket = sent.key; save(); log(`Rule ${rule.id}: its ticket is ${sent.key}.`) }
    else log(`Rule ${rule.id}: its ticket could not be opened; tried again later.`)
  }

  return {
    get: (id) => { const r = rules.find((x) => x.id === id); return r ? shown(r) : null },
    all: (service) => rules.filter((r) => !service || r.service === service).map(shown),
    inForce: (service) => rules.filter((r) => r.service === service && r.state === "in force").map(shown),
    /** Called with (rule, replaced) each time a rule comes into force. */
    onConfirmed: (fn) => { confirmedListeners.push(fn) },

    /**
     * Proposes a rule. The same rule proposed twice is one rule. Resolves to the rule, or null when nothing
     * can be proposed (no service, no words).
     */
    async propose({ service, statement, why = "", by = "", from = null, replaces = null, details = null } = {}) {
      const text = clip(statement, 400)
      if (!services[service] || text.length < 8) return null
      const had = rules.find((r) => r.service === service && ["proposed", "in force"].includes(r.state) && same(r.statement, text))
      if (had) { await open(had); return shown(had) }
      const earlier = replaces ? rules.find((r) => r.id === replaces && r.service === service && r.state === "in force") : null
      // One change waits per rule: a newer proposal for the same rule takes the place of the one that still waited.
      for (const r of rules) if (earlier && r.state === "proposed" && r.replaces === earlier.id) { r.state = "withdrawn"; r.withdrawn_at = at() }
      const id = "R-" + createHash("sha256").update(`${service}\n${text}\n${at()}`).digest("hex").slice(0, 6).toUpperCase()
      const rule = {
        id, service, statement: text, state: "proposed", proposed_at: at(), ...(by ? { proposed_by: clip(by, 60) } : {}), ...(why ? { why: clip(why, 400) } : {}),
        ...(from?.key ? { from: { key: clip(from.key, 20), ...(from.ref ? { ref: clip(from.ref, 12) } : {}) } } : {}),
        ...(earlier ? { replaces: earlier.id } : {}), ...(Array.isArray(details) ? { details: details.map((d) => clip(d, 40)).slice(0, 20) } : {}),
      }
      rules.push(rule); save()
      log(`Rule ${id} proposed for ${labelOf(service)}: ${clip(text, 140)}`)
      await open(rule)
      return shown(rule)
    },

    /** A named person of the rule's service confirms it. Only then is it in force. Resolves to { status, message, rule }. */
    async confirm(id, person) {
      const rule = rules.find((r) => r.id === id)
      if (!rule) return { status: 404, message: "No rule waits under this address." }
      if (!person || person.service !== rule.service) return { status: 403, message: `Only a named person of ${labelOf(rule.service)} can confirm this rule. Open your own link first.` }
      if (rule.state === "in force") return { status: 409, message: `This rule is in force already, confirmed by ${rule.confirmed_by}.` }
      if (rule.state !== "proposed") return { status: 409, message: "This proposal is not open any more." }
      const replaced = rule.replaces ? rules.find((r) => r.id === rule.replaces && r.state === "in force") ?? null : null
      rule.state = "in force"; rule.confirmed_by = person.name; rule.confirmed_at = at()
      if (replaced) { replaced.state = "replaced"; replaced.replaced_by = rule.id; replaced.replaced_at = at() }
      save()
      log(`Rule ${rule.id} is in force, confirmed by a named person of ${labelOf(rule.service)}${replaced ? `; it replaces ${replaced.id}` : ""}.`)
      if (rule.ticket && follow) {
        const moved = await Promise.resolve(follow(rule.ticket, true)).catch(() => null)
        rule.ticket_follows = !!moved; save()
      }
      for (const fn of confirmedListeners) await Promise.resolve(fn(shown(rule), replaced ? shown(replaced) : null)).catch((error) => log(`After rule ${rule.id}: ${clip(error?.message ?? error, 120)}`))
      return { status: 200, message: replaced ? "Confirmed. The rule is in force and replaces the earlier one." : "Confirmed. The rule is in force.", rule: shown(rule) }
    },

    /** A named person sets a proposal aside. */
    withdraw(id, person) {
      const rule = rules.find((r) => r.id === id)
      if (!rule || rule.state !== "proposed") return { status: 409, message: "Nothing waits here." }
      if (!person || person.service !== rule.service) return { status: 403, message: `Only a named person of ${labelOf(rule.service)} can set this aside.` }
      rule.state = "withdrawn"; rule.withdrawn_at = at(); rule.withdrawn_by = person.name; save()
      return { status: 200, message: "Set aside. Nothing changes.", rule: shown(rule) }
    },

    /**
     * The regular look: tickets that could not be opened are tried again, and every rule's ticket is held to
     * the desk. Returns the tickets that were moved back because someone set them by hand.
     */
    async watch() {
      const back = []
      for (const rule of rules) {
        if (["proposed", "in force"].includes(rule.state)) await open(rule)
        if (!rule.ticket || !follow) continue
        if (rule.state === "proposed" || (rule.state === "in force" && !rule.ticket_follows)) {
          const got = await Promise.resolve(follow(rule.ticket, rule.state === "in force")).catch(() => null)
          if (rule.state === "in force" && got) { rule.ticket_follows = true; save() }
          if (rule.state === "proposed" && got?.moved) { back.push(rule.ticket); log(`Rule ${rule.id}: ${rule.ticket} was set to ${got.was ?? "Validated"} by hand; it is back in review. The yes is given at the desk.`) }
        }
      }
      return back
    },
  }
}

/** One rules desk for every service: the links that switch between them, with the one that is open marked. */
export const DESK_HOME = "promotions-pricing"
export function deskSwitch(services, current) {
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
  return `<nav class="services" aria-label="Services" style="display:flex;flex-wrap:wrap;gap:.5rem;margin:.6rem 0 1rem">${Object.entries(services).map(([id, label]) => `<a href="/ati/desk${id === DESK_HOME ? "" : `?service=${esc(id)}`}"${id === current ? ' aria-current="page"' : ""} style="padding:.35rem .8rem;border-radius:999px;border:1px solid #1d5fbf;text-decoration:none;${id === current ? "background:#1d5fbf;color:#fff" : "color:#1d5fbf"}">${esc(label)}</a>`).join("")}</nav>`
}

/** The rules desk for one service: in force, waiting for a yes, and what was replaced. */
export function rulesPage({ service, label, rules, people = [], nonce = "", canName = false, services = null }) {
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
  const day = (t) => (t ? String(t).slice(0, 10) : "")
  const link = (r) => (r.ticket ? ` · <a href="${esc(r.ticket_url)}" rel="noopener">${esc(r.ticket)}</a>` : "")
  const byId = Object.fromEntries(rules.map((r) => [r.id, r]))
  const card = (r, extra = "") => `<article id="${esc(r.id)}"><p class="rule">${esc(r.statement)}</p>
<p class="meta">${esc(r.id)}${link(r)}${r.from?.key ? ` · decided on <a href="https://transformaitive.atlassian.net/browse/${esc(r.from.key)}" rel="noopener">${esc(r.from.key)}</a>` : ""}${r.replaces && byId[r.replaces] ? ` · replaces: “${esc(byId[r.replaces].statement)}”` : ""}</p>${extra}</article>`
  const waiting = rules.filter((r) => r.state === "proposed")
  const inForce = rules.filter((r) => r.state === "in force")
  const earlier = rules.filter((r) => r.state === "replaced")
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Rules desk · ${esc(label)} · Harbour</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#1c2430}h1{font-size:1.5rem}h2{font-size:1.1rem;margin-top:2rem}article{border:1px solid #d5dbe3;border-radius:10px;padding:.8rem 1rem;margin:.7rem 0}.rule{font-weight:600;margin:0 0 .3rem}.meta{color:#5a6675;font-size:.88rem;margin:0}button{font:inherit;padding:.45rem .9rem;border-radius:8px;border:1px solid #1d5fbf;background:#1d5fbf;color:#fff;cursor:pointer;margin:.6rem .5rem 0 0}button.quiet{background:#fff;color:#1d5fbf}#said{margin:.8rem 0;font-weight:600}textarea,input{font:inherit;width:100%;max-width:34rem;box-sizing:border-box;margin:.2rem 0 .5rem;padding:.35rem}#pname,#pkey{width:12rem}details{margin-top:.6rem}summary{cursor:pointer;color:#1d5fbf}.who{color:#5a6675}</style></head><body>
<p><strong>Rules desk</strong></p>
${services ? deskSwitch(services, service) : ""}
<h1>Rules of ${esc(label)}</h1>
<p class="who" id="who">Open your own link to confirm a rule. Named people here: ${people.length ? people.map((p) => esc(p.name)).join(", ") : "nobody yet"}.</p>
<p id="said" role="status"></p>
<h2>Waiting for a yes (${waiting.length})</h2>
${waiting.map((r) => card(r, `<p class="meta">Proposed ${esc(day(r.proposed_at))}${r.proposed_by ? ` by ${esc(r.proposed_by)}` : ""}${r.why ? ` · ${esc(r.why)}` : ""}</p><button data-do="confirm" data-id="${esc(r.id)}">Confirm this rule</button><button class="quiet" data-do="withdraw" data-id="${esc(r.id)}">Set aside</button>`)).join("") || "<p>Nothing waits.</p>"}
<h2>In force (${inForce.length})</h2>
${inForce.map((r) => card(r, `<p class="meta">Confirmed ${esc(day(r.confirmed_at))} by ${esc(r.confirmed_by)}${r.shop === "follows" ? " · the shop follows this rule" : r.shop === "differs" ? " · <strong>the shop does not follow this rule: what it allows differs</strong>" : ""}</p><details><summary>Change this rule</summary><label>The rule as it should be, in one plain sentence<br><textarea rows="2" maxlength="400" data-for="${esc(r.id)}"></textarea></label><br><label>Why (optional)<br><input maxlength="300" data-why="${esc(r.id)}"></label><br><button data-do="propose" data-id="${esc(r.id)}">Propose the change</button><p class="meta">The change gets its own ticket and waits for a yes here. Until then this rule holds.</p></details>`)).join("") || "<p>No rule is in force yet.</p>"}
${earlier.length ? `<h2>Replaced (${earlier.length})</h2>${earlier.map((r) => card(r, `<p class="meta">Replaced ${esc(day(r.replaced_at))}${byId[r.replaced_by] ? ` by “${esc(byId[r.replaced_by].statement)}”` : ""}</p>`)).join("")}` : ""}
<h2>A new rule</h2>
<label>The rule, in one plain sentence<br><textarea rows="2" maxlength="400" data-for=""></textarea></label><br><button data-do="propose" data-id="">Propose the rule</button>
${canName ? `<h2>Named people</h2><p class="meta">Adding a person takes the team key. The person's own link is shown once, here.</p><label>Name <input id="pname" maxlength="60" autocomplete="off"></label> <label>Team key <input id="pkey" type="password" autocomplete="off"></label> <button id="padd" class="quiet">Add</button><p id="plink" class="meta"></p>` : ""}
<script nonce="${esc(nonce)}">
(() => {
  const STORE = "harbour-desk-me";
  const fromLink = /^#me=([A-Za-z0-9_-]{24,80})$/.exec(location.hash);
  if (fromLink) { try { localStorage.setItem(STORE, fromLink[1]); } catch {} history.replaceState(null, "", location.pathname + location.search); }
  let key = null; try { key = localStorage.getItem(STORE); } catch {}
  const said = document.getElementById("said");
  if (key) fetch("/ati/desk/me", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key }) }).then((r) => r.ok ? r.json() : null).then((j) => { if (j && j.person) document.getElementById("who").textContent = "You are here as " + j.person.name + "."; });
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-do]"); if (!b) return;
    if (!key) { said.textContent = "Open your own link first: only a named person can do this."; return; }
    const body = { key, id: b.dataset.id };
    if (b.dataset.do === "propose") {
      body.statement = (document.querySelector('textarea[data-for="' + b.dataset.id + '"]') || {}).value || "";
      body.why = (document.querySelector('input[data-why="' + b.dataset.id + '"]') || {}).value || "";
      if (body.statement.trim().length < 8) { said.textContent = "Write the rule as one plain sentence first."; return; }
    }
    b.disabled = true;
    const r = await fetch("/ati/desk/rules/" + b.dataset.do, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    said.textContent = j.message || j.error || "That did not work.";
    if (r.ok) setTimeout(() => location.reload(), 900); else b.disabled = false;
  });
  const add = document.getElementById("padd");
  if (add) add.addEventListener("click", async () => {
    const r = await fetch("/ati/desk/people", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: document.getElementById("pkey").value, name: document.getElementById("pname").value, service: ${JSON.stringify(service)} }) });
    const j = await r.json().catch(() => ({}));
    document.getElementById("pkey").value = "";
    const out = document.getElementById("plink"); out.textContent = (j.message || j.error || "That did not work.") + " ";
    if (j.link) { const a = document.createElement("a"); a.href = j.link; a.textContent = "Open your own link (keep it: it is shown only now)"; out.appendChild(a); }
  });
})();
</script></body></html>`
}
