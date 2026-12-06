// Extra tabs on the ATI demo page. Loaded by the page from the ATI server; uses the page's own $, esc and ATI_URL.
(() => {
  const css = `
.onto h3{font:700 .95rem/1.3 var(--sans);margin:0 0 8px}
.onto .src{font:11px var(--mono);border-radius:4px;padding:1px 6px;margin-left:6px;white-space:nowrap}
.src.code{background:#e9e4f7;color:#3d2f7a}.onto a.where{font:11px var(--mono);margin-left:6px;white-space:nowrap}
.src.contract{background:#e3eef7;color:#1f4f7a}.src.observed{background:#dcefe3;color:#1d5a36}.src.team{background:#efe6f7;color:#4e3278}.src.you{background:#fdf1d6;color:#7a5a12}
.onto li{margin:5px 0;font-size:13px}.onto ul{margin:0;padding-left:18px}
.onto li span.seen{display:block;color:var(--mute);font-size:12px}
.onto .state{display:inline-block;font:11px var(--mono);letter-spacing:.06em;padding:2px 8px;border-radius:999px;border:1px solid var(--acc2);color:var(--acc2)}
.onto .state.ok{border-color:var(--ok);color:var(--ok)}
.onto .q{border:1px solid var(--line);border-left:4px solid var(--per);border-radius:8px;padding:10px 12px;font-size:13px;margin-top:10px;background:var(--card)}
.onto .q.done{border-left-color:var(--ok)}.onto .q.gap{border-left-color:var(--bad)}
.onto .q .why{display:block;color:var(--mute);font-size:12px;margin-top:3px}
.onto .q .row{margin-top:8px}
.onto .q .out{background:var(--soft);border-radius:6px;padding:8px 10px;margin-top:8px}
.onto .q .out b{font-weight:650}
.onto .chat{margin-top:8px;border-top:1px dashed var(--line);padding-top:8px}
.onto .msg{margin:6px 0;max-width:62ch}.onto .msg.ai{color:var(--ink)}.onto .msg.you{color:var(--mute);margin-left:2rem}
.onto .msg i{font-style:normal;font:11px var(--mono);color:var(--mute);margin-right:6px}
.onto .chat input,.onto .mode input{font:inherit;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:7px 9px;width:min(100%,34rem)}
.onto .prop{border:1px dashed var(--acc);border-radius:8px;padding:8px 10px;margin-top:8px}
.onto .mode{background:var(--soft);border-radius:8px;padding:8px 12px;font-size:13px;margin:14px 0 4px;display:flex;gap:10px;align-items:center;flex-wrap:wrap}`;
  document.head.appendChild(Object.assign(document.createElement('style'), { textContent: css }));
  if (typeof KINDS === 'object') KINDS.meaning = 'Meaning';

  const button = Object.assign(document.createElement('button'), { className: 'chip', id: 'tab-onto', textContent: 'Ontology' });
  button.setAttribute('aria-pressed', 'false');
  document.querySelector('.tabs').prepend(button); // the explorers' work comes first
  const section = Object.assign(document.createElement('section'), { className: 'health onto', id: 'onto', hidden: true });
  document.querySelector('footer').before(section);

  // What this visitor answered, kept in this browser only (the sandbox). The team's key, if given, too.
  const store = {
    get(k, fallback) { try { return JSON.parse(localStorage.getItem('harbour-' + k)) ?? fallback; } catch { return fallback; } },
    set(k, v) { try { localStorage.setItem('harbour-' + k, JSON.stringify(v)); } catch { /* stays in memory */ } },
  };
  let mine = store.get('answers', {});
  let key = store.get('team-key', '');
  let teamOk = false;
  const chats = {};
  let data = null;

  const src = (s) => `<span class="src ${s}">${{ contract: 'from the contract', observed: 'observed', code: 'from the code', team: 'from the team', you: 'your answer, in this browser only' }[s] ?? 'observed'}</span>`;
  const where = (x) => (x.file && x.line ? `<a class="where" href="https://github.com/MartijnOost/harbour-pilot/blob/main/${encodeURI(x.file)}#L${x.line}" target="_blank" rel="noopener">${esc(x.file.split('/').pop())}:${x.line}</a>` : '');
  const list = (items, row) => (items?.length ? `<ul>${items.map(row).join('')}</ul>` : '<p class="reading">Nothing yet.</p>');
  const when = (iso) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const post = async (path, body) => {
    const r = await fetch(ATI_URL + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
    return j;
  };

  function outcome(a, who) {
    const gap = a.matches_today === false;
    return `<div class="out">${src(who)} <b>${esc(a.text)}</b>` +
      (a.statement && a.value !== 'wording' ? `<div>So the rule is: ${esc(a.statement)}</div>` : '') +
      (a.intent ? `<div>What it is for: ${esc(a.intent)}</div>` : '') +
      (a.matches_today === true ? '<div class="reading">The API already behaves this way. Confirmed as it is.</div>' : '') +
      (gap ? `<div style="margin-top:6px"><b style="color:var(--bad)">The API does not do this today.</b> ${a.ati ? `Sent through the front door as a request to the Promotions &amp; Pricing team: <b>${esc(a.ati.verdict === 'escalate' ? 'to the backlog' : a.ati.verdict)}</b>. ${esc(a.ati.reason ?? '')}` : ''}${who === 'team' ? ' The tester now checks it every run and keeps a GitHub issue open until the API enforces it.' : ' In this sandbox nothing is filed.'}</div>` : '') +
      '</div>';
  }

  function questionHtml(q) {
    const team = q.answered ? { ...q.answered, ati: q.answered.request ? { verdict: 'escalate', reason: '' } : null } : null;
    const own = mine[q.id];
    const shown = team ?? own;
    const chat = chats[q.id];
    let html = `<div class="q ${shown ? (shown.matches_today === false ? 'gap' : 'done') : ''}" data-q="${q.id}"><b>${esc(q.question)}</b><span class="why">${esc(q.about)}${q.why_it_matters ? ' · ' + esc(q.why_it_matters) : ''}</span>`;
    if (team) html += outcome(team, 'team');
    else if (own) html += outcome(own, 'you');
    if (!team || teamOk) {
      html += `<div class="row">${q.yes_no ? `<button class="btn" data-act="yes">Yes</button><button class="btn" data-act="no">No</button>` : ''}<button class="btn" data-act="talk">${chat ? 'Start over' : 'Talk it through'}</button>${own && !team ? '<button class="btn" data-act="clear">Clear my answer</button>' : ''}<span class="reading" data-busy></span></div>`;
    }
    if (chat) {
      html += '<div class="chat">' + chat.messages.map((m) => `<div class="msg ${m.who}"><i>${m.who === 'ai' ? 'AI' : 'you'}</i>${esc(m.text)}</div>`).join('');
      if (chat.proposal) html += `<div class="prop"><div><b>As the API should check it:</b> ${esc(chat.proposal.letter)}</div><div><b>What it is for:</b> ${esc(chat.proposal.intent)}</div><div class="row"><button class="btn pri" data-act="approve">Approve this wording</button><button class="btn" data-act="more">Not quite</button></div></div>`;
      if (!chat.proposal || chat.more) html += `<div class="row"><input type="text" maxlength="500" placeholder="Your answer" data-say aria-label="Your answer"><button class="btn" data-act="say">Send</button></div>`;
      html += '</div>';
    }
    return html + '</div>';
  }

  function view(o, isDraft) {
    return `<div class="hgrid">
      <div class="panel"><h3>Things</h3>${list(o.things, (t) => `<li><b>${esc(t.name)}</b>${src(t.source === 'contract' ? 'contract' : 'observed')}<span class="seen">${esc(t.is)}</span>${(t.key_facts ?? []).map((f) => `<span class="seen">· ${esc(f)}</span>`).join('')}</li>`)}</div>
      <div class="panel"><h3>How they relate</h3>${list(o.relations, (r) => `<li><b>${esc(r.from)}</b> → <b>${esc(r.to)}</b>${src(r.source === 'contract' ? 'contract' : 'observed')}<span class="seen">${esc(r.how)}</span></li>`)}</div>
      <div class="panel"><h3>Rules the API enforces</h3>${list(o.rules, (r) => `<li>${esc(r.statement)}${src(r.source === 'code' ? 'code' : 'observed')}${where(r)}<span class="seen">${esc(r.seen ?? '')}</span></li>`)}</div>
      <div class="panel"><h3>${isDraft ? 'Potential contradictions' : 'Known contradictions'}</h3>${list(o.tensions, (t) => `<li>${esc(t.statement)}<span class="seen">${esc(t.seen ?? '')}</span>${t.in_the_code ? `<span class="seen">${src('code')}${where(t)} ${esc(t.in_the_code)}</span>` : ''}</li>`)}</div>
    </div>`;
  }

  function paint() {
    const { draft, confirmed, team_can_answer, in_force } = data;
    const intro = `<div class="intro" style="padding:0 0 14px"><p>The explorer's first deliverable: what this product's things are, how they relate, and which rules the API enforces. Two explorers draft it: one reads the published contract and probes the behaviour, the other reads the code behind the API. It is redone when any of the three changes. The explorer cannot know what the team meant, so intent is put as questions for the team to answer below. <a href="https://github.com/MartijnOost/harbour-pilot/pulls" target="_blank" rel="noopener">The record on GitHub</a></p></div>`;
    if (!draft && !confirmed) { section.innerHTML = intro + '<p class="reading">The explorer has not drafted an ontology yet.</p>'; return; }
    let html = intro;
    if (in_force?.length) html += `<div class="panel"><h3>In force: ${in_force.length} rule${in_force.length === 1 ? '' : 's'} the team confirmed</h3><p class="reading">ATI holds every change to these, also where the API would still accept it. The QA agent probes against them and the developer agent drafts fixes towards them.</p>${list(in_force, (r) => `<li>${esc(r.statement)}${src('team')}</li>`)}</div>`;
    if (confirmed) html += `<p><span class="state ok">confirmed by the team</span></p>${view(confirmed, false)}`;
    if (draft && (!confirmed || draft.based_on !== confirmed.based_on)) {
      const open = draft.questions.filter((q) => !q.answered).length;
      html += `<p style="margin-top:${confirmed ? 28 : 0}px"><span class="state">${confirmed ? 'new draft: contract or behaviour changed' : 'draft'}</span> <span class="reading">drafted ${esc(when(draft.drafted_at))} from the contract, ${esc(draft.sources?.observed ?? 'probes')}${draft.sources?.code ? ' and ' + esc(draft.sources.code) : ''}</span></p><p style="font-size:14px;max-width:80ch">${esc(draft.summary)}</p>${view(draft, true)}
      <div class="k" style="margin-top:18px">Questions only the team can answer · ${open} open</div>
      <div class="mode">${teamOk ? '<b>You answer as the team.</b> Each answer is confirmed at once and recorded.' : `<span><b>Sandbox.</b> Your answers stay in this browser and change nothing for others.</span>${team_can_answer ? '<span><input type="password" placeholder="Team key" data-key aria-label="Team key" style="width:11rem"> <button class="btn" data-act="key">I am on the team</button></span>' : ''}`}<span class="reading" data-keymsg></span></div>
      ${draft.questions.map(questionHtml).join('') || '<p class="reading">None.</p>'}`;
    }
    section.innerHTML = html;
  }

  async function load() {
    section.innerHTML = '<p class="reading">Loading…</p>';
    try { data = await (await fetch(ATI_URL + '/ati/ontology')).json(); paint(); }
    catch { section.innerHTML = '<p class="reading">Could not reach the front door.</p>'; }
  }

  async function answer(q, body, busy) {
    busy.textContent = 'One moment…';
    try {
      const r = await post('/ati/ontology/answer', { question_id: q.id, key: teamOk ? key : undefined, ...body });
      if (r.mode === 'team') { delete chats[q.id]; await load(); return; }
      if (teamOk) { teamOk = false; key = ''; store.set('team-key', ''); busy.textContent = 'That is not the team key. You are back in the sandbox.'; setTimeout(paint, 2500); return; }
      mine[q.id] = { ...r.answer, ati: r.ati }; store.set('answers', mine); delete chats[q.id]; paint();
    } catch (e) { busy.textContent = e.message; }
  }

  async function talk(q, busy) {
    const chat = chats[q.id];
    busy.textContent = 'The AI is reading what was observed…';
    try {
      const r = await post('/ati/ontology/talk', { question_id: q.id, messages: chat.messages });
      chat.messages.push({ who: 'ai', text: r.say });
      chat.proposal = r.proposal; chat.more = false;
      paint();
    } catch (e) { busy.textContent = e.message; }
  }

  section.addEventListener('click', async (event) => {
    const act = event.target.dataset?.act;
    if (!act) return;
    if (act === 'key') {
      const value = section.querySelector('[data-key]').value.trim();
      const msg = section.querySelector('[data-keymsg]');
      // The key is checked by the server when the first answer is sent; here it is only remembered.
      if (value.length < 8) { msg.textContent = 'That does not look like the team key.'; return; }
      key = value; teamOk = true; store.set('team-key', key); paint(); return;
    }
    const box = event.target.closest('.q');
    const q = data.draft.questions.find((x) => x.id === box.dataset.q);
    const busy = box.querySelector('[data-busy]') ?? box;
    if (act === 'yes' || act === 'no') return answer(q, { value: act }, busy);
    if (act === 'clear') { delete mine[q.id]; store.set('answers', mine); return paint(); }
    if (act === 'talk') { chats[q.id] = { messages: [], proposal: null }; paint(); return talk(q, section.querySelector(`.q[data-q="${q.id}"] [data-busy]`)); }
    if (act === 'more') { chats[q.id].more = true; return paint(); }
    if (act === 'approve') { const p = chats[q.id].proposal; return answer(q, { value: 'wording', letter: p.letter, intent: p.intent, matches_today: p.matches_today }, busy); }
    if (act === 'say') {
      const input = box.querySelector('[data-say]');
      const text = input.value.trim();
      if (!text) return;
      chats[q.id].messages.push({ who: 'you', text }); chats[q.id].proposal = null;
      paint();
      return talk(q, section.querySelector(`.q[data-q="${q.id}"] [data-busy]`));
    }
  });
  section.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target.matches('[data-say]')) event.target.closest('.row').querySelector('[data-act="say"]').click();
  });

  function show() {
    for (const id of ['tab-req', 'tab-health']) $(id).setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-pressed', 'true');
    $('cases').hidden = true; document.querySelector('main').hidden = true; document.querySelector('section.contract').hidden = true; $('health').hidden = true;
    section.hidden = false;
    teamOk = !!key;
    load();
  }
  button.onclick = show;
  for (const id of ['tab-req', 'tab-health']) $(id).addEventListener('click', () => { section.hidden = true; button.setAttribute('aria-pressed', 'false'); });
  if (!['#health', '#requests'].includes(location.hash)) show();
})();
