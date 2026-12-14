// FAP Monitor – hlavná logika
const $ = s => document.querySelector(s);
const elm = new Elm(msg => addLog('i', msg));
const state = { running: false, values: {}, raw: {}, lastSeen: 0, rec: [], recording: false, explore: null, ecuId: '' };
const LS_HIST = 'fap-history', LS_LAST = 'fap-last';

// ---------- denník komunikácie ----------
const logLines = [];
function addLog(kind, msg) {
  const t = new Date().toLocaleTimeString('sk-SK');
  logLines.push(`${t} ${kind === 'tx' ? '→' : kind === 'rx' ? '←' : '•'} ${msg}`);
  if (logLines.length > 400) logLines.shift();
  const el = $('#log'); if (el && !el.closest('[hidden]')) { el.textContent = logLines.slice(-150).join('\n'); el.scrollTop = el.scrollHeight; }
}
async function cmd(c, timeout) {
  addLog('tx', c);
  const r = await elm.send(c, timeout);
  addLog('rx', r.replace(/[\r\n]+/g, ' | '));
  if (state.recording) state.rec.push([Date.now(), c, r.replace(/[\r\n]+/g, ' ')]);
  return r;
}

// ---------- pripojenie ----------
function setStatus(txt, cls) { const s = $('#status'); s.textContent = txt; s.className = 'status ' + (cls || ''); }

async function start(demo) {
  elm.demo = !!demo;
  try {
    setStatus('Pripájam…', 'busy');
    if (!demo) {
      if (!elm.supported) { showNoBt(); setStatus('Bluetooth nie je dostupný', 'err'); return; }
      const name = await elm.connect();
      addLog('i', 'Pripojené: ' + name);
      elm.onDisconnect = () => { state.running = false; setStatus('Adaptér odpojený', 'err'); toggleButtons(false); };
    }
    await initElm();
    toggleButtons(true);
    state.running = true;
    pollLoop();
  } catch (e) {
    addLog('i', 'Chyba: ' + e.message);
    setStatus(e.name === 'NotFoundError' ? 'Výber zrušený' : 'Chyba: ' + e.message, 'err');
  }
}

function stop() { state.running = false; elm.disconnect(); toggleButtons(false); setStatus(elm.demo ? 'Ukážka zastavená' : 'Odpojené'); }

function toggleButtons(on) {
  $('#btnConnect').hidden = on; $('#btnDemo').hidden = on; $('#btnStop').hidden = !on;
}

async function initElm() {
  setStatus('Nastavujem adaptér…', 'busy');
  await cmd('ATZ', 4000);
  for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATSP6', 'ATAT1', 'ATST96',
    'ATSH' + ECU.header, 'ATCRA' + ECU.response, 'ATFCSH' + ECU.header, 'ATFCSD300000', 'ATFCSM1', 'ATCAF1']) {
    await cmd(c);
  }
  setStatus('Hľadám riadiacu jednotku motora…', 'busy');
  let r = normalizeResponse(await cmd('21FE', 4000));
  if (!r.ok) { // skús bez filtra prijímacej adresy
    addLog('i', 'Bez odpovede s filtrom 688, skúšam automatický príjem');
    await cmd('ATAR');
    r = normalizeResponse(await cmd('21FE', 4000));
  }
  if (r.ok && r.negative) { // jednotka chce diagnostickú reláciu
    addLog('i', 'Jednotka odmietla, otváram diagnostickú reláciu 10C0');
    await cmd('10C0'); state.session = true;
    r = normalizeResponse(await cmd('21FE', 4000));
  }
  if (!r.ok) throw new Error('Riadiaca jednotka motora neodpovedá (' + r.err + '). Je zapnuté zapaľovanie?');
  state.ecuId = r.payload;
  $('#ecuId').textContent = r.payload.substring(4, 40);
  setStatus(elm.demo ? 'Ukážkový režim – vymyslené dáta' : 'Pripojené k motoru', 'ok');
}

// ---------- čítanie dát ----------
async function pollLoop() {
  let n = 0, lastTester = Date.now();
  while (state.running) {
    if (state.explore && state.explore.ids.length) { await exploreTick(); continue; }
    for (const b of ECU.blocks) {
      if (!state.running) return;
      const r = normalizeResponse(await cmd(b));
      if (r.ok && !r.negative) { state.raw[b] = r.resp; state.lastSeen = Date.now(); }
    }
    if (n % 20 === 0) {
      const d = normalizeResponse(await cmd('17FF00'));
      if (d.ok && !d.negative) state.values.dtc = parseInt(d.resp.substring(4, 6), 16);
    }
    if (state.session && Date.now() - lastTester > 2000) { await cmd('3E00'); lastTester = Date.now(); }
    computeValues(); render(); n++;
  }
}

