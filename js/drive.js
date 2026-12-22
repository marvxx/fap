// Pripomienka zálohy, čierna skrinka, obrazovka na jazdu, súhrn po jazde, mesačný prehľad.
// Načítava sa pred app.js; všetko volá až app.js za behu.

// ---------- pripomienka zálohy ----------
function bakNudge() {
  const bar = $('#bakBar'), now = Date.now(), at = +localStorage.getItem('fapBakAt') || 0, snooze = +localStorage.getItem('fapBakSnooze') || 0;
  const days = at ? Math.floor((now - at) / DAY) : null;
  // počas jazdy neruší; prvýkrát až keď je čo zálohovať
  bar.hidden = elm.demo || state.linkUp || now < snooze || (at ? days < 30 : trips.length + starts.length + regens.length < 3);
  if (!bar.hidden) bar.textContent = '💾 ' + (at ? `Posledná záloha bola pred ${days} dňami` : 'História ešte nemá zálohu') + ' – ťukni a ulož ju';
}
async function bakBarTap() {
  localStorage.setItem('fapBakSnooze', Date.now() + 3 * DAY); $('#bakBar').hidden = true; // zrušené uloženie = pripomenie sa o 3 dni
  await backupSave();
}

// ---------- čierna skrinka ----------
// V pamäti sa drží posledných 10 minút komunikácie. Pri novej chybe alebo regenerácii sa uložia aj s pokračovaním.
const BOX_MS = 10 * 60000, BOX_MAX = 10;
const box = { ring: [], seq: 0, cap: null, busy: null, rows: new Map() };
let boxes = load('fapBox', []); if (!Array.isArray(boxes)) boxes = [];
function boxPush(row) {
  if (elm.demo) return;
  box.ring.push(row); box.seq++;
  if (box.ring[0][0] < row[0] - BOX_MS) { let i = 0; while (box.ring[i][0] < row[0] - BOX_MS) i++; if (i > 50 || !box.cap) box.ring.splice(0, i); }
}
function boxEvent(label, ms) { // ms = ako dlho po udalosti ešte zapisovať
  if (elm.demo) return;
  const now = Date.now();
  if (box.cap) { if (!box.cap.label.includes(label)) box.cap.label += ' + ' + label; box.cap.until = Math.max(box.cap.until, now + ms); return; }
  box.cap = { s: now, label, until: now + ms, done: box.seq - box.ring.length, n: 0 };
  addLog('i', 'Čierna skrinka: ukladám – ' + label); boxFlush();
}
function boxEnd(ms) { if (box.cap) box.cap.until = Math.min(box.cap.until, Date.now() + ms); }
async function boxFlush() {
  const c = box.cap; if (!c || box.busy) return box.busy;
  const rows = box.ring.slice(Math.max(0, c.done - (box.seq - box.ring.length))), last = Date.now() >= c.until;
  const upto = box.seq;
  box.busy = (async () => {
    try {
      if (rows.length) { await boxDb.add(c.s, rows); c.done = upto; c.n += rows.length; }
      const meta = { s: c.s, label: c.label, n: c.n, end: rows.length ? rows[rows.length - 1][0] : c.end || c.s }; c.end = meta.end;
      const drop = boxes.filter(b => b.s !== c.s).slice(BOX_MAX - 1).map(b => b.s);
      boxes = [meta].concat(boxes.filter(b => b.s !== c.s)).slice(0, BOX_MAX); store('fapBox', boxes);
      if (drop.length) await boxDb.drop(s => drop.includes(s));
    } catch (e) { addLog('i', 'Čierna skrinka: zápis zlyhal – ' + e.message); }
    if (last && box.cap === c) box.cap = null;
  })().then(() => { box.busy = null; });
  return box.busy;
}
async function renderBox() {
  const el = $('#boxList'); if (!el) return;
  try { box.rows = new Map(); for (const x of await boxDb.all()) box.rows.set(x.s, (box.rows.get(x.s) || []).concat(x.rows)); } catch {} // vopred – iPhone zdieľa len hneď po ťuknutí
  el.innerHTML = boxes.length ? boxes.map(b => { const r = box.rows.get(b.s) || [], min = r.length ? Math.max(1, Math.round((r[r.length - 1][0] - r[0][0]) / 60000)) : 0;
    return `<div class="rg"><b>${esc(b.label)}</b><small>${new Date(b.s).toLocaleString('sk-SK', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })} · ${min} min záznamu${box.cap && box.cap.s === b.s ? ' · práve sa ukladá' : ''}</small><div class="btns"><button data-s="${+b.s}" data-a="get"${r.length ? '' : ' disabled'}>Uložiť súbor</button><button data-s="${+b.s}" data-a="del">Zmazať</button></div></div>`; }).join('')
    : '<p class="muted small">Zatiaľ prázdna. Záznam vznikne sám pri regenerácii alebo novej chybe.</p>';
}
async function boxClick(e) {
  const b = e.target.closest('button[data-s]'); if (!b) return; const s = +b.dataset.s, m = boxes.find(x => x.s === s); if (!m) return;
  if (b.dataset.a === 'get') return exportRec(box.rows.get(s) || [], 'fap-skrinka-');
  if (box.cap && box.cap.s === s) return flash('Tento záznam sa ešte ukladá.');
  if (!confirm('Zmazať záznam „' + m.label + '“?')) return;
  boxes = boxes.filter(x => x.s !== s); store('fapBox', boxes); await boxDb.drop(x => x === s).catch(() => {}); renderBox();
}

