// Extra tabs on the ATI demo page. Loaded by the page from the ATI server; uses the page's own $, esc and ATI_URL.
(() => {
  const css = `
.onto h3{font:700 .95rem/1.3 var(--sans);margin:0 0 8px}
.onto .src{font:11px var(--mono);border-radius:4px;padding:1px 6px;margin-left:6px;white-space:nowrap}
.src.contract{background:#e3eef7;color:#1f4f7a}.src.observed{background:#dcefe3;color:#1d5a36}.src.team{background:#efe6f7;color:#4e3278}
.onto li{margin:5px 0;font-size:13px}.onto ul{margin:0;padding-left:18px}
.onto li span.seen{display:block;color:var(--mute);font-size:12px}
.onto .state{display:inline-block;font:11px var(--mono);letter-spacing:.06em;padding:2px 8px;border-radius:999px;border:1px solid var(--acc2);color:var(--acc2)}
.onto .state.ok{border-color:var(--ok);color:var(--ok)}
.onto .q{border:1px solid var(--line);border-left:4px solid var(--per);border-radius:6px;padding:8px 10px;font-size:13px;margin-top:8px}
.onto .q span{display:block;color:var(--mute);font-size:12px;margin-top:3px}
.onto .q .a{color:var(--ink);margin-top:5px}`;
  document.head.appendChild(Object.assign(document.createElement('style'), { textContent: css }));

  const button = Object.assign(document.createElement('button'), { className: 'chip', id: 'tab-onto', textContent: 'Ontology' });
  button.setAttribute('aria-pressed', 'false');
  document.querySelector('.tabs').appendChild(button);
  const section = Object.assign(document.createElement('section'), { className: 'health onto', id: 'onto', hidden: true });
  document.querySelector('footer').before(section);

  const src = (s) => `<span class="src ${s === 'contract' ? 'contract' : s === 'team' ? 'team' : 'observed'}">${s === 'contract' ? 'from the contract' : s === 'team' ? 'from the team' : 'observed'}</span>`;
  const list = (items, row) => (items?.length ? `<ul>${items.map(row).join('')}</ul>` : '<p class="reading">Nothing yet.</p>');
  const when = (iso) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  function view(o, isDraft) {
    return `<div class="hgrid">
      <div class="panel"><h3>Things</h3>${list(o.things, (t) => `<li><b>${esc(t.name)}</b>${src(t.source ?? 'contract')}<span class="seen">${esc(t.is)}</span>${(t.key_facts ?? []).map((f) => `<span class="seen">· ${esc(f)}</span>`).join('')}</li>`)}</div>
      <div class="panel"><h3>How they relate</h3>${list(o.relations, (r) => `<li><b>${esc(r.from)}</b> → <b>${esc(r.to)}</b>${src(r.source ?? 'contract')}<span class="seen">${esc(r.how)}</span></li>`)}</div>
      <div class="panel"><h3>Rules the API enforces</h3>${list(o.rules, (r) => `<li>${esc(r.statement)}${src(r.source ?? 'observed')}<span class="seen">${esc(r.seen ?? '')}</span></li>`)}</div>
      <div class="panel"><h3>${isDraft ? 'What sits oddly together' : 'Known tensions'}</h3>${list(o.tensions, (t) => `<li>${esc(t.statement)}<span class="seen">${esc(t.seen ?? '')}</span></li>`)}</div>
    </div>
    <div class="k" style="margin-top:16px">${isDraft ? 'Questions only the team can answer' : 'What the team answered'}</div>
    ${(o.questions ?? []).map((q) => `<div class="q"><b>${esc(q.question)}</b><span>${esc(q.about ?? '')}${q.why_it_matters ? ' · ' + esc(q.why_it_matters) : ''}</span>${q.answer ? `<span class="a">${src('team')} ${esc(q.answer)}</span>` : ''}</div>`).join('') || '<p class="reading">None.</p>'}`;
  }

  async function render() {
    section.innerHTML = '<p class="reading">Loading…</p>';
    try {
      const { draft, confirmed } = await (await fetch(ATI_URL + '/ati/ontology')).json();
      const intro = `<div class="intro" style="padding:0 0 14px"><p>The explorer's first deliverable: what this product's things are, how they relate, and which rules the API enforces. It is drafted from two sources only, the published contract and the observed behaviour, and redone when either changes. The explorer cannot know what the team meant, so intent is put as questions. The draft becomes the reference for the tester and the agents once the team confirms it, by merging it <a href="https://github.com/MartijnOost/harbour-pilot/pulls" target="_blank" rel="noopener">on GitHub</a>.</p></div>`;
      if (!draft && !confirmed) { section.innerHTML = intro + '<p class="reading">The explorer has not drafted an ontology yet.</p>'; return; }
      const changed = draft && confirmed && draft.based_on !== confirmed.based_on;
      let html = intro;
      if (confirmed) html += `<p><span class="state ok">confirmed by the team</span> <span class="reading">Promotions &amp; Pricing${confirmed.confirmed_at ? ' · ' + esc(confirmed.confirmed_at) : ''}</span></p>${view(confirmed, false)}`;
      if (draft && (!confirmed || changed)) html += `<p style="margin-top:${confirmed ? 28 : 0}px"><span class="state">${confirmed ? 'new draft: contract or behaviour changed' : 'draft, not yet confirmed'}</span> <span class="reading">drafted ${esc(when(draft.drafted_at))} from the contract and ${esc(draft.sources?.observed ?? 'probes')}</span></p><p class="lede" style="font-size:14px;max-width:80ch">${esc(draft.summary)}</p>${view(draft, true)}`;
      section.innerHTML = html;
    } catch { section.innerHTML = '<p class="reading">Could not reach the front door.</p>'; }
  }

  function show() {
    for (const id of ['tab-req', 'tab-health']) $(id).setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-pressed', 'true');
    $('cases').hidden = true; document.querySelector('main').hidden = true; document.querySelector('section.contract').hidden = true; $('health').hidden = true;
    section.hidden = false;
    render();
  }
  button.onclick = show;
  for (const id of ['tab-req', 'tab-health']) $(id).addEventListener('click', () => { section.hidden = true; button.setAttribute('aria-pressed', 'false'); });
  if (location.hash === '#ontology') show();
})();