function computeValues() {
  for (const p of ECU.params) {
    const v = decodeParam(p, state.raw[p.cmd]);
    if (v !== null) state.values[p.id] = v;
  }
  trackRegen();
}

// ---------- história regenerácií ----------
function history() { try { return JSON.parse(localStorage.getItem(LS_HIST)) || []; } catch { return []; } }
function trackRegen() {
  const km = state.values.fapKm; if (km == null) return;
  let last; try { last = JSON.parse(localStorage.getItem(LS_LAST)); } catch {}
  if (!elm.demo) {
    if (last && last.fapKm - km > 30) { // počítadlo kilometrov od regenerácie spadlo => prebehla regenerácia
      const h = history(); h.unshift({ date: Date.now(), kmBefore: last.fapKm, sootBefore: last.soot ?? null });
      localStorage.setItem(LS_HIST, JSON.stringify(h.slice(0, 50)));
      flash('Zistená nová regenerácia FAP (po ' + Math.round(last.fapKm) + ' km)');
    }
    localStorage.setItem(LS_LAST, JSON.stringify({ fapKm: km, soot: state.values.soot ?? null, t: Date.now() }));
  }
}

// ---------- vykreslenie ----------
const fmt = (v, p) => v == null ? '–' : (p && p.f < 1 ? v.toFixed(p.f === 0.01 ? 2 : 1) : Math.round(v).toLocaleString('sk-SK'));

function render() {
  const v = state.values;
  // hlavný kruh – zanesenie
  const soot = v.soot;
  const pct = soot == null ? 0 : Math.max(0, Math.min(100, soot));
  $('#gaugeArc').style.strokeDashoffset = 314 - 314 * pct / 100;
  $('#gaugeArc').style.opacity = soot == null ? 0 : 1;
  $('#gaugeArc').style.stroke = pct < 50 ? 'var(--ok)' : pct < 80 ? 'var(--warn)' : 'var(--bad)';
  $('#sootVal').textContent = soot == null ? '–' : Math.round(soot);
  $('#sootTxt').textContent = soot == null ? 'čakám na dáta' : pct < 50 ? 'filter v poriadku' : pct < 80 ? 'zanáša sa' : 'regenerácia čoskoro';
  $('#fapKm').textContent = fmt(v.fapKm);
  $('#fapKmBar').style.width = Math.min(100, (v.fapKm || 0) / 10) + '%';
  $('#addNow').textContent = fmt(v.addNow);
  $('#addCap').textContent = v.addCap ? '/ ' + Math.round(v.addCap) + ' mL' : 'mL';
  $('#addBar').style.width = v.addCap ? Math.min(100, 100 * v.addNow / v.addCap) + '%' : '0%';
  $('#fapLife').textContent = fmt(v.fapLife);
  $('#dtc').textContent = v.dtc == null ? '–' : v.dtc;
  // zoznamy
  for (const g of ['eng', 'oth']) {
    const box = $('#list-' + g);
    if (!box.children.length) box.innerHTML = ECU.params.filter(p => p.g === g).map(p =>
      `<div class="row"><span>${p.label}</span><b id="v-${p.id}">–</b><small>${p.unit}</small></div>`).join('');
    for (const p of ECU.params.filter(p => p.g === g)) $('#v-' + p.id).textContent = fmt(v[p.id], p);
  }
  // regenerácia – odhad: EGR zatvorený pri jazde + vysoké otáčky volnobehu nie sú spoľahlivé, preto len informácia
  $('#seen').textContent = state.lastSeen ? 'aktualizované ' + new Date(state.lastSeen).toLocaleTimeString('sk-SK') : '';
  renderHistory();
}

function renderHistory() {
  const h = history();
  $('#history').innerHTML = h.length ? h.map(x =>
    `<div class="row"><span>${new Date(x.date).toLocaleString('sk-SK', { day: 'numeric', month: 'numeric', year: '2-digit', hour: '2-digit', minute: '2-digit' })}</span><b>${Math.round(x.kmBefore)} km</b><small>${x.sootBefore != null ? Math.round(x.sootBefore) + ' %' : ''}</small></div>`).join('')
    : '<p class="muted">Zatiaľ žiadna. Aplikácia si regeneráciu všimne, keď počítadlo km od regenerácie spadne na nulu.</p>';
}

function flash(t) { const f = $('#flash'); f.textContent = t; f.hidden = false; setTimeout(() => f.hidden = true, 8000); }

