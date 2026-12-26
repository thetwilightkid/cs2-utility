// Data lives in data/lineups.json and data/maps.json. tools/lineup.py writes the first one.
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const TYPES = { smoke: 'Smoke', flash: 'Flash', molotov: 'Molotov', he: 'HE', decoy: 'Decoy' };
const ICONS = {
  smoke: '<path d="M7 18a4 4 0 0 1-.6-7.9A5.5 5.5 0 0 1 17 8.6 4.8 4.8 0 0 1 17.500 18z" fill="currentColor"/>',
  flash: '<path d="M12 1l2.300 6.200L20 4l-3.200 5.700L23 12l-6.200 2.300L20 20l-5.700-3.200L12 23l-2.300-6.200L4 20l3.200-5.700L1 12l6.200-2.300L4 4l5.700 3.200z" fill="currentColor"/>',
  molotov: '<path d="M12 1c1 5 7 7 7 13.500A7 7 0 0 1 12 22a7 7 0 0 1-7-7.500C5 11 7 9.500 8 7c1 1 1.500 2 1.600 3.500C11.500 8 12.500 5 12 1z" fill="currentColor"/>',
  he: '<path d="M10 2h5v3h-2v1.300a8 8 0 1 1-3 0zM16 3l4 3-1 1.500-4-3z" fill="currentColor"/>',
  decoy: '<path d="M4 9v6h4l6 5V4L8 9zM17 8a5 5 0 0 1 0 8M19 5a9 9 0 0 1 0 14" fill="none" stroke="currentColor" stroke-width="2"/>'
};
const icon = t => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[t]}</svg>`;
// Russian and slang words people type -> words used in the data
const ALIAS = { окно: 'window', коннектор: 'connector', кон: 'connector', con: 'connector', conn: 'connector', шорт: 'short', кэт: 'short', cat: 'short', catwalk: 'short', лонг: 'long', мид: 'mid', middle: 'mid', дым: 'smoke', смок: 'smoke', флешка: 'flash', флеш: 'flash', молик: 'molotov', молотов: 'molotov', molly: 'molotov', molo: 'molotov', мираж: 'mirage', инферно: 'inferno', анубис: 'anubis', нюк: 'nuke', даст: 'dust', d2: 'dust', эншент: 'ancient', древний: 'ancient', кэш: 'cache', оверпасс: 'overpass', хевен: 'heaven', рампа: 'ramp', банан: 'banana', спавн: 'spawn', market: 'kitchen', маркет: 'kitchen', лестница: 'stairs', джангл: 'jungle', пещера: 'cave', пончик: 'donut' };

const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('cs2u_' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('cs2u_' + k, JSON.stringify(v)); } catch {} }
};
let MAPS = [], ALL = [];
const S = { view: 'find', map: store.get('map', 'mirage'), type: '', side: '', q: '', spot: null, id: null, shot: 'aim', lower: false };
const known = store.get('known', {});          // id -> 1
const box = store.get('box', {});              // id -> {n: step, due: ms}
const STEPS = [0, 1, 3, 7, 14, 30];            // days until a remembered lineup comes back
const DAY = 864e5;

const map = () => MAPS.find(m => m.id === S.map);
const byId = id => ALL.find(l => l.id === id);
const pct = (m, p) => p && [(p[0] - m.x) / m.s / 10.24, (m.y - p[1]) / m.s / 10.24];
const fromPct = (m, l) => l.pos ? pct(m, l.pos) : l.fromPct;
const mine = l => !!l.media;

function keys(t) {
  const k = [];
  if (t.crouch === 'hold') k.push('<kbd>CTRL</kbd>');
  if (t.crouch === 'aim') k.push('<kbd title="Crouch to aim, then stand up">CTRL to aim</kbd>');
  if (t.move) k.push(`<kbd>${{ w: 'W', step: 'W one step', run: 'W run' }[t.move]}</kbd>`);
  if (t.jump) k.push('<kbd class="j">JUMP</kbd>');
  k.push({ L: '<kbd>LMB</kbd>', R: '<kbd>RMB</kbd>', LR: '<kbd>LMB + RMB</kbd>' }[t.btn] || '<kbd class="q" title="The source does not say. LMB is the usual one">LMB?</kbd>');
  return `<span class="keys">${k.join('')}</span>`;
}

function matches(l, q) {
  if (!q) return true;
  const hay = `${l.map} ${map2(l.map)} ${l.type} ${l.to} ${l.from} ${l.side} ${l.aim} ${l.stand}`.toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every(w => hay.includes(w) || (ALIAS[w] && hay.includes(ALIAS[w])));
}
const map2 = id => MAPS.find(m => m.id === id)?.name || id;

function list() {
  return ALL.filter(l => (S.q || l.map === S.map) && (!S.type || l.type === S.type) && (!S.side || l.side === S.side) && matches(l, S.q))
    .filter(l => !S.spot || S.q || S.spot.includes(l.id));
}

// Group landing points of the same grenade that sit close together
function spots(m, items) {
  const out = [];
  for (const l of items) {
    const p = pct(m, l.land);
    if (!p || p[0] < 0 || p[0] > 100 || p[1] < 0 || p[1] > 100) continue;
    if (m.split && (l.land[2] < m.split) !== S.lower) continue;
    const g = out.find(o => o.type === l.type && Math.hypot(o.x - p[0], o.y - p[1]) < 4);
    g ? g.items.push(l) : out.push({ type: l.type, x: p[0], y: p[1], items: [l] });
  }
  return out;
}

function radar(items) {
  const m = map(), cur = S.id && byId(S.id), sp = spots(m, cur ? [cur] : items);
  let line = '';
  const shown = cur ? [cur] : S.spot ? items : [];
  for (const l of shown) {
    const a = fromPct(m, l), b = pct(m, l.land);
    if (a) line += (b ? `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="#ff6b35" stroke-width=".5" stroke-dasharray="1.500 1"/>` : '') +
      `<circle cx="${a[0]}" cy="${a[1]}" r="1.300" fill="#ff6b35" stroke="#151515" stroke-width=".4"/>`;
  }
  const lab = [];
  for (const s of sp) if (!lab.some(o => Math.abs(o.x - s.x) < 15 && Math.abs(o.y - s.y) < 3.5)) { s.lab = 1; lab.push(s); }
  return `<div class="radar"><img src="img/radar/${m.id}${S.lower && m.split ? '-lower' : ''}.webp" alt="${m.name} radar">
    <svg viewBox="0 0 100 100">${line}</svg>
    ${sp.map(s => `<button class="spot ${s.items.some(l => known[l.id]) ? 'done' : ''} ${S.spot ? 'on' : ''}" style="left:${s.x}%;top:${s.y}%;--c:var(--${s.type})" data-spot="${s.items.map(l => l.id).join(' ')}" title="${esc(TYPES[s.type] + ': ' + s.items[0].to)}">${icon(s.type)}${s.items.length > 1 ? `<b>${s.items.length}</b>` : ''}${s.lab ? `<span>${esc(s.items[0].to)}</span>` : ''}</button>`).join('')}
    ${m.split ? `<button class="floor" data-floor>${S.lower ? 'Show upper floor' : 'Show lower floor'}</button>` : ''}</div>`;
}

function rows(items) {
  const g = {};
  for (const l of items) (g[(S.q ? map2(l.map) + ': ' : '') + l.to] ||= []).push(l);
  const sorted = Object.entries(g).sort((a, b) => b[1].some(mine) - a[1].some(mine));
  return sorted.map(([n, ls]) => `<h3 class="grp">${esc(n)}</h3>` + ls.sort((a, b) => mine(b) - mine(a)).map(l =>
    `<button class="row ${l.media ? '' : 'nopic'}" data-id="${esc(l.id)}" style="--c:var(--${l.type})">
      ${l.media ? `<img src="${esc(l.media.aim)}" alt="" loading="lazy">` : icon(l.type)}
      <span>${TYPES[l.type]}${l.from ? ` from ${esc(l.from)}` : ''}${known[l.id] ? ' <span style="color:#8fd694">known</span>' : ''}<small>${l.side} side${l.media ? '' : ', no clip yet'}</small></span>${keys(l.throw)}</button>`).join('')).join('');
}

function learn() {
  const m = map(), own = ALL.filter(l => l.map === m.id);
  const li = m.learn.map(([side, name, rx]) => {
    const hit = own.filter(l => l.type === 'smoke' && l.side === side && new RegExp(rx, 'i').test(l.to));
    return { side, name, hit, st: hit.some(l => known[l.id]) ? ['ok', 'known'] : hit.some(mine) ? ['has', 'clip'] : ['dim', hit.length ? 'text only' : 'to record'] };
  });
  return `<details class="learn" ${own.length ? '' : 'open'}><summary>Learn these first: ${li.filter(x => x.st[1] === 'known').length} of ${li.length} known, ${li.filter(x => x.hit.some(mine)).length} with a clip</summary><ul>${li.map(x =>
    `<li><button data-learn="${x.hit.map(l => esc(l.id)).join(' ')}"><span>${x.side} ${esc(x.name)}</span><span class="${x.st[0]}">${x.st[1]}</span></button></li>`).join('')}</ul></details>`;
}

function stage(l) {
  const md = l.media, s = S.shot;
  if (s === 'clip') return `<div class="stage"><video src="${esc(md.clip)}" autoplay muted loop playsinline controls></video></div>`;
  return `<div class="stage"><img src="${esc(md[s])}" alt="${s}">${s === 'aim' || s === 'wide' ? `<i class="ring" ${s === 'wide' ? 'style="width:5%"' : ''}></i>` : ''}</div>`;
}

function card(l) {
  const md = l.media, tab = (k, n) => `<button data-shot="${k}" aria-pressed="${S.shot === k}">${`<img src="${esc(md[k === 'clip' ? (md.land ? 'land' : 'stand') : k])}" alt="">`}${n}</button>`;
  return `<article class="card"><div class="top"><div><h2>${esc(l.to)} ${TYPES[l.type].toLowerCase()}</h2>
    <p class="dim">${map2(l.map)}, ${l.side} side${l.from ? `, from ${esc(l.from)}` : ''}</p></div><button class="act" data-back>Back</button></div>
    <div class="throw">${keys(l.throw)}</div>
    ${md ? `<div id="stage">${stage(l)}</div><div class="tabs">${tab('stand', 'Stand')}${tab('wide', 'Look')}${tab('aim', 'Aim')}${md.land ? tab('land', 'Result') : ''}${tab('clip', 'Clip')}</div>`
      : `<p class="warn">No clip yet. In practice mode, copy the position below and paste it in the console: it puts you on the exact spot with the exact aim. Throw it, record it, then run <code>add CLIP --attach ${esc(l.id)}</code>.</p>`}
    <dl>${l.stand ? `<dt>Stand</dt><dd>${esc(l.stand)}</dd>` : ''}${l.aim ? `<dt>Aim</dt><dd>${esc(l.aim)}</dd>` : ''}${l.note ? `<dt>Note</dt><dd>${esc(l.note)}</dd>` : ''}
    ${l.src === 'community' ? '<dt>Source</dt><dd>Community guide from December 2024. Throw it once before you trust it in a match.</dd>' : ''}</dl>
    <div class="acts"><button class="act ${known[l.id] ? 'on' : ''}" data-known>${known[l.id] ? 'Known' : 'Mark as known'}</button>
    ${l.cmd ? '<button class="act" data-copy>Copy position</button>' : ''}</div></article>`;
}

function find() {
  const items = list(), cur = S.id && byId(S.id), has = t => ALL.some(l => l.map === S.map && l.type === t);
  const f = (k, v, n, i = '') => `<button data-${k}="${v}" aria-pressed="${S[k] === v}" ${i ? `style="--c:var(--${v})"` : ''}>${i}${n}</button>`;
  $('#main').innerHTML = `<div class="find ${cur ? 'open' : ''}"><div class="left">${radar(items.filter(l => l.map === S.map))}</div><div class="right">${cur ? card(cur) : `
    <div class="filters">${f('side', 'T', 'T')}${f('side', 'CT', 'CT')}${Object.keys(TYPES).filter(has).map(t => f('type', t, TYPES[t], icon(t))).join('')}${S.spot ? '<button data-clear>Show all</button>' : ''}</div>
    ${S.q || S.spot ? '' : learn()}
    ${rows(items) || `<p class="empty">${S.q || S.type || S.side ? 'Nothing matches. Clear the search or filters.' : `No ${map().name} lineups yet. Save Valve's own guide in game with annotation_save and import it, or record your first clip. The Guide tab shows both.`}</p>`}`}</div></div>`;
}

// ---------- practice: flashcards that come back at growing intervals ----------
let D = null;
function due() {
  const now = Date.now();
  return ALL.filter(l => l.map === S.map && l.media && (box[l.id]?.due ?? 0) <= now).sort((a, b) => (box[a.id]?.due ?? 0) - (box[b.id]?.due ?? 0));
}
function drill() {
  const q = due(), l = D && byId(D.id) || q[0], total = ALL.filter(x => x.map === S.map && x.media).length;
  if (!l) {
    $('#main').innerHTML = `<div class="page"><h1>${total ? `${map().name} is done for today` : `No ${map().name} clips to practise yet`}</h1><p>${total ? 'Lineups you remembered come back after 1, 3, 7, 14 and 30 days. Pick another map above.' : 'Practice uses lineups that have pictures. Record a few and they appear here.'}</p></div>`;
    return;
  }
  const shown = D?.shown;
  S.shot = shown ? S.shot : 'aim';
  $('#main').innerHTML = `<div class="page drill"><p class="dim">${q.length} due on ${map().name}</p><h1>${esc(l.to)} ${TYPES[l.type].toLowerCase()}${l.from ? `, from ${esc(l.from)}` : ''}</h1>
    ${shown ? `<div class="throw">${keys(l.throw)}</div>${stage(l)}<dl><dt>Stand</dt><dd>${esc(l.stand)}</dd><dt>Aim</dt><dd>${esc(l.aim)}</dd></dl>
      <div class="acts"><button class="big" data-grade="1">I remembered</button><button class="act" data-grade="0">I forgot</button></div>`
    : `<button class="hidden" data-show>Picture the spot, the aim point and the keys. Then tap to check.</button>`}</div>`;
  D = { id: l.id, shown };
}
function grade(ok) {
  const n = ok ? Math.min((box[D.id]?.n ?? 0) + 1, 5) : 0;
  box[D.id] = { n, due: Date.now() + (ok ? STEPS[n] * DAY : 6e4) };
  store.set('box', box); D = null; draw();
}

const GUIDE = `<div class="page"><h1>How to learn utility and keep it</h1>
<h2>The order</h2><ol><li>Pick two maps you queue most. Learn only the "Learn these first" list on each, T side before CT side.</li>
<li>Two or three new lineups a day. Throw each one until you land it five times in a row, then five more after walking in from spawn.</li>
<li>Record it the same day. Looking for a clear aim point is half of remembering it.</li>
<li>Before you queue, open Practice for five minutes. Anything you forget, throw three times in game.</li>
<li>Use each new lineup in the next match, even if the round does not need it perfectly.</li>
<li>Add flashes and molotovs once the smokes are automatic. Then the next map.</li></ol>
<h2>Set up the practice server</h2><ol><li>Play, Practice, Competitive, choose the map. Turn on infinite warmup and the grenade camera.</li>
<li>Open the console and type <code>exec practice</code>. The file is in <code>cfg/practice.cfg</code> in the repository.</li>
<li>N throws the last grenade again, V is noclip, F9 prints your position.</li></ol>
<h2>Record a lineup (about 10 seconds)</h2><ol><li>Look at the spot where you stand, from a step or two away. Hold still for a moment.</li>
<li>Step in, put the crosshair on the aim point and hold still for a full second before you pull the pin.</li>
<li>Throw. Teleport or cut to a view of the landing spot.</li>
<li>Wait until the smoke has fully opened, then stop the recording. The last frame becomes the result picture.</li></ol>
<pre>python tools/lineup.py add clip.mp4 --push</pre>
<p>It asks for map, landing spot, position and throw. Then it finds the moments, crops the aim, compresses the clip and uploads. To leave it running while you record:</p>
<pre>python tools/lineup.py watch "C:\\Videos\\Counter-strike 2" --push</pre>
<h2>Describe the throw in words</h2><p><code>lmb</code>, <code>rmb</code>, <code>lmb rmb</code>, <code>jump</code>, <code>w jump</code>, <code>step jump</code>, <code>run jump</code>, <code>crouch jump</code>, and <code>crouchaim jump</code> when you crouch only to aim.</p>
<h2>Let the game write the coordinates</h2><p>Right after a good throw, type this in the console. It saves where you stood, the angle, the landing spot and whether you jumped:</p>
<pre>annotation_create grenade smoke "Donut"
annotation_save my_ancient</pre>
<p>The file is in <code>game\\csgo\\annotations</code>. Import it with:</p><pre>python tools/lineup.py import my_ancient.txt --push</pre>
<p>This also works for Valve's guides. Load Cache or Overpass with the official guide on, run <code>annotation_save cache_valve</code>, and import that.</p>
<h2>Shortcuts</h2><p>/ search, 1 to 8 maps, Esc back, arrows for the next lineup, K known, C clip.</p></div>`;

// ---------- drawing and events ----------
function draw() {
  $('#maps').innerHTML = MAPS.map(m => `<button data-map="${m.id}" aria-pressed="${m.id === S.map}"><img src="img/map/${m.id}.webp" alt="">${m.name}</button>`).join('');
  const on = $('#maps [aria-pressed=true]'); on && $('#maps').scrollTo(on.offsetLeft - 60, 0);
  document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', b.dataset.view === S.view));
  S.view === 'find' ? find() : S.view === 'drill' ? drill() : $('#main').innerHTML = GUIDE;
}
function open(id) {
  const l = byId(id);
  if (!l) return;
  Object.assign(S, { id, map: l.map, view: 'find', shot: 'aim', lower: !!(l.land && map2(l.map) === 'Nuke' && l.land[2] < -495) });
  if (location.hash.slice(1) !== id) location.hash = id;
  draw(); $('#main').scrollTop = 0;
}
function back() { S.id = null; history.replaceState(null, '', '#' + S.map); draw(); }
function setMap(id) { Object.assign(S, { map: id, id: null, spot: null, q: '', lower: false }); D = null; $('#q').value = ''; store.set('map', id); if (S.view === 'guide') S.view = 'find'; history.replaceState(null, '', '#' + id); draw(); $('#main').scrollTop = 0; }
function toast(t) { $('#toast').textContent = t; $('#toast').classList.add('on'); setTimeout(() => $('#toast').classList.remove('on'), 1800); }
function toggleKnown() { known[S.id] ? delete known[S.id] : known[S.id] = 1; store.set('known', known); draw(); }
function setShot(k) { if (!byId(S.id)?.media?.[k]) return; S.shot = k; $('#stage').innerHTML = stage(byId(S.id)); document.querySelectorAll('[data-shot]').forEach(b => b.setAttribute('aria-pressed', b.dataset.shot === k)); }

document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const d = b.dataset, on = k => k in d;
  if (on('map')) setMap(d.map);
  else if (on('view')) { S.view = d.view; S.id = null; D = null; draw(); }
  else if (on('spot') || on('learn')) {
    const ids = (d.spot ?? d.learn).split(' ').filter(Boolean);
    if (!ids.length) toast('Nothing here yet. Record it and it appears.');
    else if (S.id) return; else if (ids.length === 1) open(ids[0]); else { S.spot = ids; draw(); }
  }
  else if (on('id')) open(d.id);
  else if (on('side')) { S.side = S.side === d.side ? '' : d.side; draw(); }
  else if (on('type')) { S.type = S.type === d.type ? '' : d.type; draw(); }
  else if (on('clear')) { S.spot = null; draw(); }
  else if (on('floor')) { S.lower = !S.lower; draw(); }
  else if (on('shot')) setShot(d.shot);
  else if (on('back')) back();
  else if (on('known')) toggleKnown();
  else if (on('copy')) navigator.clipboard.writeText(byId(S.id).cmd).then(() => toast('Copied. Paste it in the console.'), () => toast(byId(S.id).cmd));
  else if (on('show')) { D.shown = true; S.shot = 'aim'; drill(); }
  else if (on('grade')) grade(d.grade === '1');
});
$('#q').addEventListener('input', e => { S.q = e.target.value.trim(); S.id = null; S.spot = null; S.view = 'find'; draw(); });
$('#q').addEventListener('keydown', e => { if (e.key === 'Enter') { const r = $('.row'); if (r) { e.target.blur(); open(r.dataset.id); } } });
document.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Escape') { if (S.id) back(); else { S.q = ''; S.spot = null; $('#q').value = ''; $('#q').blur(); draw(); } return; }
  if (e.target.matches('input')) return;
  const n = +e.key;
  if (e.key === '/') { e.preventDefault(); $('#q').focus(); }
  else if (n >= 1 && n <= MAPS.length) setMap(MAPS[n - 1].id);
  else if (S.id && e.key === 'k') toggleKnown();
  else if (S.id && e.key === 'c') setShot('clip');
  else if (S.id && (e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !e.target.matches('video')) {
    const L = list(), i = L.findIndex(l => l.id === S.id);
    if (L.length) open(L[(i + (e.key === 'ArrowRight' ? 1 : -1) + L.length) % L.length].id);
  }
});
function route() {
  const h = decodeURIComponent(location.hash.slice(1));
  if (byId(h)) { if (S.id !== h) open(h); } else if (MAPS.some(m => m.id === h)) { S.map = h; S.id = null; draw(); } else draw();
}
addEventListener('hashchange', route);

Promise.all(['data/maps.json', 'data/lineups.json'].map(u => fetch(u).then(r => { if (!r.ok) throw Error(u); return r.json(); })))
  .then(([m, l]) => { MAPS = m; ALL = l; if (!map()) S.map = 'mirage'; route(); })
  .catch(e => { $('#main').innerHTML = '<p class="empty">Could not load the lineups. Open the site through a web server, not as a file on disk.</p>'; console.error(e); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
