/**
 * People and roles: who signed in to Harbour, and what each may do. Only an admin sees it.
 * A person signs in once; from then on they stand here and can be given a role. The rights themselves are held by
 * the server (accounts.mjs): what this page hides is hidden for clarity, not for safety.
 */
import { ROLES } from "./accounts.mjs"
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])
const day = (iso) => esc(String(iso ?? "").slice(0, 10))

export function peoplePage({ me, people = [], byMail = [], log = [], mail = true, services = {} }, { style = "", nonce = "" } = {}) {
  const top = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>People and roles · Harbour</title><style>${style}
select{font:inherit;min-height:44px;padding:8px 12px;border-radius:8px;border:1px solid #3b4a44;background:#0f1211;color:#e9eeeb}
.who{padding:14px 0;border-top:1px solid #26302c}.who:first-of-type{border-top:0}.set{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:8px}
.set label{display:inline-flex;gap:6px;align-items:center;margin:0}.set input[type=checkbox]{width:auto;min-height:0}.said.busy{background:#22303a;color:#bcd7ea}.btn[disabled]{opacity:.6;cursor:progress}
.page{max-width:60rem}.card{margin-bottom:14px}</style></head>
<body><div class="page"><header class="top"><div><span class="brand">People and roles</span><span class="muted">Harbour</span></div>
<div class="me"><span class="small soft">${me ? `You are here as ${esc(me.name)}.` : "Not signed in."}</span> <a class="small" href="/ati/control">Control room</a> <a class="small" href="/ati/signin?to=/ati/people">Sign in or out</a></div></header>`
  if (!me?.admin) return `${top}<section class="card"><h1>${me ? "Only an admin sees this page" : "Sign in first"}</h1><p class="soft">${me ? "Your role does not include giving roles." : "This page shows who may do what in Harbour. It is for admins."}</p></section></div></body></html>`

  const mayChange = (p) => p.role !== "super" && (p.role !== "admin" || me.super)
  const roles = Object.entries(ROLES).filter(([id]) => id !== "admin" || me.super)
  const says = (p) => (p.role === "super" ? "Super admin: everything" : p.role === "member" ? `Team member for ${p.services.map((s) => services[s]).join(", ")}` : ROLES[p.role] ?? "No role yet")
  const row = (p) => `<div class="who" data-person="${esc(p.id)}"><strong>${esc(p.name)}</strong> <span class="muted small">${esc(says(p))} · first signed in ${day(p.since)}</span>
${mayChange(p) ? `<div class="set"><select data-role aria-label="Role of ${esc(p.name)}"><option value="">No role</option>${roles.map(([id, label]) => `<option value="${id}"${p.role === id ? " selected" : ""}>${label}</option>`).join("")}</select>
<span data-services${p.role === "member" ? "" : " hidden"}>${Object.entries(services).map(([id, label]) => `<label class="small"><input type="checkbox" value="${esc(id)}"${p.services.includes(id) ? " checked" : ""}> ${esc(label)}</label>`).join(" ")}</span>
<button class="btn plain" type="button" data-save>Save</button></div>` : ""}<p class="said" role="status" data-said hidden></p></div>`
  const waiting = people.filter((p) => !p.role), known = people.filter((p) => p.role)
  return `${top}
<section class="card"><h1>${waiting.length === 0 ? "Everyone who signed in has a role" : waiting.length === 1 ? "1 person has no role yet" : `${waiting.length} people have no role yet`}</h1>
<p class="soft">Someone new signs in with Microsoft once, and then stands here. Without a role they can do nothing.</p>${waiting.map(row).join("")}</section>
<section class="card"><h2>With a role</h2>${known.length ? known.map(row).join("") : '<p class="muted">Nobody yet.</p>'}</section>
<section class="card"><h2>Signing in by mail</h2><p class="sub">For someone without a Microsoft account here. The one-time link goes to the team's mailbox.</p>
${byMail.map((p) => `<div class="who" data-named="${esc(p.name)}"><strong>${esc(p.name)}</strong> <span class="muted small">${Object.keys(services).every((s) => p.services.includes(s)) ? "Admin: named for everything" : `Team member for ${esc(p.services.map((s) => services[s] ?? s).join(", "))}`} · since ${day(p.since)}</span>
<div class="set"><button class="btn plain" type="button" data-unname>Remove</button></div><p class="said" role="status" data-said hidden></p></div>`).join("") || '<p class="muted">Nobody yet.</p>'}
<h3>Add a person</h3><div class="set"><label for="newname" class="small">Name</label><input id="newname" type="text" maxlength="40" autocomplete="off" style="flex:1;min-width:12rem"></div>
<div class="set" id="newfor">${Object.entries(services).map(([id, label]) => `<label class="small"><input type="checkbox" value="${esc(id)}"> ${esc(label)}</label>`).join(" ")}</div>
<div class="set"><button id="newadd" class="btn plain" type="button">Add this person</button></div><p id="newsaid" class="said" role="status" hidden></p></section>
<section class="card"><h2>What a role may do</h2><ul class="notes"><li>Admin: everything in every service and the cockpit, and giving roles. May choose and approve the same rule; the record says so.</li><li>Team member: chooses and approves rules for their own service, never their own choice.</li><li>Reader: looks, and changes nothing.</li><li>Only the super admin names admins and switches the mail link.</li></ul></section>
<section class="card"><h2>Signing in by mail</h2><p class="sub">${mail ? "On. The link goes to the team's mailbox and never gives the super admin role." : "Off. People sign in with Microsoft."}</p>
${me.super ? `<div class="set"><button id="mail" class="btn plain" type="button" data-on="${mail ? "no" : "yes"}">${mail ? "Switch it off" : "Switch it on"}</button></div><p id="mailsaid" class="said" role="status" hidden></p>` : ""}</section>
<section class="card"><h2>Changes</h2>${log.length ? `<ul class="notes">${log.map((l) => `<li>${esc(String(l.at).slice(0, 16).replace("T", " "))} UTC · ${esc(l.by)}: ${esc(l.what)}</li>`).join("")}</ul>` : '<p class="muted">No change yet.</p>'}</section>
</div>
<script nonce="${esc(nonce)}">
(() => {
  const send = async (b, out, doing, path, body) => {
    const note = (kind, text) => { out.hidden = false; out.className = "said " + kind; out.textContent = text; };
    const was = b.textContent; b.disabled = true; b.textContent = doing; note("busy", "Asking the server to keep this…");
    const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => ({ ok: false, json: async () => ({ error: "The server did not answer. Try again." }) }));
    const j = await r.json().catch(() => ({}));
    b.disabled = false; b.textContent = was;
    note(r.ok ? "ok" : "no", r.ok ? j.message + " Showing the page as it is now…" : j.error || "That did not work.");
    if (r.ok) setTimeout(() => location.reload(), 1200);
  };
  for (const box of document.querySelectorAll("[data-person]")) {
    const role = box.querySelector("[data-role]"); if (!role) continue;
    const services = box.querySelector("[data-services]"), save = box.querySelector("[data-save]");
    role.addEventListener("change", () => { services.hidden = role.value !== "member"; });
    save.addEventListener("click", () => send(save, box.querySelector("[data-said]"), "Saving…", "/ati/people/role", { id: box.getAttribute("data-person"), role: role.value, services: [...services.querySelectorAll("input")].filter((i) => i.checked).map((i) => i.value) }));
  }
  for (const box of document.querySelectorAll("[data-named]")) {
    const b = box.querySelector("[data-unname]");
    b.addEventListener("click", () => send(b, box.querySelector("[data-said]"), "Removing…", "/ati/people/unname", { name: box.getAttribute("data-named") }));
  }
  const add = document.getElementById("newadd");
  add.addEventListener("click", () => {
    const name = document.getElementById("newname").value.trim(), out = document.getElementById("newsaid");
    const chosen = [...document.getElementById("newfor").querySelectorAll("input")].filter((i) => i.checked).map((i) => i.value);
    if (!name || !chosen.length) { out.hidden = false; out.className = "said no"; out.textContent = name ? "Choose at least one service." : "Type the name first."; return; }
    send(add, out, "Adding…", "/ati/people/name", { name, services: chosen });
  });
  const mail = document.getElementById("mail");
  if (mail) mail.addEventListener("click", () => send(mail, document.getElementById("mailsaid"), "Changing…", "/ati/people/mail", { on: mail.getAttribute("data-on") === "yes" }));
})();
</script></body></html>`
}
