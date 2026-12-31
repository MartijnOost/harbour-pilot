/**
 * The map in the cockpit (Martijn, 31 Dec 2026): the landscape map with the settings next to it. A click on a part, an
 * agent or a coloured line shows what it is and brings its settings beside the map.
 *
 * The places and the links are in ontology/map.json: a place is a claim about the business, so people decide it. What the
 * system can say itself is not written there but read here: which parts are wrapped (the calls our agent knows), whether
 * the guardrails are being transformed (rules kept as data), and what came along each coloured line in the last 30 days.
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

/** untouched, wrapped or being transformed: from what the system has. `contract`: ati/contract.json; `rules`: the rules kept as data. */
export function stateOf(part, { contract, rules }) {
  if (part.rules_as_data) return rules.length ? "being transformed" : "wrapped"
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
    if (!e?.verdict || !e.request || ["tester", "sandbox", "team"].includes(e.source)) continue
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

/** What the page draws: the file, with the state of each part. */
export const mapView = ({ contract, rules = [], audit = [], now = new Date() }) => ({
  parts: MAP.parts.map((p) => ({ ...p, state: stateOf(p, { contract, rules }), column: columnOf(p) })), links: MAP.links, asks: MAP.asks, came: cameAlong(audit, now),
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
${parts.map((p) => {
    const { x, y } = by[p.id], set = !!p.opens, fill = set ? "#4fd1a1" : "#66756e"
    const ring = p.state === "untouched" ? "" : `<circle cx="${x}" cy="${y}" r="12" fill="none" stroke="${p.id === "promotions" ? COLOURS[does] : "#66756e"}" stroke-width="2.5"/>`
    const mark = p.kind === "agent" ? `<path d="M${x} ${y - 10}l10 10-10 10-10-10Z" fill="${set ? fill : "#0f1211"}" stroke="${set ? fill : "#a3b0aa"}" stroke-width="2"/>` : `<circle cx="${x}" cy="${y}" r="7" fill="${fill}"/>`
    const left = p.label_at === "left"
    return `<g class="pt" id="g-${p.id}" data-map="${p.id}" tabindex="0" role="button" aria-label="${esc(p.label)}"><circle class="sel" cx="${x}" cy="${y}" r="18"/>${ring}${mark}<text x="${x + (left ? -16 : 18)}" y="${y + (p.label_at === "up" ? -6 : 4.5)}"${left ? ' text-anchor="end"' : ""}>${esc(p.label)}</text><circle class="hit" cx="${x}" cy="${y}" r="${set || p.kind === "agent" ? 20 : 11}"/></g>`
  }).join("\n")}
</svg>`
}

const STATE = { wrapped: "Wrapped", "being transformed": "Being transformed", untouched: "Not wrapped" }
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
      `<p>${esc(p.says ?? NOTHING[p.state] ?? NOTHING.wrapped)}</p>${view.asks.filter((a) => a.from === p.id).map((a) => `<p class="small">${esc(cameSays(view.came[a.id]))}</p>`).join("")}${p.link ? `<p class="small"><a href="${esc(p.link[0])}">${esc(p.link[1])}</a></p>` : ""}`)),
    ...view.asks.map((a) => box(a.id, "From one part to the other", a.label, `<p>${esc(a.says)}</p><p>${esc(cameSays(view.came[a.id]))}</p>${lineForm(a, settings, along(a.id), DOES)}`)),
  ].join("\n")
}

/** The map with the place beside it. The cards stay in the list under it until one is asked for. */
export const mapCard = (view, settings, along, DOES) => `<section class="onmap" id="map" aria-label="The map">
<div class="card draw">${drawing(view, settings.does, along)}</div>
<div class="card side" id="map-side"><p id="map-hint" class="muted">Click a part, an agent or a coloured line. What can be set there comes here.</p>
${beside(view, settings, along, DOES)}
<div id="map-slot"></div></div>
<p class="mapkey small">${[2, 1, 0].map((n) => `<span><i style="border-color:${COLOURS[n]}"></i>${HANDLES[n]}</span>`).join("")}<span class="muted">Green has settings. A ring is a wrapped part, a diamond an agent.</span></p>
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
  const asked = /^#at-(.+)$/.exec(String(location.hash));
  pick(asked && Object.hasOwn(MAP, asked[1]) ? asked[1] : "promotions", false);
`
