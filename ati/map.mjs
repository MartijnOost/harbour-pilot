/**
 * The map in the cockpit (Martijn, 31 Dec 2026): the landscape map with the settings next to it. A click on a part, an
 * agent or a coloured line shows what it is and brings its settings beside the map.
 *
 * The places and the links are in ontology/map.json: it starts at the published map, and only the facts move a part (evolve.mjs). What the
 * system can say itself is not written there but read here: which parts are wrapped (the calls our agent knows), whether
 * the guardrails are being reshaped (rules kept as data), and what came along each coloured line in the last 30 days.
 *
 * A part has two places since 31 December 2026: where the market is, and how you treat it (evolve.mjs). Where they differ the
 * map shows both, and "What would it take?" asks the opportunity agent for one step. Nobody drags a part.
 *
 * The Genesis agents that work stand in the column Genesis (genesis.mjs); they are not in the file, because they come and go.
 *
 * There is one set of each setting on the page. The map does not copy a card, it moves it: from the list under the map to
 * the place beside it, and back when something else is clicked. Without a script the list is all there is, and it works.
 */
import { readFileSync } from "node:fs"

export const MAP = JSON.parse(readFileSync(new URL("../ontology/map.json", import.meta.url), "utf8"))
export const COLUMNS = ["Genesis", "Custom built", "Product", "Commodity"]
/** The cards of the cockpit that a part can open. */
export const CARDS = { sliders: "The sliders", qa: "How often the QA agent works", watch: "What we watch" }
const DAYS = 30
export const columnOf = (part) => COLUMNS[Math.max(0, Math.min(3, Math.floor(part.evolution * 4)))]

/** untouched, wrapped or being reshaped: from what the system has. `contract`: ati/contract.json; `rules`: the rules kept as data. */
export function stateOf(part, { contract, rules }) {
  if (part.rules_as_data) return rules.length ? "being reshaped" : "wrapped"
  if (part.paths) return part.paths.some((p) => Object.hasOwn(contract.operations, p)) ? "wrapped" : "untouched"
  return part.state ?? "untouched"
}

/** Along which line a request came. A partner's agent, or a typed role from outside, has the kind "agent"; the rest asks as a team. */
export const lineOf = (requester) => (requester?.kind === "agent" ? "client" : "team")

/** What came along each line in the last 30 days, without what the QA agent and the try-outs asked. */
export function cameAlong(audit, now = new Date()) {
  const from = now.getTime() - DAYS * 864e5
  const out = Object.fromEntries(MAP.asks.map((a) => [a.id, { asked: 0, accept: 0, people: 0, refused: 0, questions: 0, escalate: 0 }]))
  for (const e of audit) {
    if (!e?.verdict || !e.request || ["tester", "sandbox", "team"].includes(e.source) || e.visit) continue
    const at = Date.parse(e.at)
    if (!(at >= from && at <= now.getTime())) continue
    const line = out[lineOf(e.requester)]
    line.asked++
    if (Object.hasOwn(line, e.verdict)) line[e.verdict]++
  }
  return out
}
const WENT = { accept: "went ahead", people: "to a person", refused: "went back because of a rule", questions: "went back with a question", escalate: "to the backlog" }
export function cameSays(c) {
  if (!c?.asked) return `No request came this way in the last ${DAYS} days.`
  return `In the last ${DAYS} days ${c.asked} ${c.asked === 1 ? "request" : "requests"} came this way: ${Object.keys(WENT).filter((k) => c[k]).map((k) => `${c[k]} ${WENT[k]}`).join(", ")}.`
}

/** What the page draws: the file, with the state of each part. `facts`: per part what evolve.mjs says, and the market's place follows it. */
export const mapView = ({ contract, rules = [], audit = [], now = new Date(), facts = {}, genesis = [] }) => ({
  parts: [...MAP.parts.map((p) => {
    const f = Object.hasOwn(facts, p.id) ? facts[p.id] : null, moved = f && COLUMNS[f.market.column] !== columnOf(p)
    const q = moved ? { ...p, evolution: (f.market.column + 0.3) / 4 } : p
    return { ...q, state: stateOf(p, { contract, rules }), column: columnOf(q), ...(f ? { facts: f } : {}) }
  }), ...genesis.map((g) => ({ ...g, state: "untouched", column: columnOf(g) }))], links: [...MAP.links, ...genesis.flatMap((g) => g.links.map((to) => [g.id, to]))], asks: MAP.asks, came: cameAlong(audit, now),
})

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
const COLOURS = ["#f08a7a", "#f0b95a", "#4fd1a1"]
const HANDLES = ["A person handles everything", "The AI answers, a person handles a change", "The AI answers and prepares changes"]
const at = (p) => ({ x: Math.round((70 + 990 * p.evolution) * 10) / 10, y: Math.round((590 - 540 * p.visibility) * 10) / 10 })