// ---------- obrazovka na jazdu ----------
const cool = { f: null, d: null, t: 0 }; // vyhladená spotreba
const nn = (x, d = 0) => x == null ? '–' : sk(x, d);
// [krátky názov, jednotka, hodnota, farba, názov v zozname, skupina]
const T0 = () => '', temp = (v, w, b) => v >= b ? 'bad' : v >= w ? 'warn' : '';
const TILES = {
  coolant: ['Motor', '°C', v => nn(v.coolant), v => temp(v.coolant, 102, 108), 'Teplota motora', 'Motor'],
  oilTemp: ['Olej', '°C', v => nn(v.oilTemp), v => temp(v.oilTemp, 120, 130), 'Teplota oleja (odhad)', 'Motor'],
  rpm: ['Otáčky', 'ot/min', v => nn(v.rpm), T0, 'Otáčky', 'Motor'],
  boost: ['Turbo', 'bar', v => v.boost == null ? '–' : sk(Math.max(0, v.boost - (v.atmo || 1000)) / 1000, 2), T0, 'Tlak turba', 'Motor'],
  rail: ['Tlak paliva', 'bar', v => nn(v.rail), T0, 'Tlak paliva', 'Motor'],
  fuelTemp: ['Palivo', '°C', v => nn(v.fuelTemp), T0, 'Teplota paliva', 'Motor'],
  manTemp: ['Sanie', '°C', v => nn(v.manTemp), T0, 'Teplota vzduchu v saní', 'Motor'],
  pedal: ['Plyn', '%', v => nn(v.pedal), T0, 'Plynový pedál', 'Motor'],
  egr: ['EGR', '%', v => nn(v.egrPos), T0, 'Otvorenie EGR ventilu', 'Motor'],
  fapTemp: ['Filter FAP', '°C', v => v.fapTemp == null ? '–' : v.fapTemp <= 100 ? '≤100' : nn(v.fapTemp), v => v.regenOn === 1 ? 'warn' : '', 'Teplota filtra', 'Filter FAP'],
  soot: ['Sadze', 'g/l', v => nn(v.sootG, 1), v => temp(v.sootG, 4, 5), 'Sadze vo filtri', 'Filter FAP'],
  next: ['Regenerácia o', 'km', v => v.regenOn === 1 ? 'beží' : v.lastRegen == null || !(v.avgRegen >= 50) ? '–' : '~' + nn(Math.max(0, Math.round((v.avgRegen - v.lastRegen) / 10) * 10)), v => v.regenOn === 1 ? 'warn' : '', 'Do ďalšej regenerácie', 'Filter FAP'],
  last: ['Od regenerácie', 'km', v => nn(v.lastRegen), T0, 'Od poslednej regenerácie', 'Filter FAP'],
  dp: ['Odpor filtra', 'mbar', v => nn(v.dp), v => v.dp >= 200 ? 'bad' : '', 'Odpor filtra', 'Filter FAP'],
  fuel: ['Spotreba', () => cool.d >= 5 ? 'l/100 km' : 'l/h', () => cool.f == null ? '–' : cool.d >= 5 ? sk(Math.min(99, cool.f * fuelK / cool.d * 100)) : sk(cool.f * fuelK), T0, 'Spotreba teraz', 'Jazda'],
  tripFuel: ['Priemer jazdy', 'l/100 km', () => trip && l100(trip.fuel, trip.dist) != null ? sk(l100(trip.fuel, trip.dist)) : '–', T0, 'Priemerná spotreba tejto jazdy', 'Jazda'],
  trip: ['Táto jazda', 'km', () => trip && trip.dist != null ? sk(trip.dist) : '–', T0, 'Prejdené km', 'Jazda'],
  time: ['Čas jazdy', 'min', () => trip ? nn(Math.floor((trip.last - trip.start) / 60000)) : '–', T0, 'Čas jazdy', 'Jazda'],
  speed: ['Rýchlosť', 'km/h', v => nn(v.speed), T0, 'Rýchlosť', 'Jazda'],
  gear: ['Prevod', '', v => v.gear == null ? '–' : v.gear > 0 ? String(v.gear) : 'N', T0, 'Zaradený prevod', 'Jazda'],
  batt: ['Nabíjanie', 'V', v => nn(v.batt, 1), v => v.rpm > 500 && state.runMin > 0.5 && v.batt < 12.8 ? 'bad' : '', 'Napätie batérie / nabíjanie', 'Ostatné'],
  ac: ['Tlak klímy', 'bar', v => nn(v.ac, 1), T0, 'Tlak klimatizácie', 'Ostatné'],
  fan: ['Ventilátor', '%', v => nn(v.fan), T0, 'Ventilátor chladiča', 'Ostatné'],
};
// Pamätá sa vždy všetkých 8 políčok, zobrazí sa prvých tileN – pri zmene počtu sa výber nestratí.
const TILE_DEF = ['coolant', 'fapTemp', 'fuel', 'soot', 'next', 'batt', 'trip', 'boost'];
function tilesLoad(x) { const a = [...new Set((Array.isArray(x) ? x : []).filter(k => typeof k === 'string' && Object.hasOwn(TILES, k)))]; return [...new Set(a.concat(TILE_DEF, Object.keys(TILES)))].slice(0, 8); }
let tiles = tilesLoad(load('fapTiles', null)), tileN = [4, 6, 8].includes(load('fapTileN', 4)) ? load('fapTileN', 4) : 4;
const drv = { full: false, bad: {}, pick: null, shown: '' };
function driveAlert(v) { // [úroveň, text]; poruchu hlási, až keď trvá aspoň 5 s, aby neblikala pri štarte
  const now = Date.now();
  for (const h of HEALTH) if (h.st === 'bad') drv.bad[h.id] = drv.bad[h.id] || now; else delete drv.bad[h.id];
  if (!state.linkUp || now - state.lastSeen > 15000) return ['off', 'Bez spojenia s motorom'];
  if (v.coolant >= 108) return ['bad', 'MOTOR SA PREHRIEVA – zastav, keď je to bezpečné'];
  if (!$('#alertBar').hidden) return ['bad', 'Nová chyba motora – pozri po zastavení (ťukni = beriem na vedomie)'];
  const bad = HEALTH.filter(h => drv.bad[h.id] && now - drv.bad[h.id] >= 5000).map(h => h.short);
  if (bad.length) return ['bad', 'Pozor: ' + bad.join(', ')];
  if (v.regenOn === 1) return ['regen', regenNext(v).replace(/\.$/, '') + ' – nevypínaj motor'];
  return ['', ''];
}
function fuelSmooth(v, now) {
  const r = fuelRate(v); if (r == null || v.speed == null) { cool.f = null; return; }
  const k = cool.f == null || now - cool.t > 10000 ? 1 : 1 - Math.exp(-(now - cool.t) / 4000);
  cool.f = (cool.f ?? 0) + k * (r - (cool.f ?? 0)); cool.d = (cool.d ?? 0) + k * (v.speed - (cool.d ?? 0)); cool.t = now;
}
function renderDrive() {
  const v = state.values; fuelSmooth(v, Date.now());
  if ($('#tab-drive').hidden) return;
  const [st, txt] = driveAlert(v);
  $('#drive').className = (st || 'fine') + (drv.full ? ' full' : ''); $('#dMsg').textContent = txt;
  // tlačidlá sa vytvoria raz a ďalej sa menia len čísla – inak by prekreslenie počas ťuknutia ťuknutie zhltlo
  const box = $('#dTiles'), cur = tiles.slice(0, tileN);
  if (drv.shown !== cur.join()) { drv.shown = cur.join(); box.className = 'n' + tileN; box.innerHTML = cur.map((k, i) => `<button data-i="${i}"><small>${TILES[k][0]}</small><b></b><small></small></button>`).join(''); }
  [...box.children].forEach((b, i) => { const t = TILES[cur[i]]; b.className = t[3](v); b.children[1].textContent = t[2](v); b.children[2].textContent = unit(t); });
  if (drv.pick != null) document.querySelectorAll('#dPick [data-k]').forEach(b => { b.lastElementChild.textContent = pickVal(b.dataset.k); });
}
const unit = t => typeof t[1] === 'function' ? t[1]() : t[1];
const pickVal = k => { const t = TILES[k], x = t[2](state.values); return x === '–' ? x : (x + ' ' + unit(t)).trim(); };
function driveTab(on) { drv.full = false; drivePick(null); driveBtns(); if (on) renderDrive(); }
function driveBtns() { $('#dFull').textContent = drv.full ? '✕ Späť k menu' : '⛶ Celá obrazovka'; document.querySelectorAll('#dCount button').forEach(b => b.classList.toggle('on', +b.dataset.n === tileN)); }
function drivePick(i) { // zoznam hodnôt pre políčko i, null = zavrieť
  drv.pick = i; $('#dPick').hidden = i == null; if (i == null) return;
  const groups = [...new Set(Object.values(TILES).map(t => t[5]))];
  $('#dPickList').innerHTML = groups.map(g => `<h4>${g}</h4>` + Object.keys(TILES).filter(k => TILES[k][5] === g).map(k => { const at = tiles.slice(0, tileN).indexOf(k);
    return `<button data-k="${k}" class="${at === i ? 'on' : ''}"><span>${at === i ? '✓ ' : ''}${TILES[k][4]}${at >= 0 && at !== i ? ' <small>už zobrazené, vymení sa</small>' : ''}</span><em></em></button>`; }).join('')).join('');
  $('#dPickList').scrollTop = 0; renderDrive();
}
function driveChoose(e) {
  if (e.target.id === 'dPick' || e.target.id === 'dPickX') return drivePick(null);
  const b = e.target.closest('[data-k]'); if (!b || drv.pick == null) return;
  const i = drv.pick, j = tiles.indexOf(b.dataset.k);
  if (j >= 0) tiles[j] = tiles[i]; // hodnota už je inde – políčka sa vymenia
  tiles[i] = b.dataset.k; store('fapTiles', tiles); drivePick(null); renderDrive();
}
function driveCount(e) { const b = e.target.closest('[data-n]'); if (!b) return; tileN = +b.dataset.n; store('fapTileN', tileN); driveBtns(); renderDrive(); }

