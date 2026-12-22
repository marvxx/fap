// Doplnky: spotreba, porovnanie s minulosťou, servisná knižka, správa pre mechanika.
// Načítava sa pred app.js; na štarte len číta uložené údaje, zvyšok volá app.js.
const load = (key, def) => { try { return JSON.parse(localStorage.getItem(key)) ?? def; } catch { return def; } };
const sk = (x, d = 1) => x == null || !isFinite(x) ? '–' : x.toLocaleString('sk-SK', { minimumFractionDigits: d, maximumFractionDigits: d });
const median = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const DAY = 86400000;

// ---------- spotreba ----------
// 4-valec, 4-takt = 2 vstreky na otáčku. injQ je v mg na vstrek, nafta ~0,835 kg/l. Opravný koeficient podľa tankovania.
let fuelK = +localStorage.getItem('fapFuelK') || 1;
const fuelRate = v => v.injQ == null || v.rpm == null ? null : v.injQ * v.rpm * 2 * 60 / 1e6 / 0.835; // l/h bez opravy
const l100 = (fuel, dist) => fuel != null && dist >= 0.5 ? fuel * fuelK / dist * 100 : null;
function fuelAvg() { // posledných ~1000 km so zmeraným palivom
  let f = 0, d = 0; for (const t of trips) { if (!(t.fuel > 0) || !(t.dist >= 0.5)) continue; f += t.fuel; d += t.dist; if (d >= 1000) break; }
  return { f, d };
}
function renderFuel() {
  const box = $('#fuelBox'); if (!box) return;
  const v = state.values, r = fuelRate(v), a = fuelAvg();
  const now = r == null ? '–' : v.speed >= 5 ? sk(r * fuelK / v.speed * 100) + ' l/100' : sk(r * fuelK) + ' l/h';
  const cell = (l, x) => `<div><span class="lbl">${l}</span><b>${x}</b></div>`;
  box.innerHTML = cell('Teraz', now) + cell('Táto jazda', trip && l100(trip.fuel, trip.dist) != null ? sk(l100(trip.fuel, trip.dist)) + ' l/100' : '–') + cell('Priemer', a.d >= 5 ? sk(l100(a.f, a.d)) + ' l/100' : '–');
  $('#fuelNote').textContent = (a.d >= 5 ? `Priemer z posledných ${sk(a.d, 0)} km s pripojenou appkou. ` : 'Priemer sa ukáže po prvých jazdách. ') + (fuelK !== 1 ? `Upravené podľa tankovania (${fuelK > 1 ? '+' : ''}${sk((fuelK - 1) * 100, 0)} %).` : 'Počíta sa zo vstrekovaného množstva, zatiaľ bez opravy podľa tankovania.');
}
function fuelFix() {
  const x = parseFloat($('#fuelReal').value.replace(',', '.')), a = fuelAvg();
  if (!$('#fuelReal').value.trim()) { fuelK = 1; localStorage.removeItem('fapFuelK'); flash('Oprava spotreby zrušená.'); return renderFuel(); }
  if (a.d < 100) return flash('Na opravu treba aspoň 100 km jázd s pripojenou appkou.');
  const k = x / (a.f / a.d * 100);
  if (!(k > 0.7 && k < 1.4)) return flash('To sa od merania líši priveľa. Skontroluj číslo (napr. 6,8).');
  fuelK = Math.round(k * 1000) / 1000; localStorage.setItem('fapFuelK', fuelK); flash('Spotreba upravená podľa tankovania ✓'); renderFuel();
}