function drawing({ parts, links, asks }, does, along) {
  const by = Object.fromEntries(parts.map((p) => [p.id, at(p)]))
  const ends = (a, b) => `x1="${by[a].x}" y1="${by[a].y}" x2="${by[b].x}" y2="${by[b].y}"`
  const coloured = new Set(asks.map((a) => `${a.from}>${a.to}`))
  return `<svg viewBox="8 10 1090 622" role="group" aria-label="The map of Harbour">
${COLUMNS.map((c, i) => `<rect x="${70 + i * 247.5}" y="40" width="247.5" height="555" fill="${i % 2 ? "#1b211f" : "#141917"}"/><text class="ax" x="${193.75 + i * 247.5}" y="620" text-anchor="middle">${c}</text>`).join("")}
<text class="ax" x="70" y="30">Visible to the customer</text><text class="ax" x="14" y="620">Hidden</text>
${links.filter(([a, b]) => !coloured.has(`${a}>${b}`)).map(([a, b]) => `<line class="ln" ${ends(a, b)}/>`).join("")}
${asks.map((a) => `<g class="ask" id="g-${a.id}" data-map="${a.id}" tabindex="0" role="button" aria-label="${esc(a.label)}"><line class="grab" ${ends(a.from, a.to)}/><line class="see" ${ends(a.from, a.to)} stroke="${COLOURS[along(a.id).does]}"/></g>`).join("\n")}
${parts.filter((p) => p.facts?.gap).map((p) => { const { x, y } = by[p.id], to = Math.round((70 + 990 * (p.facts.treated.column + 0.5) / 4) * 10) / 10; return `<g class="own" id="own-${p.id}"><line x1="${to + 7}" y1="${y}" x2="${x - 14}" y2="${y}"/><circle cx="${to}" cy="${y}" r="6"><title>${esc(p.label)}: how you treat it</title></circle></g>` }).join("\n")}
${parts.map((p) => {
    const { x, y } = by[p.id], set = !!p.opens, fill = set ? "#4fd1a1" : "#66756e"
    const ring = p.state === "untouched" ? "" : `<circle cx="${x}" cy="${y}" r="12" fill="none" stroke="${p.id === "promotions" ? COLOURS[does] : "#66756e"}" stroke-width="2.5"/>`
    const mark = p.kind === "agent" ? `<path d="M${x} ${y - 10}l10 10-10 10-10-10Z" fill="${set ? fill : "#0f1211"}" stroke="${set ? fill : "#a3b0aa"}" stroke-width="2"/>` : `<circle cx="${x}" cy="${y}" r="7" fill="${fill}"/>`
    const left = p.label_at === "left"
    return `<g class="pt" id="g-${p.id}" data-map="${p.id}" tabindex="0" role="button" aria-label="${esc(p.label)}"><circle class="sel" cx="${x}" cy="${y}" r="18"/>${ring}${mark}<text x="${x + (left ? -16 : 18)}" y="${y + (p.label_at === "up" ? -6 : 4.5)}"${left ? ' text-anchor="end"' : ""}>${esc(p.label)}</text><circle class="hit" cx="${x}" cy="${y}" r="${set || p.kind === "agent" ? 20 : 11}"/></g>`
  }).join("\n")}
</svg>`
}

const STATE = { wrapped: "Wrapped", "being reshaped": "Being reshaped", untouched: "Not wrapped" }
const day = (at) => esc(String(at ?? "").slice(0, 10)), out = (url, words) => `<a href="${esc(url)}" rel="noopener noreferrer">${esc(words)}</a>`
const SAID = { explore: "explore it", no: "no", later: "not now" }
/** The advice of the last look, and where it stands. */
function lastHtml({ last, item }, sure) {
  if (!last) return '<p class="muted small">Nobody asked yet.</p>'
  if (last.failed) return `<p class="small">${esc(last.failed)}</p>`
  const a = last.advice, stands = !item ? "" : item.answer ? `${esc(item.answer.by)} said: ${esc(SAID[item.answer.said] ?? item.answer.said)}.${item.answer.ticket ? ` ${out(`https://transformaitive.atlassian.net/browse/${item.answer.ticket}`, `Ticket ${item.answer.ticket}`)}` : ""}`
    : item.asked ? `The team is asked. <a href="/ati/suggestions#s-${esc(item.id)}">Answer it under Suggestions</a>` : item.sure === null ? "TypeSafe still has to check it." : item.sure < sure ? `TypeSafe is only ${Math.round(item.sure * 100)}% sure of this advice, so the team is not asked.` : "It waits until the team has room for one more question."
  return `${a ? `<p><strong>${a.kind === "leave" ? "Leave it here." : esc(a.step)}</strong></p><p>${esc(a.kind === "leave" ? `${a.step} ${a.why}` : a.why)}</p>${a.says ? `<p class="small"><span class="muted">What its own agent says: </span>${esc(a.says)}</p>` : ""}` : `<p>${esc(last.says)}</p>`}<p class="small">${stands} <span class="muted">Looked on ${day(last.at)}${last.by ? `, asked by ${esc(last.by)}` : ""}.${last.seen === "off" ? " It did not look outside." : last.seen === "nothing" ? " It found nothing outside that it is sure of." : ""}</span></p>`
}
/** The two places of a part with the facts behind them, and the question what it would take. */
function placeHtml(p, sure) {
  const f = p.facts
  if (!f) return ""
  const m = f.market
  return `<h3 class="part">Where the market is: ${COLUMNS[m.column]}</h3>
${m.found.length ? `<ul class="notes">${m.found.map((x) => `<li>${esc(x.says)}<br><span class="muted">${out(x.url, x.site)}: “${esc(x.sentence)}”</span></li>`).join("")}</ul><p class="tiny muted">Read on ${day(f.read)}.</p>` : `<p class="small muted">From ${out("https://transformaitive.com/harbour-map", "the published map")}.</p>`}
<h3 class="part">How you treat it: ${f.treated ? COLUMNS[f.treated.column] : "not known"}</h3>
<p class="small">${f.treated ? `${esc(f.treated.says)} ${out(f.treated.url, "Where that stands")}` : "The system cannot say it: this part is outside it."}</p>
${f.gap ? `<p class="rule">${esc(f.gap)}</p>` : ""}${f.moves.map((v) => `<p class="small">${v.which === "market" ? "The market" : "How you treat it"} went from ${COLUMNS[v.from]} to ${COLUMNS[v.to]} on ${day(v.at)}. ${esc(v.why)}</p>`).join("")}
<h3 class="part">The next step to the right</h3>
<div id="last-${p.id}">${lastHtml(f, sure)}</div>
<div class="acts"><button class="btn" type="button" id="take-${p.id}" disabled>What would it take?</button></div>
<p id="said-take-${p.id}" class="said" role="status" hidden></p>`
}
const NOTHING = { wrapped: "No settings of its own yet: no agent takes requests for this part.", untouched: "Nothing to set: this part is not wrapped." }
/** The settings of one line. The sliders start where the part stands: stricter only. */
function lineForm(a, part, now, DOES) {
  const range = (id, label, min, max, step, value, says) => `<label for="${id}"><strong>${esc(label)}</strong></label><input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${value}" disabled style="width:100%"><p class="small" id="${id}-says" aria-live="polite">${esc(says)}</p>`
  return `${range(`l-${a.id}-does`, "Who handles these requests", 0, part.does, 1, now.does, DOES[now.does])}
${range(`l-${a.id}-sure`, "Sure enough to go ahead", part.sure, 0.95, 0.05, now.sure, now.sure.toFixed(2))}
<p class="small muted">${now.does === part.does && now.sure === part.sure ? "This line follows Promotions and campaigns." : `Stricter than Promotions and campaigns, which goes ahead from ${part.sure.toFixed(2)}: ${esc(DOES[part.does])}`} It can be stricter, never looser. “Counts as no” is the same for everyone.</p>
<p id="said-${a.id}" class="said" role="status" hidden></p>
<div class="acts"><button class="btn plain" type="button" id="look-${a.id}" disabled>What would this have done?</button> <button class="btn" type="button" id="apply-${a.id}" disabled>Apply now</button> <button class="btn plain" type="button" id="follow-${a.id}" disabled>Follow the part again</button></div>
<div id="replay-${a.id}" class="small" style="margin-top:12px"></div>`
}

function beside(view, settings, along, DOES) {
  const box = (id, small, title, body) => `<div class="beside" id="m-${id}" hidden><p class="tiny muted">${esc(small)}</p><h2>${esc(title)}</h2>${body}</div>`
  return [
    ...view.parts.map((p) => box(p.id, `${p.kind === "agent" ? "Agent" : p.state === "untouched" && p.opens ? "Part" : STATE[p.state]} · ${p.column}`, p.label,
      `<p>${esc(p.says ?? NOTHING[p.state] ?? NOTHING.wrapped)}</p>${view.asks.filter((a) => a.from === p.id).map((a) => `<p class="small">${esc(cameSays(view.came[a.id]))}</p>`).join("")}${p.link ? `<p class="small"><a href="${esc(p.link[0])}">${esc(p.link[1])}</a></p>` : ""}${placeHtml(p, settings.watch?.sure ?? 0.7)}`)),
    ...view.asks.map((a) => box(a.id, "From one part to the other", a.label, `<p>${esc(a.says)}</p><p>${esc(cameSays(view.came[a.id]))}</p>${lineForm(a, settings, along(a.id), DOES)}`)),
  ].join("\n")
}

/** The map with the place beside it. The cards stay in the list under it until one is asked for. */
export const mapCard = (view, settings, along, DOES) => `<section class="onmap" id="map" aria-label="The map">
<div class="card draw">${drawing(view, settings.does, along)}</div>
<div class="card side" id="map-side"><p id="map-hint" class="muted">Click a part, an agent or a coloured line. What can be set there comes here.</p>
${beside(view, settings, along, DOES)}
<div id="map-slot"></div></div>
<p class="mapkey small">${[2, 1, 0].map((n) => `<span><i style="border-color:${COLOURS[n]}"></i>${HANDLES[n]}</span>`).join("")}<span class="muted">Green has settings. A ring is a wrapped part, a diamond an agent. An open circle is how you treat a part, where that is behind the market.</span></p>
</section>`
/** A card in the list, which the map can take beside it. */
export const inList = (id, html) => `<div id="home-${id}">${html}</div><p class="muted small away" id="away-${id}" hidden>${esc(CARDS[id])}: now beside the map.</p>`

export const MAP_STYLE = `
.onmap{display:grid;grid-template-columns:minmax(0,1fr) minmax(320px,400px);gap:14px;align-items:start;margin:0 0 20px}
.draw{padding:8px;overflow-x:auto}.draw svg{display:block;width:100%;min-width:800px;height:auto}
.side{max-height:82vh;overflow-y:auto}.beside p{margin:4px 0 8px}#map-slot .card{border:0;padding:12px 0 0;margin:0!important;background:none}#map-slot .item{flex-basis:100%}
.mapkey{display:flex;flex-wrap:wrap;gap:4px 18px;grid-column:1/-1}.mapkey i{display:inline-block;width:26px;border-top:4px solid;border-radius:2px;vertical-align:middle;margin-right:7px}
.draw text{fill:#c4cec9;font-size:13px;paint-order:stroke;stroke:#161b19;stroke-width:4px}.draw .ax{fill:#a3b0aa;font-size:14px;stroke:none}
.ln{stroke:#34403b}.hit{fill:transparent}.sel{fill:none;stroke:none;stroke-width:2}.pt,.ask{cursor:pointer}.pt:focus,.ask:focus{outline:none}
.pt:hover text,.pt[aria-pressed=true] text{fill:#fff}.pt[aria-pressed=true] .sel,.pt:focus-visible .sel{stroke:#fff}
.grab{stroke:transparent;stroke-width:20}.see{stroke-width:4;stroke-linecap:round}.ask:hover .see,.ask[aria-pressed=true] .see{stroke-width:8}.ask:focus-visible .see{stroke:#fff}
.own line{stroke:#a3b0aa;stroke-width:1.5;stroke-dasharray:4 5}.own circle{fill:#0f1211;stroke:#a3b0aa;stroke-width:2}.side .part{margin:18px 0 6px}
.away{margin:14px 0}
@media(max-width:1000px){.onmap{grid-template-columns:minmax(0,1fr)}.side{max-height:none}}`

/** The map's part of the page's script. It uses the page's `$`, `busy`, `change` and `lookBack`. `linesOn()` opens the lines for an expert. The choice stands in the address, so it is still there after a change. */
export const mapScript = (view, DOES) => `
  const MAP = ${JSON.stringify(Object.fromEntries([...view.parts.map((p) => [p.id, p.opens ?? null]), ...view.asks.map((a) => [a.id, null])])).replace(/</g, "\\u003c")};
  let picked = null, beside = null;
  const pick = (id, keep = true) => {
    if (!Object.hasOwn(MAP, id) || id === picked) return;
    if (picked) { $("m-" + picked).hidden = true; $("g-" + picked).setAttribute("aria-pressed", "false"); }
    picked = id; $("map-hint").hidden = true; $("m-" + id).hidden = false; $("g-" + id).setAttribute("aria-pressed", "true");
    const card = MAP[id];
    if (card !== beside) {
      if (beside) { $("home-" + beside).appendChild($(beside)); $("away-" + beside).hidden = true; }
      if (card) { $("map-slot").appendChild($(card)); $("away-" + card).hidden = false; }
      beside = card;
    }
    $("map-side").scrollTop = 0;
    if (keep && window.innerWidth <= 1000) $("map-side").scrollIntoView({ block: "start", behavior: "smooth" });
    if (keep) try { history.replaceState(null, "", "#at-" + id); } catch {}
  };
  Object.keys(MAP).forEach((id) => {
    $("g-" + id).addEventListener("click", () => pick(id));
    $("g-" + id).addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(id); } });
  });
  const LINES = ${JSON.stringify(view.asks.map((a) => a.id))}, STOPS = ${JSON.stringify(DOES)};
  LINES.forEach((id) => {
    const el = (k) => $("l-" + id + "-" + k), own = () => ({ lines: { [id]: { does: Number(el("does").value), sure: Number(el("sure").value) } } });
    el("does").addEventListener("input", () => { $("l-" + id + "-does-says").textContent = STOPS[Number(el("does").value)]; $("replay-" + id).textContent = ""; });
    el("sure").addEventListener("input", () => { $("l-" + id + "-sure-says").textContent = Number(el("sure").value).toFixed(2); $("replay-" + id).textContent = ""; });
    $("look-" + id).addEventListener("click", () => lookBack($("look-" + id), $("replay-" + id), own()));
    $("apply-" + id).addEventListener("click", () => change($("apply-" + id), "Applying…", "/ati/cockpit/set", own(), $("said-" + id)));
    $("follow-" + id).addEventListener("click", () => change($("follow-" + id), "Taking it back…", "/ati/cockpit/set", { lines: { [id]: { does: null, sure: null } } }, $("said-" + id), " This line follows the part again."));
  });
  const linesOn = () => LINES.forEach((id) => ["l-" + id + "-does", "l-" + id + "-sure", "look-" + id, "apply-" + id, "follow-" + id].forEach((x) => { $(x).disabled = false; }));
  const TAKE = ${JSON.stringify(view.parts.filter((p) => p.facts).map((p) => p.id))};
  // The look takes a minute or two, so the page asks how it stands until it is done.
  const wait = (id, box, n = 0) => setTimeout(async () => {
    const { ok, j } = await post("/ati/map/look", { part: id }).catch(() => ({ ok: false, j: {} }));
    if (ok && !j.going) { box.className = "said ok"; box.textContent = "The answer is there. Showing it…"; setTimeout(() => location.reload(), 1200); return; }
    if (n >= 40) { box.className = "said no"; box.textContent = "It takes longer than usual. Look at this page again in a few minutes."; $("take-" + id).disabled = false; return; }
    wait(id, box, n + 1);
  }, 5000);
  TAKE.forEach((id) => $("take-" + id).addEventListener("click", async () => {
    const b = $("take-" + id), box = $("said-take-" + id), was = b.textContent;
    b.disabled = true; b.textContent = "Asking…"; box.hidden = false; box.className = "said busy"; box.textContent = "Asking the opportunity agent…";
    const { ok, j } = await post("/ati/map/ask", { part: id }).catch(() => ({ ok: false, j: { error: "The server did not answer. Try again." } }));
    b.textContent = was; box.className = "said " + (!ok ? "no" : j.going ? "busy" : "ok"); box.textContent = ok ? j.message : j.error || "That did not work.";
    if (ok && j.going) wait(id, box); else b.disabled = false;
  }));
  const takeOn = () => TAKE.forEach((id) => { $("take-" + id).disabled = false; });
  const asked = /^#at-(.+)$/.exec(String(location.hash));
  pick(asked && Object.hasOwn(MAP, asked[1]) ? asked[1] : "promotions", false);
`