// ---------- súhrn po jazde ----------
function tripSummary(t) {
  if (t.demo || !(t.dist >= 0.3)) return;
  const iss = tripIssues(t).map(x => x.h.short), hm = x => new Date(x).toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit' }), l = l100(t.fuel, t.dist), rg = regens.filter(r => !r.offline && r.start >= t.start - 60000 && r.start <= t.last);
  const p = [`${sk(t.dist)} km`, `${Math.round((t.last - t.start) / 60000)} min`]; if (l != null) p.push(sk(l) + ' l/100 km');
  if (t.w60 != null) p.push(`zohriaty za ${sk(t.w60, 0)} min`); else if (t.mx.cool != null && t.mx.cool < 60) p.push(`motor sa nezohrial (${Math.round(t.mx.cool)} °C)`);
  if (rg.length) p.push(rg[0].intr ? 'regenerácia PRERUŠENÁ' : rg[0].cut ? 'regenerácia, koniec nezachytený' : 'regenerácia dokončená'); else if (t.regen) p.push('bežala regenerácia');
  p.push(iss.length ? '⚠ ' + iss.join(', ') : 'bez problémov');
  store('fapSum', { t: t.last, txt: `Jazda ${hm(t.start)}–${hm(t.last)}: ` + p.join(' · '), bad: iss.length > 0 });
}
function renderSum() {
  const s = load('fapSum', null), el = $('#sumBar'); el.hidden = !s || elm.demo || Date.now() - s.t > DAY; if (!el.hidden) el.textContent = '🏁 ' + s.txt;
}
// spojenie po vypnutí kľúča zvyčajne zanikne skôr, než slučka stihne jazdu uzavrieť
function tripClose() { if (trip && !trip.demo && Date.now() - trip.last > 5 * 60000) endTrip(); renderSum(); }