// ---------- porovnanie s minulosťou ----------
// Za každú jazdu sa uloží priemer len z porovnateľných podmienok [súčet, počet]. Porovnáva sa medián posledných 5 jázd s jazdami predtým.
const TREND = [
  { id: 'rail', label: 'Tlak paliva', unit: '%', d: 1, min: 60, what: 'odchýlka od požadovaného', hint: 'palivový filter, čerpadlo, vstrekovače', bad: (a, b) => Math.abs(a) - Math.abs(b) > 4,
    f: v => v.rpm > 1200 && v.coolant > 70 && v.railReq > 200 && v.rail != null ? (v.rail - v.railReq) / v.railReq * 100 : null },
  { id: 'boost', label: 'Plniaci tlak turba', unit: 'mbar', d: 0, min: 20, what: 'odchýlka od požadovaného', hint: 'hadice, turbo, geometria', bad: (a, b) => Math.abs(a) - Math.abs(b) > 100,
    f: v => v.rpm > 1500 && v.boostReq > 1300 && v.pedal > 30 && v.boost != null ? v.boost - v.boostReq : null },
  { id: 'dp', label: 'Odpor filtra FAP', unit: '', d: 1, min: 60, what: 'tlakový rozdiel na jednotku prietoku', hint: 'zanášanie filtra popolom alebo sadzami', bad: (a, b) => b > 0 && a / b > 1.25,
    f: v => v.coolant > 70 && v.dp != null && v.regenOn !== 1 && v.air * v.rpm > 700000 ? v.dp / (v.air * v.rpm / 1e6) : null },
  { id: 'inj', label: 'Vstrekovače', unit: '%', d: 1, min: 20, what: 'najväčší rozdiel medzi valcami na voľnobehu', hint: 'opotrebovaný vstrekovač', bad: (a, b) => a - b > 5,
    f: v => { const t = [v.inj1, v.inj2, v.inj3, v.inj4]; if (t.some(x => x == null) || !(v.rpm > 600 && v.rpm < 1000 && v.speed === 0 && v.coolant > 75)) return null; const m = t.reduce((a, b) => a + b) / 4; return m > 0 ? Math.max(...t.map(x => Math.abs(x - m))) / m * 100 : null; } },
  { id: 'chg', label: 'Nabíjanie', unit: 'V', d: 1, min: 60, what: 'priemer za jazdu', hint: 'alternátor, remeň, batéria', bad: (a, b) => a - b < -0.4,
    f: v => v.rpm > 1000 && state.runMin > 2 && v.batt != null ? v.batt : null },
];
const trendVal = (t, m) => { const x = t.tr && t.tr[m.id]; return x && x[1] >= m.min ? x[0] / x[1] : null; };
function extraTrip(t, v, now, gap) {
  const r = fuelRate(v); if (r != null && v.rpm > 300) t.fuel = (t.fuel || 0) + r * Math.min(5000, gap) / 3.6e6;
  t.tr = t.tr || {};
  for (const m of TREND) { const x = m.f(v); if (x == null || !isFinite(x)) continue; const a = t.tr[m.id] || (t.tr[m.id] = [0, 0]); a[0] = Math.round((a[0] + x) * 1000) / 1000; a[1]++; }
  // zahrievanie: minúty od štartu pri studenom motore po 60 °C
  if (v.coolant != null) { if (t.c0 == null) t.c0 = v.coolant; if (t.w60 == null && t.c0 <= 30 && v.coolant >= 60) t.w60 = Math.round((now - t.start) / 6000) / 10; }
}
function trendEval(m) {
  const all = trips.map(t => trendVal(t, m)).filter(x => x != null), now = all.slice(0, 5), old = all.slice(5, 65);
  const cur = median(now), was = old.length >= 5 ? median(old) : null;
  return { cur, was, n: all.length, bad: was != null && m.bad(cur, was) };
}
function trendWarm() { // len proti jazdám s podobne studeným štartom
  const a = trips.filter(t => t.w60 != null); if (!a.length) return null;
  const like = a.slice(1).filter(t => Math.abs(t.c0 - a[0].c0) <= 7).slice(0, 10).map(t => t.w60), was = like.length >= 3 ? median(like) : null;
  return { cur: a[0].w60, c0: a[0].c0, was, bad: was != null && a[0].w60 > was * 1.4 && a[0].w60 - was > 3 };
}
function trendRows() {
  const rows = TREND.map(m => { const e = trendEval(m), u = m.unit ? ' ' + m.unit : '';
    return { st: e.cur == null ? 'na' : e.was == null ? 'na' : e.bad ? 'warn' : 'ok', label: m.label, val: e.cur == null ? '–' : sk(e.cur, m.d) + u,
      note: e.cur == null ? 'ešte nie je dosť dát' : e.was == null ? `${m.what} · porovnanie bude po 10 jazdách (zatiaľ ${e.n})` : `${m.what} · predtým ${sk(e.was, m.d)}${u} · ${e.bad ? 'horšie než predtým – pozri: ' + m.hint : 'bez zhoršenia'}` }; });
  const w = trendWarm();
  if (w) rows.push({ st: w.was == null ? 'na' : w.bad ? 'warn' : 'ok', label: 'Zahrievanie motora', val: sk(w.cur) + ' min', note: `z ${Math.round(w.c0)} na 60 °C` + (w.was == null ? ' · porovnanie bude po viacerých podobných štartoch' : ` · bežne ${sk(w.was)} min · ${w.bad ? 'pomalšie než zvyčajne – môže to byť termostat alebo pomalá jazda' : 'bez zhoršenia'}`) });
  return rows;
}
function renderTrends() { const box = $('#trendList'); if (box) box.innerHTML = trendRows().map(r => `<div class="hrow ${r.st}"><i></i><div><b>${r.label}</b><span>${r.val}</span><small>${r.note}</small></div></div>`).join(''); }