// ---------- prieskum (hľadanie teploty a tlaku FAP) ----------
async function scanIds() {
  if (!state.running) { flash('Najprv sa pripoj'); return; }
  const found = [];
  state.explore = { ids: [], base: {}, prev: {}, min: {}, max: {} };
  $('#scanOut').textContent = 'Skenujem 21C0 – 21FF…';
  const wasRunning = state.running; state.running = false; await elm.queue;
  for (let id = 0xC0; id <= 0xFF; id++) {
    const c = '21' + id.toString(16).toUpperCase();
    const r = normalizeResponse(await cmd(c, 1500));
    if (r.ok && !r.negative) found.push(c);
    $('#scanOut').textContent = `Skenujem ${c}… nájdené: ${found.join(', ') || '–'}`;
  }
  $('#scanOut').textContent = 'Odpovedajú: ' + (found.join(', ') || 'nič');
  $('#exploreIds').value = found.join(' ');
  state.running = wasRunning; if (wasRunning) pollLoop();
}

function startExplore() {
  const ids = $('#exploreIds').value.toUpperCase().split(/[\s,;]+/).filter(x => /^2[12][0-9A-F]{2,4}$/.test(x));
  if (!ids.length) { flash('Zadaj príkazy, napr. 21CB 21D0'); return; }
  state.explore = { ids, base: {}, prev: {}, min: {}, max: {}, i: 0 };
  $('#explore').innerHTML = '';
}
function stopExplore() { state.explore = null; }

async function exploreTick() {
  const ex = state.explore; const c = ex.ids[ex.i++ % ex.ids.length];
  const r = normalizeResponse(await cmd(c));
  if (!r.ok || r.negative) return;
  const bytes = r.payload.substring(4).match(/../g) || [];
  ex.base[c] ??= bytes; ex.min[c] ??= bytes.map(b => parseInt(b, 16)); ex.max[c] ??= bytes.map(b => parseInt(b, 16));
  bytes.forEach((b, i) => { const n = parseInt(b, 16); ex.min[c][i] = Math.min(ex.min[c][i] ?? n, n); ex.max[c][i] = Math.max(ex.max[c][i] ?? n, n); });
  let box = document.getElementById('ex-' + c);
  if (!box) { box = document.createElement('div'); box.id = 'ex-' + c; box.className = 'exblock'; $('#explore').appendChild(box); }
  box.innerHTML = `<h4>${c} <small>${bytes.length} B</small></h4><div class="bytes">` + bytes.map((b, i) => {
    const changed = ex.max[c][i] !== ex.min[c][i];
    const idx = 6 + i * 2; // index v reťazci LL61xx..
    return `<div class="byte ${changed ? 'chg' : ''}" title="index ${idx}"><i>${i}</i><b>${b}</b><span>${parseInt(b, 16)}</span>${changed ? `<em>${ex.min[c][i]}–${ex.max[c][i]}</em>` : ''}</div>`;
  }).join('') + '</div>';
}

// ---------- záznam a export ----------
function toggleRec() {
  state.recording = !state.recording;
  if (state.recording) state.rec = [];
  $('#btnRec').textContent = state.recording ? '■ Zastaviť záznam (' + 0 + ')' : '● Nahrávať záznam';
  $('#btnRec').classList.toggle('rec', state.recording);
  if (!state.recording && state.rec.length) exportRec();
}
setInterval(() => { if (state.recording) $('#btnRec').textContent = '■ Zastaviť záznam (' + state.rec.length + ')'; }, 1000);

async function exportRec() {
  const csv = 'cas;prikaz;odpoved\n' + state.rec.map(r => `${new Date(r[0]).toISOString()};${r[1]};${r[2]}`).join('\n');
  const name = 'fap-zaznam-' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.csv';
  const file = new File([csv], name, { type: 'text/csv' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch {}
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click();
}

function showNoBt() {
  $('#noBt').hidden = false;
}

// ---------- UI ----------
document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
  document.querySelectorAll('nav button').forEach(x => x.classList.toggle('on', x === b));
  document.querySelectorAll('main > section').forEach(s => s.hidden = s.id !== b.dataset.tab);
  if (b.dataset.tab === 'tab-log') addLog('i', 'zobrazenie denníka');
});
$('#btnConnect').onclick = () => start(false);
$('#btnDemo').onclick = () => start(true);
$('#btnStop').onclick = stop;
$('#btnScan').onclick = scanIds;
$('#btnExplore').onclick = startExplore;
$('#btnExploreStop').onclick = stopExplore;
$('#btnRec').onclick = toggleRec;
$('#btnClearHist').onclick = () => { if (confirm('Vymazať históriu regenerácií?')) { localStorage.removeItem(LS_HIST); renderHistory(); } };
$('#ecuName').textContent = ECU.name;
if (!elm.supported) showNoBt();
render();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