// ---------- mesačný prehľad ----------
function months() {
  const key = t => { const d = new Date(t); return d.getFullYear() * 12 + d.getMonth(); }, M = new Map(), get = t => { const k = key(t); if (!M.has(k)) M.set(k, { k, km: 0, app: 0, n: 0, f: 0, fd: 0, rg: 0, min: null, iss: 0 }); return M.get(k); };
  // km z počítadla filtra v aute = aj jazdy bez appky (rozdiel sa pripíše mesiacu, v ktorom sa zistil)
  let prev = null; for (const h of longH) { if (h[1] == null) continue; const m = get(h[0]); if (prev != null && h[1] > prev) m.km += h[1] - prev; prev = prev != null && h[1] > prev - 50 ? Math.max(prev, h[1]) : h[1]; }
  for (const t of trips) { const m = get(t.start); m.n++; m.app += t.dist || 0; if (t.fuel > 0 && t.dist >= 0.5) { m.f += t.fuel; m.fd += t.dist; } if (tripIssues(t).length) m.iss++; }
  for (const r of regens) get(r.start || r.found).rg++;
  for (const s of starts) { const m = get(s.t); m.min = m.min == null ? s.min : Math.min(m.min, s.min); }
  return [...M.values()].sort((a, b) => b.k - a.k);
}
function renderMonths() {
  const el = $('#monthList'); if (!el || el.closest('[hidden]')) return;
  const m = months().slice(0, 6); if (!m.length) { el.innerHTML = '<p class="muted small">Zatiaľ bez údajov.</p>'; return; }
  const name = k => new Date(Math.floor(k / 12), k % 12, 1).toLocaleDateString('sk-SK', { month: 'long', year: 'numeric' }), l = x => x.fd >= 5 ? l100(x.f, x.fd) : null;
  const cur = m[0], old = m[1], dl = old && l(cur) != null && l(old) != null ? l(cur) - l(old) : null;
  el.innerHTML = m.map(x => `<div class="rg"><b>${name(x.k)} · ${sk(Math.max(x.km, x.app), 0)} km</b><small>${[`${x.n}× jazda s appkou (${sk(x.app, 0)} km)`, l(x) != null ? sk(l(x)) + ' l/100 km' : '', x.rg + '× regenerácia', x.min != null ? 'najslabší štart ' + sk(x.min) + ' V' : '', x.iss ? `⚠ ${x.iss}× jazda s problémom` : ''].filter(Boolean).join(' · ')}</small></div>`).join('')
    + (dl != null && Math.abs(dl) >= 0.2 ? `<p class="small">Spotreba oproti predošlému mesiacu: ${dl > 0 ? '+' : '−'}${sk(Math.abs(dl))} l/100 km.</p>` : '');
}

function driveInit() {
  $('#bakBar').onclick = bakBarTap; $('#boxList').onclick = boxClick; $('#dTiles').onclick = e => { const b = e.target.closest('[data-i]'); if (b) drivePick(+b.dataset.i); }; $('#dPick').onclick = driveChoose; $('#dCount').onclick = driveCount;
  $('#dMsg').onclick = () => { $('#alertBar').hidden = true; renderDrive(); }; // potvrdenie novej chyby; v histórii chýb ostáva
  $('#dFull').onclick = () => { drv.full = !drv.full; driveBtns(); renderDrive(); };
  $('#sumBar').onclick = () => { localStorage.removeItem('fapSum'); $('#sumBar').hidden = true; showTab('tab-health'); };
  setInterval(boxFlush, 10000); setInterval(() => { if (!state.running) renderDrive(); }, 2000); setInterval(tripClose, 15000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { bakNudge(); tripClose(); } else boxFlush(); });
  bakNudge(); renderSum();
}