// ---------- servisná knižka ----------
// Celkový stav km zadá používateľ raz; ďalej sa dopočítava z počítadla km s FAP v riadiacej jednotke (beží aj bez appky).
const SVC_DEF = [['oil', 'Olej a olejový filter', 15000, 12], ['fuel', 'Palivový filter', 40000, 36], ['airf', 'Vzduchový filter', 40000, 36], ['cabin', 'Kabínový filter', 15000, 12],
  ['belt', 'Rozvody a vodné čerpadlo', 160000, 120], ['brake', 'Brzdová kvapalina', 0, 24], ['coolant', 'Chladiaca kvapalina', 0, 60], ['add', 'Doplnenie aditíva Eolys', 0, 0]]
  .map(([id, label, km, mon]) => ({ id, label, km, mon, lastKm: null, lastT: null }));
let svc = load('fapService', null);
if (!svc || !Array.isArray(svc.items)) svc = { odo: null, items: SVC_DEF.map(x => ({ ...x })), log: [] };
const svcSave = () => elm.demo || store('fapService', svc);
function fapKmNow() {
  if (!elm.demo && state.values.kmFine != null) return state.values.kmFine;
  const x = +localStorage.getItem('fapLastKm'); if (x) return x;
  for (let i = longH.length - 1; i >= 0; i--) if (longH[i][1] != null) return longH[i][1];
  return null;
}
function odoNow() { // null = nezadané, {km, reset} reset = počítadlo filtra začalo odznova
  const o = svc.odo; if (!o) return null;
  const f = fapKmNow(); if (o.f == null || f == null) return { km: o.km };
  return f < o.f - 50 ? { km: o.km, reset: true } : { km: Math.round(o.km + Math.max(0, f - o.f)) };
}
function odoLink() { if (svc.odo && svc.odo.f == null && !elm.demo && state.values.fapKm != null) { svc.odo.f = fapKmNow(); svcSave(); } }
function svcStatus(it) {
  const o = odoNow(), left = it.km && it.lastKm != null && o ? it.lastKm + it.km - o.km : null;
  let due = null; if (it.mon && it.lastT) { const d = new Date(it.lastT); d.setMonth(d.getMonth() + it.mon); due = Math.ceil((d - Date.now()) / DAY); }
  const st = left == null && due == null ? 'na' : (left != null && left <= 0) || (due != null && due <= 0) ? 'bad' : (left != null && left <= 1000) || (due != null && due <= 30) ? 'warn' : 'ok';
  const txt = [];
  const over = (left != null && left <= 0) || (due != null && due <= 0); // po termíne stačí napísať, čo je prekročené
  if (left != null && (!over || left <= 0)) txt.push(left === 0 ? 'práve teraz' : left < 0 ? `prekročené o ${sk(-left, 0)} km` : `ešte ${sk(left, 0)} km`);
  if (due != null && (!over || due <= 0)) txt.push(due === 0 ? 'termín je dnes' : due < 0 ? `termín uplynul pred ${-due} d` : due > 60 ? `ešte ${Math.round(due / 30.4)} mes.` : `ešte ${due} dní`);
  return { st, txt: txt.join(over ? ', ' : ' alebo ') || (it.lastT || it.lastKm != null ? 'bez intervalu' : 'zadaj, kedy sa to robilo naposledy') };
}
const isoDay = t => { const d = new Date(t); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const intIn = el => { const s = el.value.replace(/\s/g, ''); return /^\d{1,7}$/.test(s) ? +s : null; };
function renderService() {
  const box = $('#svcList'); if (!box) return;
  const o = odoNow();
  $('#svcOdo').textContent = !o ? 'Najprv zadaj, koľko má auto na tachometri.' : `Tachometer: asi ${sk(o.km, 0)} km` + (o.reset ? ' – počítadlo filtra sa vynulovalo, zadaj stav znova.' : svc.odo.f == null ? ' – po najbližšom pripojení sa začne počítať ďalej.' : ' (počíta sa samo, presnosť asi 8 km)');
  const open = [...box.querySelectorAll('details[open]')].map(x => x.dataset.id);
  box.innerHTML = svc.items.map(it => { const s = svcStatus(it);
    return `<details class="svc" data-id="${esc(it.id)}"${open.includes(it.id) ? ' open' : ''}><summary><div class="hrow ${s.st}"><i></i><div><b>${esc(it.label)}</b><small>${s.txt}</small></div></div></summary>
      <div class="svcform"><label>Naposledy pri km<input data-f="lastKm" inputmode="numeric" value="${it.lastKm ?? ''}"></label><label>Dátum<input data-f="lastT" type="date" value="${it.lastT ? isoDay(it.lastT) : ''}"></label>
      <label>Interval km<input data-f="km" inputmode="numeric" value="${it.km || ''}"></label><label>Interval mesiacov<input data-f="mon" inputmode="numeric" value="${it.mon || ''}"></label></div>
      <div class="btns"><button data-a="save">Uložiť</button><button data-a="done" class="primary">✓ Urobené dnes</button>${it.own ? '<button data-a="del" class="danger">Odstrániť</button>' : ''}</div></details>`; }).join('');
  $('#svcLog').innerHTML = svc.log.length ? svc.log.slice(0, 40).map(l => `<div class="rg"><b>${esc(l.label)}</b><small>${new Date(l.t).toLocaleDateString('sk-SK')}${l.km != null ? ' · ' + sk(l.km, 0) + ' km' : ''}</small></div>`).join('') : '<p class="muted small">Zatiaľ bez záznamu.</p>';
}
function svcClick(e) {
  const b = e.target.closest('button[data-a]'); if (!b) return;
  const el = b.closest('details'), it = svc.items.find(x => x.id === el.dataset.id); if (!it) return;
  const inp = f => el.querySelector(`[data-f="${f}"]`);
  if (b.dataset.a === 'del') { if (!confirm('Odstrániť položku „' + it.label + '“?')) return; svc.items = svc.items.filter(x => x !== it); }
  else {
    for (const f of ['lastKm', 'km', 'mon']) if (inp(f).value.trim() && intIn(inp(f)) == null) return flash('Zadaj celé číslo, napr. 15000.');
    it.km = intIn(inp('km')) || 0; it.mon = Math.min(600, intIn(inp('mon')) || 0);
    if (b.dataset.a === 'done') {
      const o = odoNow(); if (!o || o.reset) return flash('Najprv hore zadaj stav tachometra.');
      const same = svc.log[0] && svc.log[0].id === it.id && Date.now() - svc.log[0].t < DAY / 2;
      if (same && !confirm('Toto si dnes už zapísal. Zapísať znova?')) return;
      it.lastKm = o.km; it.lastT = Date.now(); svc.log.unshift({ t: it.lastT, id: it.id, label: it.label, km: o.km }); svc.log = svc.log.slice(0, 300);
    } else {
      const day = inp('lastT').value, t = day ? new Date(day + 'T12:00').getTime() : null;
      if (t && t > Date.now() + DAY) return flash('Dátum je v budúcnosti.');
      it.lastKm = intIn(inp('lastKm')); it.lastT = t || null;
    }
    el.open = false;
  }
  svcSave(); renderService(); svcNudge(); flash('Uložené ✓');
}
function odoSave() {
  const km = intIn($('#odoIn')); if (km == null || km < 1000) return flash('Zadaj stav tachometra, napr. 215400.');
  svc.odo = { km, f: fapKmNow(), t: Date.now() }; svcSave(); $('#odoIn').value = ''; renderService(); svcNudge(); flash('Uložené ✓');
}
function svcAdd() {
  const label = $('#svcNew').value.trim().slice(0, 60); if (!label) return flash('Napíš názov, napr. Brzdové platničky.');
  svc.items.push({ id: 'u' + Date.now(), label, km: 0, mon: 0, lastKm: null, lastT: null, own: true }); $('#svcNew').value = ''; svcSave(); renderService();
}
// Pás s upozornením: pri otvorení appky aj po načítaní km z auta. Vopred 1000 km / 30 dní.
// Po ťuknutí sa odloží: blížiaci sa termín o týždeň, prekročený o deň. Keď pribudne iná položka, ukáže sa hneď.
function svcDue() {
  const l = svc.items.map(it => ({ it, s: svcStatus(it) })).filter(x => x.s.st === 'bad' || x.s.st === 'warn');
  return { l, key: l.map(x => x.it.id + ':' + x.s.st).sort().join(), bad: l.some(x => x.s.st === 'bad') };
}
function svcNudge() {
  const bar = $('#svcBar'), d = svcDue(), seen = load('fapSvcSeen', null) || {};
  if (elm.demo || !d.l.length || (seen.key === d.key && Date.now() - seen.t < (d.bad ? 1 : 7) * DAY)) { bar.hidden = true; return; }
  const part = (st, txt) => { const a = d.l.filter(x => x.s.st === st).map(x => `${x.it.label} (${x.s.txt})`); return a.length ? txt + a.join(', ') : ''; };
  bar.textContent = '🔧 ' + [part('bad', 'Servis po termíne: '), part('warn', 'Blíži sa servis: ')].filter(Boolean).join(' · ') + ' – ťukni pre podrobnosti';
  bar.hidden = false;
}
function svcSeen() { store('fapSvcSeen', { t: Date.now(), key: svcDue().key }); $('#svcBar').hidden = true; showTab('tab-svc'); }
function svcClean(x) { // zo súboru zálohy sa prevezmú len známe polia
  if (!x || !Array.isArray(x.items)) return null;
  const n = (v, max = 5e12) => typeof v === 'number' && isFinite(v) && v >= 0 && v <= max ? v : null, id = v => /^[a-z0-9]{1,24}$/i.test(v) ? String(v) : null;
  return { odo: x.odo && n(x.odo.km) != null ? { km: n(x.odo.km), f: n(x.odo.f), t: n(x.odo.t) } : null,
    items: x.items.filter(i => i && id(i.id)).slice(0, 100).map(i => ({ id: id(i.id), label: String(i.label || '').slice(0, 60), km: n(i.km) || 0, mon: n(i.mon, 600) || 0, lastKm: n(i.lastKm), lastT: n(i.lastT), ...(i.own ? { own: true } : {}) })),
    log: (Array.isArray(x.log) ? x.log : []).filter(l => l && n(l.t)).slice(0, 300).map(l => ({ t: n(l.t), id: id(l.id) || '', label: String(l.label || '').slice(0, 60), km: n(l.km) })) };
}
function svcMerge(a, b) { // a = v telefóne, b = zo zálohy; pri zhode vyhráva novší servis
  if (!b) return a;
  const items = a.items.map(i => { const j = b.items.find(y => y.id === i.id); return j && (j.lastT || 0) > (i.lastT || 0) || (j && i.lastT == null && i.lastKm == null) ? j : i; });
  for (const j of b.items) if (!items.some(i => i.id === j.id)) items.push(j);
  const m = new Map(); for (const l of b.log.concat(a.log)) m.set(l.t + l.id, l);
  return { odo: !a.odo || (b.odo && (b.odo.t || 0) > (a.odo.t || 0)) ? b.odo : a.odo, items, log: [...m.values()].sort((x, y) => y.t - x.t).slice(0, 300) };
}

// ---------- správa pre mechanika ----------
function reportHtml() {
  const v = state.values, o = odoNow(), day = t => new Date(t).toLocaleDateString('sk-SK'), tm = t => new Date(t).toLocaleString('sk-SK', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const table = (head, rows) => rows.length ? `<table><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr>${rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>` : '<p>Bez údajov.</p>';
  const dtc = r => (typeof DTC_TXT !== 'undefined' && DTC_TXT[r]) || 'neznámy kód', S = { ok: 'v norme', warn: 'sledovať', bad: 'problém', na: 'nehodnotené' };
  const fap = ECU.params.filter(p => p.g === 'fap' && v[p.id] != null && !p.m).map(p => [p.label, fmt(v[p.id], p) + ' ' + p.unit]);
  const fresh = state.lastSeen ? `Hodnoty z auta: ${tm(state.lastSeen)}` : 'Bez aktuálneho pripojenia k autu – chýbajú okamžité hodnoty.';
  return `<!DOCTYPE html><html lang="sk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Správa o vozidle</title><style>body{font:14px/1.45 -apple-system,Arial,sans-serif;color:#111;background:#fff;max-width:760px;margin:0 auto;padding:16px}h1{font-size:21px;margin:0}h2{font-size:15px;margin:18px 0 6px;border-bottom:1px solid #999}table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:3px 8px 3px 0;border-bottom:1px solid #ddd;vertical-align:top}p{margin:4px 0}@media print{body{padding:0}h2,tr{break-inside:avoid}}</style></head><body>
<h1>Peugeot 3008 · 2.0 HDi 110 kW</h1><p>Riadiaca jednotka Delphi DCM3.5${state.cal ? ', kalibrácia ' + esc(state.cal.hex) : ''}${o ? ' · tachometer asi ' + sk(o.km, 0) + ' km' : ''}</p><p>Vytvorené ${tm(Date.now())}. ${fresh}</p>
<h2>Chyby v pamäti motora</h2>${v.dtc == null || !state.dtcs ? '<p>Nenačítané.</p>' : state.dtcs.length ? table(['Kód', 'Popis', 'Stav'], state.dtcs.map(d => [d.code, d.text, d.status])) : '<p>Žiadne.</p>'}
<h2>Zaznamenané chyby</h2>${table(['Kedy', 'Kód', 'Popis', 'Hodnoty pri zistení'], faults.slice(0, 10).map(f => [tm(f.t), f.code, dtc(f.raw), Object.keys(SNAP).filter(k => f.snap && f.snap[k] != null).map(k => `${SNAP[k][0]} ${sk(f.snap[k], SNAP[k][2])} ${SNAP[k][1]}`).join(', ') || '–']))}
<h2>Filter FAP</h2>${table(['Údaj', 'Hodnota'], fap)}
<h2>Stav motora (skutočná / požadovaná)</h2>${table(['Diel', 'Hodnota', 'Hodnotenie', 'Poznámka'], HEALTH.filter(h => h.r).map(h => [h.label, h.r.val, S[h.st] || '', h.r.note || '']))}
<h2>Vývoj v čase</h2>${table(['Údaj', 'Posledné jazdy', 'Poznámka'], trendRows().filter(r => r.val !== '–').map(r => [r.label, r.val, r.note]))}
<h2>Štarty (napätie batérie)</h2>${table(['Kedy', 'Motor', 'Pred štartom', 'Najmenej', 'Po štarte'], starts.slice(0, 5).map(s => [tm(s.t), s.cool == null ? '–' : Math.round(s.cool) + ' °C', sk(s.rest) + ' V', sk(s.min) + ' V', sk(s.chg) + ' V']))}
<h2>Regenerácie</h2>${table(['Kedy', 'Trvanie', 'Priebeh'], regens.slice(0, 5).map(r => r.offline ? [day(r.found), '–', `bez appky, pri ${sk(r.atKm, 0)} km s FAP`] : [tm(r.start), Math.round((r.end - r.start) / 60000) + ' min', `max ${Math.round(r.tMax)} °C` + (r.intr ? ', prerušená vypnutím motora' : r.cut ? ', koniec nezachytený' : '')]))}
<h2>Servis</h2>${table(['Kedy', 'Čo', 'Km'], svc.log.slice(0, 15).map(l => [day(l.t), l.label, l.km == null ? '–' : sk(l.km, 0)]))}
<p style="margin-top:16px;color:#555">Hodnoty prečítané z riadiacej jednotky motora. Hodnotenie je orientačné a nenahrádza diagnostiku v servise.</p></body></html>`;
}
function reportShare() { if (elm.demo) flash('Pozor: v ukážke sú v správe vymyslené dáta.'); return shareFile((elm.demo ? 'UKAZKA-' : '') + 'sprava-peugeot-' + stamp() + '.html', reportHtml(), 'text/html'); }

function renderExtras() { renderFuel(); renderTrends(); renderMonths(); }
function extrasInit() {
  $('#btnFuelFix').onclick = fuelFix; $('#btnOdo').onclick = odoSave; $('#btnSvcAdd').onclick = svcAdd; $('#svcList').onclick = svcClick; $('#btnReport').onclick = reportShare; $('#svcBar').onclick = svcSeen;
  svcNudge();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') svcNudge(); });
}
