// FAP Monitor – hlavná logika
const $ = s => document.querySelector(s);
const elm = new Elm(msg => addLog('i', msg));
const state = { running: false, values: {}, raw: {}, lastSeen: 0, rec: [], recording: false, explore: null, ecuId: '' };

// ---------- denník komunikácie ----------
const logLines = [];
function addLog(kind, msg) {
  const t = new Date().toLocaleTimeString('sk-SK');
  logLines.push(`${t} ${kind === 'tx' ? '→' : kind === 'rx' ? '←' : '•'} ${msg}`);
  if (logLines.length > 3000) logLines.shift();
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

// ---------- automatické pripojenie ----------
// Po otvorení appky a po výpadku (vypnuté zapaľovanie) sa skúša znova pripojiť k naposledy použitému adaptéru.
const auto = { on: false, timer: null, busy: false };
function autoStop() { auto.on = false; clearTimeout(auto.timer); }
async function autoTry(first) {
  if (!auto.on || state.running || auto.busy) return;
  const dev = await elm.knownDevice();
  if (!dev) { if (first) setStatus('Klepni na Pripojiť', ''); auto.on = false; return; }
  auto.busy = true;
  setStatus('Hľadám adaptér ' + (dev.name || '') + '…', 'busy');
  try { await start(false, dev); } catch {}
  auto.busy = false;
  if (!state.running && auto.on) { setStatus('Adaptér nedostupný – skúšam znova (zapni zapaľovanie)', ''); auto.timer = setTimeout(() => autoTry(false), 5000); }
}
function autoStart() { if (auto.on || state.running || elm.demo) return; auto.on = true; autoTry(true); }

async function start(demo, dev) {
  elm.demo = !!demo;
  if (!dev) autoStop();
  try {
    setStatus('Pripájam…', 'busy');
    if (!demo) {
      if (!elm.supported) { showNoBt(); setStatus('Bluetooth nie je dostupný', 'err'); return; }
      const name = await elm.connect(dev);
      addLog('i', 'Pripojené: ' + name);
      elm.onDisconnect = () => {
        const was = state.running; state.running = false; toggleButtons(false);
        setStatus('Adaptér odpojený', 'err');
        if (was && !state.userStop) { addLog('i', 'Spojenie stratené – automaticky sa pripojím znova'); setTimeout(autoStart, 2000); }
      };
    }
    state.userStop = false;
    await initElm();
    toggleButtons(true);
    state.running = true;
    pollLoop();
  } catch (e) {
    addLog('i', 'Chyba: ' + e.message);
    setStatus(e.name === 'NotFoundError' ? 'Výber zrušený' : 'Chyba: ' + e.message, 'err');
  }
}

function stop() { autoStop(); state.userStop = true; state.running = false; elm.disconnect(); toggleButtons(false); setStatus(elm.demo ? 'Ukážka zastavená' : 'Odpojené'); }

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
  // skúša identifikáciu aj priamo dátový blok – niektoré jednotky 21FE nepoznajú
  const probe = async (what) => {
    for (const c of ['21FE', '21C9']) {
      const r = normalizeResponse(await cmd(req(c), 3000));
      if (r.ok && !r.negative) return r;
      if (r.ok && r.negative && !state.session) { // jednotka chce diagnostickú reláciu
        addLog('i', what + ': odmietnuté, otváram reláciu 10C0');
        await cmd('10C0', 3000); state.session = true;
        const r2 = normalizeResponse(await cmd(req(c), 3000));
        if (r2.ok && !r2.negative) return r2;
      }
    }
    return null;
  };
  // poradie ako vo FAPlite: ATAL, ATV1 (premenlivá dĺžka CAN rámca – PSA), 81 (StartCommunication), 1003
  const startComm = async () => { await cmd('81', 3000); await cmd('1003', 3000); state.session = true; };
  const steps = [
    ['ATV1 + 81/1003 (ako FAPlite)', async () => { await cmd('ATAL'); await cmd('ATV1'); state.engV = 'ATV1'; await startComm(); }],
    ['ATV0 + 81/1003', async () => { await cmd('ATV0'); state.engV = 'ATV0'; await startComm(); }],
    ['ATV1 bez filtra', async () => { await cmd('ATV1'); state.engV = 'ATV1'; await cmd('ATAR'); state.autoRx = true; await startComm(); }],
    ['relácia 10C0', async () => { await cmd('10C0', 3000); state.session = true; }],
    ['relácia 1081', async () => { await cmd('1081', 3000); state.session = true; }],
    ['adresa 6A9', async () => { await cmd('ATSH6A9'); await cmd('ATFCSH6A9'); ECU.header = '6A9'; }],
  ];
  const saved = localStorage.getItem('fapStep');
  steps.sort((a, b) => (b[0] === saved) - (a[0] === saved));
  state.startComm = startComm;
  let r = null;
  for (const [what, prep] of steps) {
    setStatus('Hľadám motor: ' + what + '…', 'busy');
    addLog('i', 'Skúšam: ' + what);
    await prep();
    r = await probe(what);
    if (r) { addLog('i', 'Motor odpovedá (' + what + ')'); localStorage.setItem('fapStep', what); break; }
  }
  if (!r) {
    // diagnostika: odpovedá auto vôbec na štandardné OBD2?
    await cmd('ATSH7DF'); await cmd('ATAR');
    const o = normalizeResponse(await cmd('0100', 5000));
    await cmd('ATSP0'); const o2 = normalizeResponse(await cmd('0100', 8000)); await cmd('ATDPN');
    const obd = (o.ok && !o.negative) || (o2.ok && !o2.negative);
    throw new Error(obd
      ? 'Auto odpovedá na bežné OBD2, ale motor nie na diagnostiku PSA. Pošli screenshot Denníka (⚙ → Denník).'
      : 'Auto neodpovedá vôbec (' + (o2.err || o.err) + '). Naštartuj motor, skontroluj, či je adaptér zasunutý až na doraz, a či iná aplikácia (Car Scanner) nie je pripojená k adaptéru.');
  }
  state.blocksOk = await unlockBlocks();
  state.ecuId = r.payload;
  $('#ecuId').textContent = r.payload.startsWith('61FE') ? r.payload.substring(4, 40) : '';
  await checkCal(r);
  setStatus(elm.demo ? 'Ukážkový režim – vymyslené dáta' : 'Pripojené k motoru', 'ok');
}

// Over, že ide o variantu DCM35v2 (iná varianta = iné pozície parametrov, hodnoty by boli nezmyselné)
async function checkCal(r) {
  let fe = r.payload.startsWith('61FE') ? r.resp : null, x80 = null;
  if (!fe) { const a = normalizeResponse(await cmd('21FE', 3000)); if (a.ok && !a.negative) fe = a.resp; }
  let cal = calFrom(fe, null);
  if (!cal) { const b = normalizeResponse(await cmd('2180', 3000)); if (b.ok && !b.negative) x80 = b.resp; cal = calFrom(fe, x80); }
  state.cal = cal;
  const t = cal ? `kalibrácia ${cal.hex}` + (cal.v2 ? ' · DCM35v2 ✓' : ' · NIE JE DCM35v2') : 'kalibrácia neznáma';
  addLog('i', 'Riadiaca jednotka: ' + t);
  $('#ecuCal').textContent = t;
  if (cal && !cal.v2) flash('Pozor: riadiaca jednotka nie je varianta DCM35v2 – niektoré hodnoty môžu byť nesprávne. Pošli mi Denník.');
}

// Motor po pripojení cez CAN dáva len bloky 21D1–21D9; FAPlite čítala 21C9–21CD.
// Skúsime diagnostické relácie a potom K-line (ISO 14230), cez ktorú FAPlite pravdepodobne komunikovala.
async function unlockBlocks() {
  const test = async () => { const r = normalizeResponse(await cmd(req('21C9'), 3000)); addLog('i', '21C9 → ' + (r.ok ? r.payload.substring(0, 12) : r.err)); return r.ok && !r.negative; };
  setStatus('Sprístupňujem dáta FAP…', 'busy');
  if (await test()) { addLog('i', 'Bloky 21C9–21CD dostupné'); return true; }
  for (const seq of [['10C0'], ['10A4'], ['10C0', '10A4'], ['2180'], ['1085'], ['1081']]) {
    addLog('i', 'Skúšam reláciu: ' + seq.join(' + '));
    for (const c of seq) await cmd(c, 3000);
    state.session = true;
    if (await test()) { addLog('i', 'Bloky dostupné po ' + seq.join(' + ')); localStorage.setItem('fapUnlock', seq.join(',')); return true; }
  }
  addLog('i', 'Skúšam K-line (ISO 14230 fast init)');
  setStatus('Skúšam K-line…', 'busy');
  for (const c of ['ATSP5', 'ATSH8110F1', 'ATST96']) await cmd(c);
  await cmd('ATFI', 6000);
  for (const c of ['81', '10C0', '10A4']) await cmd(c, 3000);
  state.session = true;
  if (await test()) { addLog('i', 'Bloky dostupné cez K-line'); state.kline = true; localStorage.setItem('fapUnlock', 'kline'); return true; }
  addLog('i', 'Nepodarilo sa – vraciam CAN, budem čítať 21D1–21D9');
  for (const c of ['ATSP6', 'ATSH' + ECU.header, 'ATFCSH' + ECU.header, 'ATFCSD300000', 'ATFCSM1', 'ATV1']) await cmd(c);
  await cmd(state.autoRx ? 'ATAR' : 'ATCRA' + ECU.response);
  await cmd('81', 3000);
  $('#exploreIds').value = '21D1 21D2 21D5 21D6 21D7 21D8 21D9';
  return false;
}

// Záloha: štandardné OBD2 (mode 01) – otáčky, rýchlosť, teploty… keď bloky PSA nejdú
const OBD_PIDS = [
  ['0C', b => (b[0] * 256 + b[1]) / 4, 'rpm'], ['0D', b => b[0], 'speed'], ['05', b => b[0] - 40, 'coolant'],
  ['0B', b => b[0] * 10, 'boost'], ['04', b => b[0] * 100 / 255, 'load'], ['0F', b => b[0] - 40, 'iat'],
  ['10', b => (b[0] * 256 + b[1]) / 100, 'maf'], ['11', b => b[0] * 100 / 255, 'pedal'],
];
async function obdPoll() {
  await cmd('ATSH7DF'); await cmd('ATCRA7E8');
  for (const [pid, f, id] of OBD_PIDS) {
    if (!state.running) break;
    const r = normalizeResponse(await cmd('01' + pid)); noteResult(r);
    const i = r.ok ? r.payload.indexOf('41' + pid) : -1;
    if (i >= 0) { const b = (r.payload.substring(i + 4).match(/../g) || []).map(x => parseInt(x, 16)); state.values[id] = f(b); state.lastSeen = Date.now(); }
  }
  await cmd('ATSH' + ECU.header); await cmd(state.autoRx ? 'ATAR' : 'ATCRA' + ECU.response);
}

// ---------- čítanie dát ----------
let fails = 0;
function noteResult(r) { if (r.ok) fails = 0; else fails++; }
async function recover() {
  addLog('i', 'Motor prestal odpovedať – obnovujem reláciu');
  setStatus('Obnovujem spojenie s motorom…', 'busy');
  if (state.kline) { await cmd('ATFI', 6000); for (const c of ['81', '10C0', '10A4']) await cmd(c, 3000); }
  else {
    if (state.startComm) await state.startComm(); else await cmd('81', 3000);
    const u = localStorage.getItem('fapUnlock'); if (u && u !== 'kline') for (const c of u.split(',')) await cmd(c, 3000);
  }
  fails = 0; setStatus('Pripojené k motoru', 'ok');
}
async function pollLoop() {
  let n = 0, lastTester = Date.now();
  while (state.running) {
    if (fails >= 6) await recover();
    if (state.session && Date.now() - lastTester > 2000) { await cmd('3E'); lastTester = Date.now(); }
    if (state.explore && state.explore.ids.length) { await exploreTick(); continue; }
    if (clim.on) { await climTick(); continue; }
    if (!state.blocksOk) await obdPoll();
    else for (const b of ECU.blocks) {
      if (!state.running) return;
      const r = normalizeResponse(await cmd(req(b))); noteResult(r);
      if (r.ok && !r.negative) { state.raw[b] = r.resp; state.lastSeen = Date.now(); }
    }
    if (n % 20 === 0) {
      const d = normalizeResponse(await cmd('17FF00'));
      if (d.ok && !d.negative) { state.values.dtc = parseInt(d.resp.substring(4, 6), 16); state.dtcs = decodeDtcs(d.resp); }
    }
    computeValues(); guessRegen(); trackRegen(); evalHealth(); render(); n++;
  }
}

function computeValues() {
  for (const p of ECU.params) {
    const v = decodeParam(p, state.raw[p.cmd]);
    if (v !== null) state.values[p.id] = v;
  }
}

// ---------- odhad regenerácie podľa EGR ----------
// Pri bežnej jazde (teplý motor, mierny plyn) má EGR požiadavku desiatky %. Počas regenerácie ju jednotka drží na ~0.
// Na voľnobehu to neplatí (aj bez regenerácie býva 0–4 %), preto rátame len počas jazdy.
const regen = { since: null, lastOpen: 0, samples: 0 };
function guessRegen() {
  const v = state.values, now = Date.now();
  const driving = v.coolant >= 70 && v.speed >= 20 && v.pedal >= 5 && v.pedal <= 60 && v.rpm >= 1200;
  if (!driving || v.egrReq == null) return; // brzdenie motorom, voľnobeh, studený motor – nič nemeníme
  if (v.egrReq > 3) { regen.since = null; regen.lastOpen = now; regen.samples = 0; return; }
  if (regen.since == null) regen.since = now;
  regen.samples++;
}
function regenText() {
  if (!regen.since) return regen.lastOpen ? ['EGR pracuje normálne – regenerácia nebeží', ''] : ['čakám na jazdu (teplý motor, mierny plyn)', ''];
  const sec = Math.round((Date.now() - regen.since) / 1000);
  if (sec < 60 || regen.samples < 10) return [`EGR zatvorený ${sec} s pri jazde – sledujem`, 'warn'];
  return [`Pravdepodobne beží regenerácia – EGR zatvorený ${Math.floor(sec / 60)} min ${sec % 60} s. Nevypínaj motor.`, 'bad'];
}

// ---------- vykreslenie ----------
const fmt = (v, p) => v == null ? '–' : p && p.m ? (v ? 'áno' : 'nie') : (p && p.f < 1 ? v.toFixed(p.f <= 0.01 ? 2 : 1) : Math.round(v).toLocaleString('sk-SK'));

function render() {
  const v = state.values;
  // hlavný kruh – teplota FAP (0–700 °C)
  const t = v.fapTemp, rOn = v.regenOn === 1;
  const pct = t == null ? 0 : Math.max(0, Math.min(100, t / 7));
  $('#gaugeArc').style.strokeDashoffset = 314 - 314 * pct / 100;
  $('#gaugeArc').style.opacity = t == null ? 0 : 1;
  $('#gaugeArc').style.stroke = rOn || t >= 500 ? 'var(--bad)' : t >= 350 ? 'var(--warn)' : 'var(--ok)';
  $('#tempVal').textContent = t == null ? '–' : t <= 100 ? '≤100' : Math.round(t);
  $('#tempTxt').textContent = t == null ? 'čakám na dáta' : rOn ? 'REGENERÁCIA BEŽÍ' : t <= 100 ? '' : t < 350 ? 'bežná prevádzka' : t < 500 ? 'horúci filter' : 'veľmi horúci – možná regenerácia';
  $('#sootG').textContent = v.sootG == null ? '–' : v.sootG.toFixed(2);
  $('#sootBar').style.width = v.sootG == null ? '0%' : Math.min(100, v.sootG / 6 * 100) + '%';
  $('#dp').textContent = fmt(v.dp);
  $('#lastRegen').textContent = fmt(v.lastRegen);
  $('#avgRegen').textContent = fmt(v.avgRegen);
  $('#ash').textContent = fmt(v.ash);
  $('#deposit').textContent = fmt(v.deposit);
  $('#fapKm').textContent = fmt(v.fapKm);
  $('#addNow').textContent = fmt(v.addNow);
  $('#addCap').textContent = v.addCap ? '/ ' + Math.round(v.addCap) + ' mL' : 'mL';
  $('#addBar').style.width = v.addCap ? Math.min(100, 100 * v.addNow / v.addCap) + '%' : '0%';
  $('#fapLife').textContent = fmt(v.fapLife);
  $('#dtc').textContent = v.dtc == null ? '–' : v.dtc;
  const dl = state.dtcs || [];
  $('#dtcNone').textContent = v.dtc == null ? 'Zatiaľ nenačítané – pripoj sa.' : dl.length ? '' : 'Žiadne chyby ✓';
  $('#dtcList').innerHTML = dl.map(d => `<div class="dtc"><b>${d.code}</b><span>${d.text}</span><small>stav ${d.status}</small></div>`).join('');
  // zoznamy
  for (const g of ['fap', 'eng', 'oth']) {
    const box = $('#list-' + g);
    if (!box.children.length) box.innerHTML = ECU.params.filter(p => p.g === g).map(p =>
      `<div class="row"><span>${p.label}</span><b id="v-${p.id}">–</b><small>${p.unit}</small></div>`).join('');
    for (const p of ECU.params.filter(p => p.g === g)) $('#v-' + p.id).textContent = fmt(v[p.id], p);
  }
  // regenerácia – odhad: EGR zatvorený pri jazde + vysoké otáčky volnobehu nie sú spoľahlivé, preto len informácia
  if (v.regenOn != null) {
    $('#regenTxt').textContent = rOn ? 'Beží – nevypínaj motor, jazdi plynule (ideálne 2000–3000 ot/min) kým neskončí.' + (v.equipOn ? ' Motor si zapol spotrebiče na zaťaženie.' : '') : 'Nebeží.';
    $('#regenTxt').className = 'regen ' + (rOn ? 'bad' : '');
  } else { $('#regenTxt').textContent = 'čakám na dáta'; $('#regenTxt').className = 'regen'; }
  const [rt] = regenText(); $('#regenEgr').textContent = 'Kontrola cez EGR: ' + rt;
  renderChart(); renderRegens(); renderNight(); renderHealth(); renderTrips();
  $('#seen').textContent = state.lastSeen ? 'aktualizované ' + new Date(state.lastSeen).toLocaleTimeString('sk-SK') : '';
}

function flash(t) { const f = $('#flash'); f.textContent = t; f.hidden = false; setTimeout(() => f.hidden = true, 8000); }

// ---------- prieskum (hľadanie teploty a tlaku FAP) ----------
async function scanIds() {
  if (!state.running) { flash('Najprv sa pripoj'); return; }
  const found = [], refused = [], silent = [];
  state.explore = { ids: [], base: {}, prev: {}, min: {}, max: {} };
  $('#scanOut').textContent = 'Skenujem 21C0 – 21FF…';
  const wasRunning = state.running; state.running = false; await elm.queue;
  for (let id = 0xC0; id <= 0xFF; id++) {
    const c = '21' + id.toString(16).toUpperCase();
    let r = normalizeResponse(await cmd(req(c), 2500));
    if (r.ok && r.negative && r.payload.endsWith('12') && req(c) !== c) { // skús bez prípony 8001
      const r2 = normalizeResponse(await cmd(c, 2500));
      if (r2.ok && !r2.negative) { REQ_PLAIN.add(c); r = r2; }
    }
    if (r.ok && r.negative) { // 7F 21 78 = jednotka ešte počíta, skús znova
      if (r.payload.endsWith('78')) r = normalizeResponse(await cmd(req(c), 4000));
      if (r.ok && r.negative) refused.push(c + ':' + r.payload.substring(4, 6));
    }
    if (!r.ok) silent.push(c);
    if (r.ok && !r.negative) found.push(c);
    $('#scanOut').textContent = `Skenujem ${c}… nájdené: ${found.join(', ') || '–'}`;
  }
  const scanTxt = 'Odpovedajú: ' + (found.join(', ') || 'nič') + '\nOdmietnuté (kód): ' + (refused.join(' ') || '–') + '\nBez odpovede: ' + silent.length + '×';
  addLog('i', scanTxt.replace(/\n/g, ' | '));
  $('#scanOut').textContent = scanTxt;
  $('#exploreIds').value = found.join(' ');
  state.running = wasRunning; if (wasRunning) pollLoop();
}

// ---------- štandardné OBD2 (mode 01) – čo motor ponúka ----------
const OBD_NAMES = { '2C': 'EGR – požadovaná', '2D': 'EGR – odchýlka', '3C': 'Teplota katalyzátora B1S1', '3D': 'Teplota katalyzátora B2S1',
  '3E': 'Teplota katalyzátora B1S2', '3F': 'Teplota katalyzátora B2S2', '78': 'Teplota výfukových plynov B1', '79': 'Teplota výfukových plynov B2',
  '7A': 'Tlak DPF B1', '7B': 'Tlak DPF B2', '7C': 'Teplota DPF', '05': 'Chladiaca kvapalina', '0C': 'Otáčky', '0D': 'Rýchlosť', '0B': 'Tlak v sání (MAP)', '10': 'Prietok vzduchu (MAF)' };
function obdData(text, pid) {
  const j = normalizeResponse(text); if (!j.ok) return null;
  const i = j.payload.indexOf('41' + pid); return i < 0 ? null : j.payload.substring(i + 4);
}
async function obdCheck() {
  if (!state.running) { flash('Najprv sa pripoj'); return; }
  const out = $('#scanOut'); out.textContent = 'Pýtam sa motora na štandardné OBD2 hodnoty…';
  const wasRunning = state.running; state.running = false; state.explore = null; await elm.queue;
  const sup = [];
  try {
    await cmd('ATSH7DF'); await cmd('ATAR');
    for (let base = 0; base < 0xA0; base += 0x20) {
      const b = base.toString(16).toUpperCase().padStart(2, '0');
      const d = obdData(await cmd('01' + b, 3000), b); if (!d || d.length < 8) break;
      const bits = parseInt(d.substring(0, 8), 16);
      for (let k = 0; k < 32; k++) if (bits & (2 ** (31 - k))) sup.push((base + k + 1).toString(16).toUpperCase().padStart(2, '0'));
      if (!(bits & 1)) break;
    }
    const lines = ['Motor podporuje PID: ' + (sup.join(' ') || 'žiadne / bez odpovede')];
    for (const pid of ['2C', '3C', '3D', '3E', '3F', '78', '79', '7A', '7B', '7C']) {
      if (!sup.includes(pid)) { if (['3C', '78', '7A', '7C'].includes(pid)) lines.push(`✗ ${OBD_NAMES[pid]} – nepodporuje`); continue; }
      const d = obdData(await cmd('01' + pid), pid);
      let val = d;
      if (d && pid === '2C') val = Math.round(parseInt(d.substring(0, 2), 16) * 100 / 255) + ' %';
      if (d && /^3[C-F]$/.test(pid)) val = (parseInt(d.substring(0, 4), 16) / 10 - 40).toFixed(0) + ' °C';
      lines.push(`✓ ${OBD_NAMES[pid]}: ${val ?? 'bez odpovede'} (surové ${d ?? '–'})`);
    }
    out.textContent = lines.join('\n');
  } catch (e) { out.textContent = 'Chyba: ' + e.message; }
  await cmd('ATSH' + ECU.header); await cmd(state.autoRx ? 'ATAR' : 'ATCRA' + ECU.response);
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
  let r = normalizeResponse(await cmd(req(c))); noteResult(r);
  if (r.ok && r.negative && req(c) !== c) { const r2 = normalizeResponse(await cmd(c)); if (r2.ok && !r2.negative) { REQ_PLAIN.add(c); r = r2; } }
  if (!r.ok || r.negative) return;
  const bytes = r.payload.substring(4).match(/../g) || [];
  ex.base[c] ??= bytes; ex.min[c] ??= bytes.map(b => parseInt(b, 16)); ex.max[c] ??= bytes.map(b => parseInt(b, 16));
  bytes.forEach((b, i) => { const n = parseInt(b, 16); ex.min[c][i] = Math.min(ex.min[c][i] ?? n, n); ex.max[c][i] = Math.max(ex.max[c][i] ?? n, n); });
  let box = document.getElementById('ex-' + c);
  if (!box) { box = document.createElement('div'); box.id = 'ex-' + c; box.className = 'exblock'; $('#explore').appendChild(box); }
  box.innerHTML = `<h4>${c} <small>${bytes.length} B</small></h4><div class="bytes">` + bytes.map((b, i) => {
    const changed = ex.max[c][i] !== ex.min[c][i];
    const idx = 6 + i * 2; // index v reťazci LL61xx..
    const known = ECU.params.find(p => p.cmd === c && p.s < idx + 2 && p.e > idx);
    return `<div class="byte ${changed ? 'chg' : ''} ${known ? 'known' : ''}" title="index ${idx}${known ? ' – ' + known.label : ''}"><i>${i}</i><b>${b}</b><span>${parseInt(b, 16)}</span>${changed ? `<em>${ex.min[c][i]}–${ex.max[c][i]}</em>` : ''}</div>`;
  }).join('') + '</div>';
}


// ---------- klimatizácia ----------
// Strieda motor (6A8, blok 21CD: tlak chladiva, ventilátor) a klimatizačnú jednotku (76D: výparník, vyfukovaný vzduch, klapky).
const clim = { on: false, rows: [], events: [], v: {}, ok: null, plain: true, opened: false, lastAuto: 0 };
async function climHeader(h, rx, v) { await cmd('ATSH' + h); await cmd('ATFCSH' + h); await cmd(state.autoRx && h === ECU.header ? 'ATAR' : 'ATCRA' + rx); if (v) await cmd(v); }
// podľa FAP: klíma 76D sa otvára 81 + 1003 (10C0 je len pre K-line), keepalive 3E, ATV0/ATV1 sa prepína pri zlyhaní
clim.vmode = localStorage.getItem('fapClimV') || 'ATV1'; clim.miss = 0;
async function climOpen() { addLog('i', 'klíma: otváram reláciu (' + clim.vmode + ', 81, 1003)'); await cmd('81', 2000); await cmd('1003', 2000); clim.opened = true; }
async function climRead(b) {
  let r = normalizeResponse(await cmd(clim.plain ? b : b + '8001'));
  if (r.ok && r.negative && /^7F2112/.test(r.payload)) { // skús druhý tvar požiadavky
    const r2 = normalizeResponse(await cmd(clim.plain ? b + '8001' : b));
    if (r2.ok && !r2.negative) { clim.plain = !clim.plain; addLog('i', 'klíma: ' + b + (clim.plain ? ' bez prípony' : ' s príponou 8001')); r = r2; }
  }
  return r;
}
async function climTick() {
  // 1) motor
  clim.n = (clim.n || 0) + 1;
  for (const b of clim.n % 5 === 1 ? ['21CD', '21C9', '21CA'] : ['21CD', '21C9']) {
    const r = normalizeResponse(await cmd(req(b))); noteResult(r);
    if (r.ok && !r.negative) { state.raw[b] = r.resp; state.lastSeen = Date.now(); }
  }
  computeValues();
  // 2) klimatizačná jednotka
  await climHeader(CLIM.header, CLIM.response, clim.vmode);
  if (!clim.opened) await climOpen(); else await cmd('3E');
  let got = 0;
  for (const b of ['21C0', '21C1']) {
    const r = await climRead(b);
    if (r.ok && !r.negative) { got++; for (const p of CLIM.params) if (p.cmd === b) { const x = decodeParam(p, r.resp); if (x !== null) clim.v[p.id] = x; } }
  }
  if (got) { clim.ok = true; clim.miss = 0; try { localStorage.setItem('fapClimV', clim.vmode); } catch {} }
  else if (++clim.miss >= 3) { // 3 cykly ticho → druhý režim ATV a nová relácia
    clim.miss = 0; clim.tries = (clim.tries || 0) + 1;
    clim.vmode = clim.vmode === 'ATV1' ? 'ATV0' : 'ATV1'; clim.opened = false;
    addLog('i', 'klíma neodpovedá – skúšam ' + clim.vmode);
    if (clim.tries >= 4 && clim.ok !== true) clim.ok = false;
  }
  await climHeader(ECU.header, ECU.response, state.engV || 'ATV0');
  // 3) záznam
  const v = state.values, c = clim.v, now = Date.now();
  clim.rows.push([now, c.evap, c.blow, v.ac, c.vent, c.recirc, c.mix, v.fan, v.speed, v.rpm, v.coolant, 0, v.mafTemp]);
  if (clim.rows.length > 30000) clim.rows.shift();
  if (v.ac != null) clim.prAll = clim.prAll ? [Math.min(clim.prAll[0], v.ac), Math.max(clim.prAll[1], v.ac)] : [v.ac, v.ac];
  climAuto(now);
  renderClim();
}
// automatická značka (kompresor sa pravdepodobne vypol):
//  a) výparník bol studený (<6 °C) a za 20 s stúpol o ≥4 °C, alebo
//  b) tlak chladiva za 10 s klesol o ≥3 bar z hodnoty nad 8 bar
function climAuto(now) {
  if (now - clim.lastAuto < 45000) return;
  const w = clim.rows.filter(r => r[0] > now - 20000 && r[1] != null);
  if (w.length >= 5) { const min = Math.min(...w.map(r => r[1])), cur = w[w.length - 1][1];
    if (min < 6 && cur - min >= 4) { clim.lastAuto = now; return climMark('auto'); } }
  const p = clim.rows.filter(r => r[0] > now - 10000 && r[3] != null).map(r => r[3]);
  if (p.length >= 4) { const mx = Math.max(...p), cur = p[p.length - 1];
    if (mx > 8 && mx - cur >= 3) { clim.lastAuto = now; return climMark('auto'); } }
}
// nasýtený tlak R134a (absolútny, bar) podľa teploty – na kontrolu statického tlaku
function psat(t) { const T = [[-20, 1.33], [-10, 2.01], [0, 2.93], [10, 4.15], [20, 5.72], [30, 7.70], [40, 10.17], [50, 13.18]];
  if (t <= T[0][0]) return T[0][1]; for (let i = 1; i < T.length; i++) if (t <= T[i][0]) { const [a, pa] = T[i - 1], [b, pb] = T[i]; return pa + (pb - pa) * (t - a) / (b - a); } return T[T.length - 1][1]; }
// kontroly, ktoré idú aj v zime (bez bežiaceho kompresora)
function climChecks() {
  const out = [], c = clim.v, v = state.values, f = (x, d = 1) => x == null ? '–' : x.toFixed(d);
  const add = (st, l, t) => out.push({ st, l, t });
  add(clim.ok ? 'ok' : clim.ok === false ? 'bad' : 'na', 'Komunikácia s klimatizačnou jednotkou', clim.ok ? 'odpovedá' : clim.ok === false ? 'neodpovedá (v tomto aute cez OBD nedostupná) – hodnotím len z tlaku chladiva a ventilátora z motora' : 'zisťujem…');
  const rng = (x, a, b) => x == null ? null : x >= a && x <= b;
  const bad = [];
  if (rng(c.evap, -30, 60) === false) bad.push('výparník ' + f(c.evap));
  if (rng(c.blow, -30, 90) === false) bad.push('vyfuk ' + f(c.blow));
  if (rng(v.ac, 0.5, 35) === false) bad.push('tlak ' + f(v.ac));
  if (rng(c.vent, 0, 100) === false) bad.push('ventilácia ' + f(c.vent, 0));
  if (clim.ok) add(bad.length ? 'bad' : 'ok', 'Vierohodnosť hodnôt', bad.length ? 'mimo rozsahu: ' + bad.join(', ') : 'všetky v rozumnom rozsahu');
  const amb = v.mafTemp, w = clim.rows.slice(-30);
  // kompresor nechladí = výparník sa za posledných ~30 s takmer nemení a nie je hlboko pod okolím
  const evs = w.map(r => r[1]).filter(x => x != null), steady = evs.length > 10 && Math.max(...evs) - Math.min(...evs) < 1.5;
  if (c.evap != null && amb != null && steady) {
    const d = c.evap - amb;
    if (d < -8 && v.ac != null && v.ac < psat(amb) + 3) add('warn', 'Snímač výparníka (v pokoji)', `výparník ${f(c.evap)} °C je o ${f(-d)} °C chladnejší ako vzduch ${f(amb)} °C, hoci tlak je statický → snímač môže ukazovať menej`);
    else if (Math.abs(d) <= 8) add('ok', 'Snímač výparníka (v pokoji)', `výparník ${f(c.evap)} °C ≈ vzduch ${f(amb)} °C`);
    else add('na', 'Snímač výparníka (v pokoji)', `výparník ${f(c.evap)} °C, vzduch ${f(amb)} °C – kabína asi vykúrená, porovnanie orientačné`);
  }
  if (v.ac != null && amb != null && steady && c.evap != null && Math.abs(c.evap - amb) <= 8) {
    const ps = psat(amb);
    if (v.ac < ps * 0.6) add('bad', 'Statický tlak chladiva', `${f(v.ac)} bar je oveľa menej ako ~${f(ps)} bar pri ${f(amb)} °C → v okruhu takmer nie je kvapalné chladivo (únik)`);
    else add('ok', 'Statický tlak chladiva', `${f(v.ac)} bar zodpovedá teplote ~${f(ps)} bar – snímač funguje a chladivo v okruhu je (množstvo sa takto určiť nedá)`);
  }
  // ventilátor pri vysokom tlaku
  const hi = clim.rows.filter(r => r[0] > Date.now() - 20000 && r[3] != null);
  if (hi.length > 8 && hi.every(r => r[3] > 18)) {
    const fanMax = Math.max(...hi.map(r => r[7] || 0));
    add(fanMax < 10 ? 'bad' : 'ok', 'Ventilátor pri vysokom tlaku', fanMax < 10 ? `tlak nad 18 bar a ventilátor ${f(fanMax, 0)} % → ventilátor alebo jeho ovládanie (pozri Chyby: 049x/069x)` : `tlak ${f(v.ac)} bar, ventilátor ${f(v.fan, 0)} % – reaguje`);
  }
  // cykly
  const ev = clim.events.slice().reverse();
  if (ev.length) {
    const gaps = ev.slice(1).map((e, i) => (e.t - ev[i].t) / 1000);
    const mean = gaps.length ? gaps.reduce((a, b) => a + b) / gaps.length : null;
    const sd = gaps.length > 1 ? Math.sqrt(gaps.reduce((a, b) => a + (b - mean) ** 2, 0) / gaps.length) : null;
    const cold = ev.filter(e => e.evMin != null && e.evMin <= 1).length, hiP = ev.filter(e => e.prMax != null && e.prMax > 20).length;
    const vents = ev.map(e => e.vent).filter(x => x != null);
    let t = `${ev.length}× vypnutie` + (mean ? `, priemerne každých ${Math.round(mean)} s` : '') + (vents.length ? `, ventilácia pri vypnutí ${Math.round(Math.min(...vents))}–${Math.round(Math.max(...vents))} %` : '');
    if (ev.length >= 3 && sd != null && sd / mean < 0.35 && cold >= ev.length / 2) t += ' → pravidelné krátke cykly pri studenom výparníku = ochrana proti zamrznutiu';
    else if (hiP >= ev.length / 2) t += ' → vypína pri vysokom tlaku = ochrana pred pretlakom (náplň, ventilátor, kondenzátor)';
    add(ev.length >= 3 ? 'warn' : 'na', 'Cyklovanie', t);
  }
  return out;
}
function climMark(kind) {
  const now = Date.now(); if (!clim.rows.length) return;
  clim.rows[clim.rows.length - 1][11] = kind === 'auto' ? 2 : 1;
  const w = clim.rows.filter(r => r[0] > now - 30000);
  const num = i => w.map(r => r[i]).filter(x => x != null);
  const ev = num(1), pr = num(3), bl = num(2);
  const e = { t: now, kind, evMin: ev.length ? Math.min(...ev) : null, evNow: ev.length ? ev[ev.length - 1] : null,
    prMin: pr.length ? Math.min(...pr) : null, prMax: pr.length ? Math.max(...pr) : null, amb: state.values.mafTemp, blMin: bl.length ? Math.min(...bl) : null, blNow: bl.length ? bl[bl.length - 1] : null, prAll: clim.prAll,
    vent: w.length ? w[w.length - 1][4] : null, mix: w.length ? w[w.length - 1][6] : null, fan: w.length ? w[w.length - 1][7] : null, speed: w.length ? w[w.length - 1][8] : null };
  e.verdict = climVerdict(e);
  clim.events.unshift(e); addLog('i', 'klíma ' + (kind === 'auto' ? 'auto-značka' : 'značka') + ': ' + e.verdict[1]);
  renderClim();
}
function climVerdict(e) {
  // Kabínový filter a odtok výparníka sú vymenené/skontrolované – ako príčinu ich neuvádzame.
  const f = x => x == null ? '–' : x.toFixed(1);
  if (e.evMin == null && e.prMin == null) return ['na', 'bez dát – vyhodnotiť sa nedá'];
  // nízky tlak má zmysel len pri bežiacom kompresore (výparník chladí); pri stojacom je to len statický tlak závislý od teploty
  // kompresor bežal: výparník chladil, alebo (bez údajov z klímy) tlak bol jasne nad statickým
  const run = (e.evMin != null && e.evMin < 10) || (e.prMax != null && e.amb != null && e.prMax > psat(e.amb) + 2);
  if (e.prMin != null && e.prMin < 2.5 && run) return ['bad', `tlak chladiva veľmi nízky (${f(e.prMin)} bar) pri bežiacom kompresore → málo chladiva (zlá náplň po výmene kondenzátora alebo únik)`];
  if (e.prMax != null && e.prMax > 25) return ['bad', e.fan != null && e.fan < 10 ? `tlak chladiva veľmi vysoký (${f(e.prMax)} bar) a ventilátor stojí → ventilátor alebo jeho ovládanie` : `tlak chladiva veľmi vysoký (${f(e.prMax)} bar) pri bežiacom ventilátore → priveľa chladiva po plnení, alebo kondenzátor (nový – skontrolovať zapojenie/prúdenie vzduchu)`];
  if (e.evMin != null && e.evMin <= 1) {
    const gap = e.blMin != null ? e.blMin - e.evMin : null;
    if (gap != null && gap >= 8) return ['warn', `výparník hlási ${f(e.evMin)} °C, ale vyfukovaný vzduch má ${f(e.blMin)} °C (rozdiel ${f(gap)} °C) → snímač výparníka pravdepodobne ukazuje menej a vypína priskoro` + (e.mix > 20 ? ` (pozor: zmiešavacia klapka ${Math.round(e.mix)} % primiešava teplý vzduch – pre istotu daj teplotu na minimum)` : '')];
    return ['warn', `výparník aj vzduch sú naozaj studené (${f(e.evMin)} / ${f(e.blMin)} °C) → výparník sa podchladzuje: podozrivý regulačný ventil kompresora, prípadne priveľa chladiva`];
  }
  if (e.evMin != null && e.evMin >= 4) return ['warn', `výparník nebol studený (${f(e.evMin)} °C), a predsa sa vyplo → skontrolovať tlak a snímač výparníka`];
  if (e.evMin == null && !run) return ['na', `tlak ${f(e.prMin)}–${f(e.prMax)} bar je len statický – kompresor v tej chvíli nebežal, vyhodnotiť sa nedá`];
  if (e.evMin == null) return ['na', `len z tlaku: ${f(e.prMin)}–${f(e.prMax)} bar, ventilátor ${f(e.fan, 0)} % – tlak v norme, príčina mimo náplne (snímač výparníka alebo regulačný ventil – bez údajov z klímy nerozlíšim)`];
  return ['na', `nejednoznačné – výparník ${f(e.evMin)} °C, vzduch ${f(e.blMin)} °C, tlak ${f(e.prMin)}–${f(e.prMax)} bar`];
}
function renderClim() {
  const el = $('#climLive'); if (!el) return;
  const c = clim.v, v = state.values, f = (x, d = 1) => x == null ? '–' : x.toFixed(d);
  $('#btnClim').textContent = clim.on ? '■ Zastaviť sledovanie' : '▶ Spustiť sledovanie';
  $('#climStat').textContent = !clim.on && !clim.rows.length ? '' :
    (clim.ok === false ? 'Klimatizačná jednotka nedostupná – sleduje sa tlak a ventilátor z motora. ' : clim.ok ? 'Klimatizačná jednotka odpovedá ✓ ' : 'Hľadám klimatizačnú jednotku… ') + `· ${clim.rows.length} záznamov`;
  const row = (l, val) => `<div class="hrow"><i></i><div><b>${l}</b><span>${val}</span></div></div>`;
  el.innerHTML = row('Teplota výparníka', f(c.evap) + ' °C') + row('Vyfukovaný vzduch', f(c.blow) + ' °C') +
    row('Tlak chladiva', f(v.ac) + ' bar' + (clim.prAll ? ` <small>za jazdu ${f(clim.prAll[0])}–${f(clim.prAll[1])} bar</small>` : '')) + row('Ventilátor chladiča', f(v.fan, 0) + ' %') +
    row('Ventilácia / recirkulácia / zmiešavanie', `${f(c.vent, 0)} / ${f(c.recirc, 0)} / ${f(c.mix, 0)} %`) +
    row('Rýchlosť · otáčky', `${f(v.speed, 0)} km/h · ${f(v.rpm, 0)} /min`);
  $('#climChecks').innerHTML = (clim.on || clim.rows.length) ? climChecks().map(k => `<div class="hrow ${k.st}"><i></i><div><b>${k.l}</b><small>${k.t}</small></div></div>`).join('') : '';
  $('#climEvents').innerHTML = clim.events.slice(0, 20).map(e => `<div class="hrow ${e.verdict[0]}"><i></i><div><b>${new Date(e.t).toLocaleTimeString('sk-SK')} · ${e.kind === 'auto' ? 'automaticky' : 'ručne'}</b><small>${e.verdict[1]}</small><small>výparník min ${f(e.evMin)} → ${f(e.evNow)} °C · vzduch ${f(e.blMin)} → ${f(e.blNow)} °C · tlak 30 s ${f(e.prMin)}–${f(e.prMax)} bar${e.prAll ? ` (za jazdu ${f(e.prAll[0])}–${f(e.prAll[1])})` : ''} · ventilácia ${f(e.vent, 0)} % · ${f(e.speed, 0)} km/h</small></div></div>`).join('');
}
function climCsv() {
  if (!clim.rows.length) return flash('Zatiaľ nič nezaznamenané.');
  const n = x => x == null ? '' : String(Math.round(x * 10) / 10).replace('.', ',');
  const csv = 'cas;vyparnik_C;vyfuk_C;tlak_bar;ventilacia_pct;recirk_pct;zmiesanie_pct;ventilator_pct;rychlost;otacky;chladiva_C;znacka;nasavany_vzduch_C\n' +
    clim.rows.map(r => [new Date(r[0]).toISOString(), ...r.slice(1, 11).map(n), r[11] === 1 ? 'RUCNE' : r[11] === 2 ? 'AUTO' : '', n(r[12])].join(';')).join('\n') +
    '\n\n# UDALOSTI\n' + clim.events.map(e => '# ' + new Date(e.t).toISOString() + ' ' + e.kind + ' ' + e.verdict[1] + ` | vyparnik ${e.evMin}->${e.evNow} vzduch ${e.blMin}->${e.blNow} tlak30s ${e.prMin}-${e.prMax} tlakJazda ${e.prAll ? e.prAll.join('-') : ''}`).join('\n') +
    '\n\n# KONTROLY\n' + climChecks().map(k => '# ' + k.st + ' ' + k.l + ': ' + k.t).join('\n') +
    '\n\n# DENNIK\n' + logLines.map(l => '# ' + l).join('\n');
  shareFile('fap-klima-' + stamp() + '.csv', csv, 'text/csv');
}
function climToggle() {
  if (!clim.on && !state.running) return flash('Najprv sa pripoj k autu.');
  clim.on = !clim.on;
  if (clim.on) { clim.opened = false; clim.miss = 0; clim.tries = 0; if (clim.ok === false) clim.ok = null; addLog('i', 'klíma: sledovanie zapnuté'); }
  renderClim();
}


// Jednorazové hľadanie klimatizačnej jednotky: skúsi kandidátne adresy (len čítanie identifikácie) a vypíše, kto sa ozve.
// ATH1 počas skenu ukáže CAN ID odpovede, aby bolo vidno aj odpoveď z nečakanej adresy.
const CLIM_CANDS = [['76D', '66D'], ['6A8', '688'], ['765', '665'], ['6AD', '68D'], ['6B5', '695'], ['6C1', '601'], ['75F', '65F'], ['760', '660'], ['6A9', '689']];
async function climScan() {
  if (!state.running) return flash('Najprv sa pripoj k autu (motor beží alebo kľúč ON).');
  if (clim.on) return flash('Najprv zastav sledovanie klímy.');
  const out = $('#climScanOut'); out.textContent = 'Hľadám… (asi 1 minúta)';
  state.running = false; await elm.queue;
  const lines = [], good = r => r && !/NO ?DATA|STOPPED|\?|ERROR|^\s*$/i.test(r);
  const q = async c => (await cmd(c, 900)).replace(/[\r\n>]+/g, ' ').trim();
  try {
    await cmd('ATH1');
    for (const [h, rx] of CLIM_CANDS) for (const v of ['ATV1', 'ATV0']) {
      await climHeader(h, rx, v);
      let r = await q('2180'), how = '2180';
      if (!good(r)) { await q('81'); await q('1003'); r = await q('2180'); how = '81+1003+2180'; }
      let r2 = good(r) ? await q('21FE') : '';
      lines.push(`${h}→${rx} ${v}: ${good(r) ? '✓ ' + how + ' ' + r.slice(0, 50) + (good(r2) ? ' | 21FE ✓' : '') : '–'}`);
      if (good(r)) addLog('i', `sken ${h}/${rx} ${v} ${how} → ${r} | 21FE → ${r2}`);
      if (h === '76D' && good(r)) { const c0 = await q('21C0'); lines.push(`   76D 21C0: ${good(c0) ? '✓ ' + c0.slice(0, 50) : '–'}`); addLog('i', 'sken 76D 21C0 → ' + c0); if (good(c0) && !/7F/.test(c0)) { clim.vmode = v; try { localStorage.setItem('fapClimV', v); } catch {} } }
      out.textContent = lines.join('\n');
    }
  } finally {
    await cmd('ATH0'); await climHeader(ECU.header, ECU.response, state.engV || 'ATV0');
    if (state.session && state.startComm) await state.startComm();
    state.running = true; pollLoop();
  }
  const hit = lines.filter(l => l.includes('✓'));
  out.textContent = (hit.length ? `Odpovedalo ${hit.length}× – pošli mi Denník.\n` : 'Nikto neodpovedal – pošli mi Denník.\n') + lines.join('\n');
}

// ---------- záznam a export ----------
function toggleRec() {
  state.recording = !state.recording;
  if (state.recording) { state.rec = []; state.recStart = Date.now(); }
  $('#btnRec').textContent = state.recording ? '■ Zastaviť záznam (' + 0 + ')' : '● Nahrávať záznam';
  $('#btnRec').classList.toggle('rec', state.recording);
  if (!state.recording && state.rec.length) { exportRec(state.rec); try { localStorage.removeItem('fapRecBak'); } catch {} showRecBak(); }
}
setInterval(() => { if (state.recording) $('#btnRec').textContent = '■ Zastaviť záznam (' + state.rec.length + ')'; }, 1000);
// záloha rozbehnutého záznamu – ak sa stránka zavrie/obnoví, dá sa uložiť neskôr
setInterval(() => {
  if (!state.recording || !state.rec.length || elm.demo) return;
  try { localStorage.setItem('fapRecBak', JSON.stringify(state.rec)); } catch {}
}, 20000);
function showRecBak() {
  let n = 0; try { n = (JSON.parse(localStorage.getItem('fapRecBak') || '[]')).length; } catch {}
  const b = $('#btnRecBak'); if (!b) return;
  b.hidden = !n || state.recording; b.textContent = '💾 Uložiť prerušený záznam (' + n + ')';
}
function recBak() {
  let rec = []; try { rec = JSON.parse(localStorage.getItem('fapRecBak') || '[]'); } catch {}
  if (rec.length) exportRec(rec);
  try { localStorage.removeItem('fapRecBak'); } catch {} showRecBak();
}

function stamp() { return new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-'); }
async function shareFile(name, text, type) {
  const file = new File([text], name, { type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click();
}
function exportRec(rec) {
  const csv = 'cas;prikaz;odpoved\n' + rec.map(r => `${new Date(r[0]).toISOString()};${r[1]};${r[2]}`).join('\n')
    + '\n\n# DENNIK\n' + logLines.map(l => '# ' + l).join('\n');
  shareFile('fap-zaznam-' + stamp() + '.csv', csv, 'text/csv');
}
function exportLog() {
  const head = ['FAP Monitor – denník', 'čas: ' + new Date().toISOString(), 'ECU ID: ' + ($('#ecuId').textContent || '–'),
    'varianta: ' + ($('#ecuCal').textContent || '–'), 'verzia: ' + (document.querySelector('script[src*="app.js"]').src.split('v=')[1] || '?'), ''];
  shareFile('fap-dennik-' + stamp() + '.txt', head.concat(logLines).join('\n'), 'text/plain');
}

function showNoBt() {
  $('#noBt').hidden = false;
}

// ---------- história: graf a regenerácie ----------
const HIST_MS = 60 * 60 * 1000;
let hist = []; try { hist = JSON.parse(localStorage.getItem('fapHist') || '[]').filter(h => Date.now() - h[0] < HIST_MS); } catch {}
let regens = []; try { regens = JSON.parse(localStorage.getItem('fapRegens') || '[]'); } catch {}
let curRegen = null, lastHist = 0, lastSave = 0;
function trackRegen() {
  const v = state.values, now = Date.now();
  const save = !elm.demo; // ukážka sa neukladá
  trackSample(v, now, save);
  if (v.regenOn == null) return;
  if (v.regenOn === 1 && !curRegen) {
    curRegen = { start: now, end: now, km0: v.fapKm, km1: v.fapKm, soot0: v.sootG, soot1: v.sootG, tMax: v.fapTemp || 0, dpMax: v.dp || 0, partial: !hist.length || (hist[hist.length - 1] && hist[hist.length - 1][3] === 1) };
    addLog('i', 'Regenerácia začala');
  }
  if (curRegen) {
    curRegen.end = now; curRegen.km1 = v.fapKm; curRegen.soot1 = v.sootG;
    curRegen.tMax = Math.max(curRegen.tMax, v.fapTemp || 0); curRegen.dpMax = Math.max(curRegen.dpMax, v.dp || 0);
    curRegen.prevKm = v.lastRegen; curRegen.avgKm = v.avgRegen;
    if (save) localStorage.setItem('fapCurRegen', JSON.stringify(curRegen));
    if (v.regenOn === 0) { regens.unshift(curRegen); regens = regens.slice(0, 200); if (save) { localStorage.setItem('fapRegens', JSON.stringify(regens)); localStorage.removeItem('fapCurRegen'); } addLog('i', 'Regenerácia skončila'); curRegen = null; }
  }
}
// Dlhodobá história: 1 záznam za minútu jazdy [čas, km s FAP, teplota priemer, teplota max, ΔP priemer, sadze, regen]
let longH = []; try { longH = JSON.parse(localStorage.getItem('fapLong') || '[]'); } catch {}
let bucket = null;
function trackLong(v, now, save) {
  if (v.fapTemp == null) return;
  if (!bucket) bucket = { t: now, n: 0, ts: 0, tm: 0, ds: 0, dn: 0, rg: 0 };
  bucket.n++; bucket.ts += v.fapTemp; bucket.tm = Math.max(bucket.tm, v.fapTemp);
  if (v.dp != null) { bucket.ds += v.dp; bucket.dn++; }
  if (v.regenOn === 1) bucket.rg = 1;
  if (now - bucket.t < (elm.demo ? 5000 : 60000)) return;
  longH.push([now, v.fapKm == null ? null : Math.round(v.fapKm * 10) / 10, Math.round(bucket.ts / bucket.n), Math.round(bucket.tm),
    bucket.dn ? Math.round(bucket.ds / bucket.dn) : null, v.sootG == null ? null : Math.round(v.sootG * 100) / 100, bucket.rg]);
  bucket = null;
  if (longH.length > 60000) longH.splice(0, longH.length - 60000); // ~1000 hodín jazdy
  if (save) try { localStorage.setItem('fapLong', JSON.stringify(longH)); } catch {}
}
// Regenerácie, ktoré prebehli bez appky: riadiaca jednotka hlási, pred koľkými km bola posledná.
function trackOffline(v, now, save) {
  if (v.fapKm == null || v.lastRegen == null || !save) return;
  const at = Math.round(v.fapKm - v.lastRegen);
  const prev = +localStorage.getItem('fapRegenAt');
  if (!prev || at < prev - 50) { localStorage.setItem('fapRegenAt', at); return; } // prvé pripojenie alebo vyčistený filter
  if (at - prev <= 5) return;
  const recent = curRegen || (regens[0] && regens[0].end && now - regens[0].end < 15 * 60000);
  if (!recent) {
    regens.unshift({ offline: true, atKm: at, found: now, avgKm: v.avgRegen });
    regens = regens.slice(0, 200); localStorage.setItem('fapRegens', JSON.stringify(regens));
    addLog('i', `Zistená regenerácia mimo appky pri ${at} km s FAP`);
  }
  localStorage.setItem('fapRegenAt', at);
}
function trackSample(v, now, save) {
  trackLong(v, now, save); trackOffline(v, now, save);
  if (now - lastHist < (elm.demo ? 1000 : 5000) || v.fapTemp == null) return;
  lastHist = now;
  hist.push([now, Math.round(v.fapTemp), v.dp == null ? null : Math.round(v.dp), v.regenOn === 1 ? 1 : 0]);
  while (hist.length && now - hist[0][0] > HIST_MS) hist.shift();
  if (save && now - lastSave > 60000) { lastSave = now; try { localStorage.setItem('fapHist', JSON.stringify(hist)); } catch {} }
}
try { const c = JSON.parse(localStorage.getItem('fapCurRegen') || 'null'); if (c && Date.now() - c.end < 10 * 60000) curRegen = c; } catch {}

let chartMode = 'live';
document.querySelectorAll('#chartMode button').forEach(b => b.onclick = () => {
  chartMode = b.dataset.m; document.querySelectorAll('#chartMode button').forEach(x => x.classList.toggle('on', x === b)); renderChart();
});
function renderChart() {
  if (chartMode === 'live') {
    $('#chartLegend').innerHTML = '<span class="lt">teplota FAP (°C)</span><span class="ld">tlakový rozdiel (mbar)</span><span class="lr">regenerácia</span>';
    $('#chartNote').textContent = 'Posledných max. 60 min, záznam každých 5 s.';
    return renderLive();
  }
  renderLong();
}
// Dlhodobý graf: os X = km s FAP (státie sa nepočíta), teplota max a sadze
function renderLong() {
  $('#chartLegend').innerHTML = '<span class="lt">teplota FAP max (°C)</span><span class="ls">sadze (g/l)</span><span class="lr">regenerácia</span>';
  const pts = longH.filter(h => h[1] != null);
  if (pts.length < 2) { $('#chart').innerHTML = '<p class="muted small">Dlhodobý graf sa naplní po prvých minútach jazdy s pripojenou appkou.</p>'; $('#chartNote').textContent = ''; return; }
  // súvislá os km (po vyčistení filtra km začnú od nuly – pokračujeme ďalej)
  let off = 0; const xs = [pts[0][1]];
  for (let i = 1; i < pts.length; i++) { if (pts[i][1] < pts[i - 1][1] - 1) off += pts[i - 1][1] - pts[i][1]; xs.push(pts[i][1] + off); }
  const xMax = xs[xs.length - 1], range = chartMode === 'all' ? Math.max(1, xMax - xs[0]) : +chartMode, x0 = xMax - range;
  const W = 340, H = 170, L = 30, R = 30, T = 8, B = 18;
  const x = k => L + (k - x0) / range * (W - L - R);
  const yT = c => T + (1 - Math.min(c, 700) / 700) * (H - T - B), yS = g => T + (1 - Math.min(g, 6) / 6) * (H - T - B);
  let g = '';
  for (const c of [0, 200, 400, 600]) g += `<line x1="${L}" x2="${W - R}" y1="${yT(c)}" y2="${yT(c)}" stroke="#262a31"/><text x="${L - 4}" y="${yT(c) + 3}" text-anchor="end" fill="#f5a524" font-size="9">${c}</text>`;
  for (const v of [0, 2, 4, 6]) g += `<text x="${W - R + 4}" y="${yS(v) + 3}" fill="#3ccf8e" font-size="9">${v}</text>`;
  for (let i = 0; i <= 4; i++) { const k = x0 + range * i / 4; g += `<text x="${x(k)}" y="${H - 4}" text-anchor="middle" fill="#8a919c" font-size="9">${Math.round(k - (off && k > pts[pts.length - 1][1] ? off : 0)).toLocaleString('sk-SK')}${i === 4 ? ' km' : ''}</text>`; }
  for (let i = 0; i < pts.length; i++) if (pts[i][6] && xs[i] >= x0) { const a = x(xs[i]), b = x(i + 1 < xs.length ? xs[i + 1] : xs[i] + range / 300); g += `<rect x="${a}" y="${T}" width="${Math.max(1.5, b - a)}" height="${H - T - B}" fill="rgba(239,79,79,.25)"/>`; }
  const line = (f, col) => { let d = '', pen = false; for (let i = 0; i < pts.length; i++) { const val = f(pts[i]); if (val == null || xs[i] < x0) { pen = false; continue; } d += (pen ? 'L' : 'M') + x(xs[i]).toFixed(1) + ',' + val.toFixed(1); pen = true; } return d ? `<path d="${d}" fill="none" stroke="${col}" stroke-width="1.5" stroke-linejoin="round"/>` : ''; };
  g += line(h => yT(h[3]), '#f5a524') + line(h => h[5] == null ? null : yS(h[5]), '#3ccf8e');
  $('#chart').innerHTML = `<svg viewBox="0 0 ${W} ${H}">${g}</svg>`;
  const days = Math.max(1, Math.round((pts[pts.length - 1][0] - pts[0][0]) / 86400000));
  $('#chartNote').textContent = `Os = km s FAP (státie sa nepočíta). Uložené: ${pts.length} min jazdy za ${days} ${days === 1 ? 'deň' : 'dní'}.`;
}
function renderLive() {
  const now = Date.now(), span = hist.length ? now - hist[0][0] : 0;
  const WIN = Math.min(HIST_MS, Math.max(10, Math.ceil(span / 300000) * 5) * 60000); // 10–60 min podľa dĺžky dát
  const W = 340, H = 170, L = 30, R = 30, T = 8, B = 18, t0 = now - WIN;
  const x = t => L + (t - t0) / WIN * (W - L - R);
  const yT = c => T + (1 - Math.min(c, 700) / 700) * (H - T - B), yD = d => T + (1 - Math.min(d, 150) / 150) * (H - T - B);
  let g = '';
  for (const c of [0, 200, 400, 600]) g += `<line x1="${L}" x2="${W - R}" y1="${yT(c)}" y2="${yT(c)}" stroke="#262a31"/><text x="${L - 4}" y="${yT(c) + 3}" text-anchor="end" fill="#f5a524" font-size="9">${c}</text>`;
  for (const d of [0, 50, 100, 150]) g += `<text x="${W - R + 4}" y="${yD(d) + 3}" fill="#4da3ff" font-size="9">${d}</text>`;
  const wm = WIN / 60000; for (const m of [wm, wm * 3 / 4, wm / 2, wm / 4, 0].map(Math.round)) g += `<text x="${x(now - m * 60000)}" y="${H - 4}" text-anchor="middle" fill="#8a919c" font-size="9">${m ? '-' + m + ' min' : 'teraz'}</text>`;
  // regenerácia – podfarbenie
  for (let i = 0; i < hist.length; i++) if (hist[i][3] && hist[i][0] >= t0) { const a = x(hist[i][0]), b = x(i + 1 < hist.length ? hist[i + 1][0] : hist[i][0] + 5000); g += `<rect x="${a}" y="${T}" width="${Math.max(1, b - a)}" height="${H - T - B}" fill="rgba(239,79,79,.22)"/>`; }
  const line = (f, col) => { let d = '', pen = false; for (let i = 0; i < hist.length; i++) { const val = f(hist[i]); const gap = i && hist[i][0] - hist[i - 1][0] > 30000; if (val == null || hist[i][0] < t0) { pen = false; continue; } d += (pen && !gap ? 'L' : 'M') + x(hist[i][0]).toFixed(1) + ',' + val.toFixed(1); pen = true; } return d ? `<path d="${d}" fill="none" stroke="${col}" stroke-width="1.8" stroke-linejoin="round"/>` : ''; };
  g += line(h => h[2] == null ? null : yD(h[2]), '#4da3ff') + line(h => yT(h[1]), '#f5a524');
  $('#chart').innerHTML = hist.length ? `<svg viewBox="0 0 ${W} ${H}">${g}</svg>` : '<p class="muted small">Graf sa začne kresliť po pripojení.</p>';
}
function renderRegens() {
  const fmtD = ms => { const m = Math.round(ms / 60000); return m < 1 ? '< 1 min' : m + ' min'; };
  const row = (r, live) => {
    if (r.offline) return `<div class="rg"><b>Regenerácia bez appky · pri ${Math.round(r.atKm).toLocaleString('sk-SK')} km s FAP</b><small>zistené ${new Date(r.found).toLocaleDateString('sk-SK')} z údajov riadiacej jednotky – teplotu a dĺžku nepoznáme</small></div>`;
    const d = new Date(r.start);
    const km = r.km1 != null && r.km0 != null ? Math.round(r.km1 - r.km0) : null;
    const soot = r.soot0 != null && r.soot1 != null ? `sadze ${r.soot0.toFixed(2)} → ${r.soot1.toFixed(2)} g/l · ` : '';
    return `<div class="rg"><b>${live ? '🔥 práve beží · ' : ''}${d.toLocaleDateString('sk-SK')} ${d.toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit' })} · ${fmtD(r.end - r.start)}${r.partial ? ' (zachytená len časť)' : ''}</b>`
      + `<small>max ${Math.round(r.tMax)} °C · max ΔP ${Math.round(r.dpMax)} mbar · ${soot}${km != null ? 'počas nej ' + km + ' km · ' : ''}${r.prevKm != null ? 'predchádzajúca pred ' + Math.round(r.prevKm) + ' km' : ''}</small></div>`;
  };
  const v = state.values;
  const head = v.lastRegen != null ? `<div class="rg"><b>Podľa riadiacej jednotky</b><small>posledná pred ${fmt(v.lastRegen)} km · priemer 10 posledných ${fmt(v.avgRegen)} km</small></div>` : '';
  $('#regenHist').innerHTML = head + (curRegen ? row(curRegen, true) : '') + regens.map(r => row(r)).join('') || '<p class="muted small">Zatiaľ žiadna zachytená regenerácia.</p>';
}

// ---------- zdravie motora: skutočná vs. požadovaná hodnota ----------
// Hranice sú orientačné (bežné pre 2.0 HDi DW10C). Odchýlky sa vyhladzujú, aby jeden výkyv nespustil poplach,
// a hodnotia sa len za podmienok, keď majú zmysel (teplý motor, ustálené otáčky…).
const ema = {};
const smooth = (k, x, a = 0.25) => (ema[k] = ema[k] == null ? x : ema[k] + a * (x - ema[k]));
const lvl = (x, warn, bad) => x >= bad ? 'bad' : x >= warn ? 'warn' : 'ok';
const HEALTH = [
  { id: 'cool', short: 'Teplota motora', label: 'Chladiaca kvapalina', why: 'Prehriatie ničí tesnenie hlavy. Ak motor pri jazde nedosiahne ~80 °C, býva zaseknutý termostat.',
    f: v => v.coolant == null ? null : { val: Math.round(v.coolant) + ' °C', st: v.coolant >= 108 ? 'bad' : v.coolant >= 102 ? 'warn' : (v.speed > 50 && v.coolant < 70 && state.runMin > 15) ? 'warn' : 'ok',
      note: v.speed > 50 && v.coolant < 70 && state.runMin > 15 ? 'po 15 min jazdy stále studený – termostat?' : '' } },
  { id: 'oilT', short: 'Teplota oleja', label: 'Teplota oleja', why: 'Nad ~125 °C olej stráca mazacie vlastnosti (turbo, ložiská).',
    f: v => v.oilTemp == null ? null : { val: Math.round(v.oilTemp) + ' °C', st: lvl(v.oilTemp, 120, 130), note: v.coolant != null && Math.abs(v.oilTemp - v.coolant) < 1 ? 'ECU hlási rovnako ako chladiacu kvapalinu – nie je to samostatný snímač' : '' } },
  { id: 'boost', short: 'Plniaci tlak', label: 'Plniaci tlak (turbo)', why: 'Nižší ako požadovaný = netesná hadica/medzichladič, turbo, geometria. Vyšší = zaseknutá geometria – motor prejde do núdzového režimu.',
    f: v => { if (v.boost == null || v.boostReq == null) return null;
      const ok = v.rpm > 1500 && v.boostReq > 1300 && v.pedal > 30;
      const d = smooth('boost', v.boost - v.boostReq);
      return { val: `${Math.round(v.boost)} / ${Math.round(v.boostReq)} mbar`, st: ok ? lvl(Math.abs(d), 250, 450) : 'na', note: ok ? `odchýlka ${d > 0 ? '+' : ''}${Math.round(d)} mbar` : 'hodnotí sa pri plyne nad 1500 ot/min' }; } },
  { id: 'rail', short: 'Tlak paliva', label: 'Tlak paliva (rail)', why: 'Nižší ako požadovaný = upchatý palivový filter, slabé VT čerpadlo, vracanie zo vstrekovačov. Častá príčina „servis motora“.',
    f: v => { if (v.rail == null || v.railReq == null || !(v.rpm > 600)) return null;
      const d = smooth('rail', (v.rail - v.railReq) / Math.max(v.railReq, 200) * 100);
      return { val: `${Math.round(v.rail)} / ${Math.round(v.railReq)} bar`, st: lvl(Math.abs(d), 12, 25), note: `odchýlka ${d > 0 ? '+' : ''}${Math.round(d)} %` }; } },
  { id: 'air', short: 'Prietok vzduchu', label: 'Prietok vzduchu (prietokomer)', why: 'Výrazne menej ako požadované = špinavý prietokomer, EGR otvorený, únik. Viac = netesná hadica pred prietokomerom.',
    f: v => { if (v.air == null || v.airReq == null || !(v.rpm > 1000) || !(v.airReq > 100)) return null;
      // 1500 mg = ECU nemá požiadavku (studený motor, EGR vypnutý) – nehodnotiť
      if (v.airReq >= 1490) return { val: `${Math.round(v.air)} mg`, st: 'na', note: 'studený motor – ECU ešte nereguluje (EGR vypnutý)' };
      const d = smooth('air', (v.air - v.airReq) / v.airReq * 100);
      return { val: `${Math.round(v.air)} / ${Math.round(v.airReq)} mg`, st: lvl(Math.abs(d), 20, 35), note: `odchýlka ${d > 0 ? '+' : ''}${Math.round(d)} %` }; } },
  { id: 'egr', short: 'EGR ventil', label: 'EGR ventil', why: 'Na DW10 sa EGR často zanáša sadzami a zasekáva – motor stráca výkon a dymí.',
    f: v => { if (v.egrPos == null || v.egrReq == null || !(v.rpm > 600)) return null;
      const d = smooth('egr', Math.abs(v.egrPos - v.egrReq));
      return { val: `${Math.round(v.egrPos)} / ${Math.round(v.egrReq)} %`, st: lvl(d, 10, 20), note: `rozdiel ${Math.round(d)} %` }; } },
  { id: 'batt', short: 'Batéria', label: 'Napätie batérie / nabíjanie', why: 'Slabá batéria = problémy pri štarte a elektronike. Pri behu motora má alternátor nabíjať 13,3–14,8 V.',
    f: v => { if (v.batt == null) return null; const run = v.rpm > 500;
      const st = run ? (v.batt < 12.8 || v.batt > 15 ? 'bad' : v.batt < 13.2 || v.batt > 14.8 ? 'warn' : 'ok') : (v.batt < 11.9 ? 'bad' : v.batt < 12.3 ? 'warn' : 'ok');
      return { val: v.batt.toFixed(1) + ' V', st, note: run ? 'motor beží – nabíjanie' : 'motor stojí – stav batérie' }; } },
  { id: 'inj', short: 'Vstrekovače', label: 'Vstrekovače (rovnomernosť)', why: 'Na teplom voľnobehu majú mať všetky 4 podobný čas vstreku. Výrazne iný = opotrebovaný vstrekovač.',
    f: v => { const t = [v.inj1, v.inj2, v.inj3, v.inj4]; if (t.some(x => x == null)) return null;
      const idle = v.rpm > 600 && v.rpm < 1000 && !(v.speed > 0) && v.coolant > 75;
      const m = t.reduce((a, b) => a + b) / 4, d = m > 0 ? smooth('inj', Math.max(...t.map(x => Math.abs(x - m))) / m * 100) : 0;
      return { val: t.map(x => x.toFixed(2)).join(' · ') + ' ms', st: idle ? lvl(d, 12, 25) : 'na', note: idle ? `najväčšia odchýlka ${Math.round(d)} %` : 'hodnotí sa na teplom voľnobehu' }; } },
  { id: 'dpf', short: 'Filter FAP', label: 'Filter FAP', why: 'Veľa sadzí alebo vysoký tlakový rozdiel = filter sa upcháva (krátke jazdy, zlyhávajúce regenerácie).',
    f: v => { if (v.sootG == null && v.dp == null) return null;
      const st = v.sootG >= 5 || v.dp >= 200 ? 'bad' : v.sootG >= 4 || v.dp >= 120 ? 'warn' : 'ok';
      return { val: `${v.sootG == null ? '–' : v.sootG.toFixed(2)} g/l · ${v.dp == null ? '–' : Math.round(v.dp)} mbar`, st, note: 'sadze · tlakový rozdiel' }; } },
  { id: 'add', short: 'Aditívum', label: 'Aditívum Eolys', why: 'Keď aditívum dôjde, regenerácie prestanú fungovať a filter sa upchá. Doplniť treba skôr, než sa minie.',
    f: v => { if (v.addNow == null || !v.addCap) return null; const p = v.addNow / v.addCap * 100;
      return { val: `${Math.round(v.addNow)} mL (${Math.round(p)} %)`, st: p < 5 ? 'bad' : p < 15 ? 'warn' : 'ok' }; } },
  { id: 'fuelT', short: 'Teplota paliva', label: 'Teplota paliva', why: 'Vysoká teplota paliva znižuje výkon a namáha VT čerpadlo.',
    f: v => v.fuelTemp == null ? null : { val: Math.round(v.fuelTemp) + ' °C', st: lvl(v.fuelTemp, 70, 85) } },
];
function evalHealth() {
  const v = state.values;
  if (v.rpm > 500) { if (!state.runStart) state.runStart = Date.now(); } else state.runStart = null;
  state.runMin = state.runStart ? (Date.now() - state.runStart) / 60000 : 0;
  for (const h of HEALTH) { const r = h.f(v); h.r = r; h.st = r ? r.st : 'na'; }
  trackTrip(v);
}

// ---------- história jázd: súhrn zdravia za každú jazdu ----------
// Jazda začne pri naštartovaní (otáčky > 500), skončí po 60 s s vypnutým motorom alebo ak sa appka dlho neozve.
let trips = []; try { trips = JSON.parse(localStorage.getItem('fapTrips') || '[]'); } catch {}
let trip = null, tripOff = 0;
try { trip = JSON.parse(localStorage.getItem('fapTripCur') || 'null'); } catch {}
if (trip && Date.now() - trip.upd > 10 * 60000) endTrip(); // stará rozbehnutá jazda (appka bola zavretá)
function tripSave() { if (!elm.demo) try { localStorage.setItem('fapTripCur', JSON.stringify(trip)); } catch {} }
function endTrip() {
  if (!trip) return;
  if (trip.last - trip.start >= 60000) {
    trips.unshift(trip); trips = trips.slice(0, 300);
    if (!trip.demo) try { localStorage.setItem('fapTrips', JSON.stringify(trips)); } catch {}
    addLog('i', 'Jazda uložená do histórie');
  }
  trip = null; localStorage.removeItem('fapTripCur');
}
function trackTrip(v) {
  const now = Date.now(), run = v.rpm > 500;
  if (!trip) { if (!run) return; trip = { start: now, last: now, upd: now, km0: v.fapKm, km1: v.fapKm, it: {}, mx: {}, regen: 0, demo: elm.demo }; }
  const dt = Math.min(10000, now - trip.upd); trip.upd = now;
  if (run) { trip.last = now; tripOff = 0; } else { tripOff += dt; if (tripOff > 60000) return endTrip(); }
  if (v.fapKm != null) { if (trip.km0 == null) trip.km0 = v.fapKm; trip.km1 = v.fapKm; }
  if (v.regenOn === 1) trip.regen = 1;
  const mx = (k, x, min) => { if (x == null) return; trip.mx[k] = trip.mx[k] == null ? x : min ? Math.min(trip.mx[k], x) : Math.max(trip.mx[k], x); };
  mx('cool', v.coolant); mx('oil', v.oilTemp); mx('fap', v.fapTemp); mx('speed', v.speed); if (run) mx('batt', v.batt, true);
  for (const h of HEALTH) {
    if (h.st !== 'warn' && h.st !== 'bad') continue;
    const it = trip.it[h.id] || (trip.it[h.id] = { w: 0, b: 0 });
    if (h.st === 'bad') it.b += dt; else it.w += dt;
    if (h.st === 'bad' || !it.val || it.worst !== 'bad') { it.worst = h.st === 'bad' ? 'bad' : it.worst || 'warn'; it.val = h.r.val; it.note = h.r.note || ''; }
  }
  if (now - (trip.saved || 0) > 30000) { trip.saved = now; tripSave(); }
}
function tripIssues(t) { // len trvalejšie odchýlky: problém ≥ 10 s alebo sledovanie ≥ 30 s
  return HEALTH.map(h => ({ h, it: t.it[h.id] })).filter(x => x.it && (x.it.b >= 10000 || x.it.w >= 30000));
}
function renderTrips() {
  const box = $('#tripList'); if (!box) return;
  const all = (trip ? [Object.assign({ live: 1 }, trip)] : []).concat(trips);
  if (!all.length) { box.innerHTML = '<p class="muted small">Zatiaľ žiadna jazda. Zapíše sa sama po naštartovaní.</p>'; return; }
  const dur = ms => { const m = Math.round(ms / 60000); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min'; };
  box.innerHTML = all.slice(0, 40).map(t => {
    const d = new Date(t.start), iss = tripIssues(t);
    const km = t.km1 != null && t.km0 != null ? Math.max(0, Math.round(t.km1 - t.km0)) + ' km · ' : '';
    const st = iss.some(x => x.it.b >= 10000) ? 'bad' : iss.length ? 'warn' : 'ok';
    const head = `${t.live ? '▶ práve teraz · ' : ''}${d.toLocaleDateString('sk-SK')} ${d.toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit' })} · ${km}${dur(t.last - t.start)}${t.regen ? ' · 🔥 regenerácia' : ''}`;
    const body = iss.length ? iss.map(x => `<div class="ti ${x.it.b >= 10000 ? 'bad' : 'warn'}">⚠ <b>${x.h.short}</b> ${dur(x.it.b + x.it.w) === '0 min' ? '< 1 min' : dur(x.it.b + x.it.w)} · najhoršie ${x.it.val}${x.it.note ? ' (' + x.it.note + ')' : ''}</div>`).join('') : '<div class="ti ok">✓ bez problémov</div>';
    const m = t.mx, f = (x, u) => x == null ? '–' : Math.round(x) + u;
    const stats = `kvapalina max ${f(m.cool, ' °C')} · olej max ${f(m.oil, ' °C')} · FAP max ${f(m.fap, ' °C')} · nabíjanie min ${m.batt == null ? '–' : m.batt.toFixed(1) + ' V'}`;
    return `<div class="trip ${st}"><b>${head}</b>${body}<small>${stats}</small></div>`;
  }).join('');
}
function renderHealth() {
  const box = $('#healthList'); if (!box) return;
  const bad = HEALTH.filter(h => h.st === 'bad').length, warn = HEALTH.filter(h => h.st === 'warn').length;
  const any = HEALTH.some(h => h.r);
  $('#healthSum').textContent = !any ? 'čakám na dáta' : bad ? `${bad} problém${bad > 1 ? 'y' : ''} – pozri červené` : warn ? `${warn} na sledovanie` : 'Všetko v norme ✓';
  $('#healthSum').className = 'hsum ' + (bad ? 'bad' : warn ? 'warn' : any ? 'ok' : '');
  box.innerHTML = HEALTH.map(h => `<div class="hrow ${h.st}"><i></i><div><b>${h.label}</b><span>${h.r ? h.r.val : '–'}</span>${h.r && h.r.note ? `<small>${h.r.note}</small>` : ''}<p>${h.why}</p></div></div>`).join('');
}

// ---------- nočný režim: čierna obrazovka, tlmené čísla, appka beží ďalej ----------
function renderNight() {
  if ($('#night').hidden) return;
  const v = state.values, on = v.regenOn === 1;
  $('#nTemp').textContent = v.fapTemp == null ? '–' : Math.round(v.fapTemp);
  $('#nSoot').textContent = v.sootG == null ? '–' : v.sootG.toFixed(2);
  $('#nConn').textContent = state.running ? 'pripojené' : 'NEPRIPOJENÉ';
  const bad = HEALTH.filter(h => h.st === 'bad').map(h => h.short);
  $('#nRegen').textContent = on ? 'REGENERÁCIA BEŽÍ – nevypínaj motor' : bad.length ? '⚠ ' + bad.join(', ') : '';
  $('#night').classList.toggle('alarm', on || bad.length > 0);
}
// Nastavenie: nočný režim zapnutý = appka ukazuje čiernu obrazovku. 2× ťuknutie ju na chvíľu odkryje,
// po 20 s bez dotyku sa čierna obrazovka vráti. Vypnutý = normálna appka.
let nightOn = localStorage.getItem('fapNight') === '1', nightTap = 0, lastTouch = Date.now();
function showNight(on) { $('#night').hidden = !on; if (on) renderNight(); }
function setNight(on) {
  nightOn = on; localStorage.setItem('fapNight', on ? '1' : '0');
  $('#btnNight').textContent = on ? '🌙 Nočný režim: ZAPNUTÝ' : '🌙 Nočný režim: vypnutý';
  $('#btnNight').classList.toggle('on', on);
  showNight(on);
}
$('#btnNight').onclick = () => setNight(!nightOn);
$('#night').onclick = () => {
  const now = Date.now();
  if (now - nightTap < 600) { showNight(false); nightTap = 0; lastTouch = now; return; }
  nightTap = now;
};
document.addEventListener('pointerdown', () => { lastTouch = Date.now(); }, true);
setInterval(() => {
  if (nightOn && $('#night').hidden && Date.now() - lastTouch > 20000) showNight(true);
  renderNight();
  if (awakeVid && awakeVid.paused && !(wakeLock && !wakeLock.released)) awakeVid.play().catch(() => {}); // iOS video občas zastaví
}, 2000);
setNight(nightOn);

// ---------- chyby: čítanie a mazanie ----------
async function dtcRead() {
  if (!state.running) { $('#dtcOut').textContent = 'Najprv sa pripoj k autu.'; return; }
  const was = state.running; state.running = false; await elm.queue;
  const d = normalizeResponse(await cmd('17FF00', 3000));
  if (d.ok && !d.negative) { state.values.dtc = parseInt(d.resp.substring(4, 6), 16); state.dtcs = decodeDtcs(d.resp); $('#dtcOut').textContent = 'Načítané ' + new Date().toLocaleTimeString('sk-SK'); $('#dtcOut').className = 'regen'; }
  else { $('#dtcOut').textContent = 'Chyby sa nepodarilo načítať (' + (d.err || d.payload) + ')'; $('#dtcOut').className = 'regen bad'; }
  render();
  state.running = was; if (was) pollLoop();
}
async function dtcClear() {
  const out = (t, c) => { $('#dtcOut').textContent = t; $('#dtcOut').className = 'regen ' + (c || ''); };
  if (!state.running) { out('Najprv sa pripoj k autu.', 'warn'); return; }
  const rpm = state.values.rpm;
  if (rpm == null) { out('Neviem overiť, že motor stojí (chýbajú otáčky). Mazanie nespustím.', 'warn'); return; }
  if (rpm > 0) { out('Motor beží – vypni ho, nechaj zapnutý kľúč a skús znova.', 'warn'); return; }
  const n = (state.dtcs || []).length;
  if (!confirm(`Vymazať ${n ? n + ' chýb' : 'chyby'} z pamäte motora?\n\nMotor vypnutý, kľúč zapnutý. Zmazané chyby sa už nedajú zobraziť.`)) return;
  state.running = false; await elm.queue;
  addLog('i', 'Mazanie chýb (14FF00)');
  out('Mažem…', 'warn');
  let r = normalizeResponse(await cmd('14FF00', 6000));
  if (r.ok && /^7F1478/.test(r.payload)) { await new Promise(res => setTimeout(res, 3000)); r = { ok: true, payload: '54', negative: false }; }
  const ok = r.ok && r.payload.startsWith('54');
  addLog('i', 'Mazanie: ' + (ok ? 'OK' : (r.err || r.payload)));
  await new Promise(res => setTimeout(res, 1500));
  await dtcReadRaw();
  const left = (state.dtcs || []).length;
  out(ok ? (left ? `Vymazané, ale ${left} chýb sa hneď vrátilo – porucha stále trvá.` : 'Vymazané ✓ Pamäť chýb je prázdna.') : 'Riadiaca jednotka mazanie odmietla (' + (r.err || r.payload) + '). Pošli mi Denník.', ok && !left ? '' : 'bad');
  render();
  state.running = true; pollLoop();
}
async function dtcReadRaw() {
  const d = normalizeResponse(await cmd('17FF00', 3000));
  if (d.ok && !d.negative) { state.values.dtc = parseInt(d.resp.substring(4, 6), 16); state.dtcs = decodeDtcs(d.resp); }
}
$('#btnDtcRead').onclick = dtcRead;
$('#btnDtcClear').onclick = dtcClear;

// ---------- testy akčných členov ----------
const act = { running: false, stop: false };
function actRender() {
  $('#actList').innerHTML = ACTUATOR_TESTS.map((t, i) => `<button data-i="${i}" ${act.running ? 'disabled' : ''}>${t.label}</button>`).join('');
  $('#actList').querySelectorAll('button').forEach(b => b.onclick = () => actRun(ACTUATOR_TESTS[+b.dataset.i]));
  $('#actStop').hidden = !act.running;
}
async function actRun(t) {
  const out = (txt, c) => { $('#actOut').textContent = txt; $('#actOut').className = 'regen ' + (c || ''); };
  if (!state.running) { out('Najprv sa pripoj k autu.', 'warn'); return; }
  const rpm = state.values.rpm;
  if (rpm == null) { out('Neviem overiť, že motor stojí (chýbajú otáčky). Test nespustím.', 'warn'); return; }
  if (rpm > 0) { out('Motor beží (' + Math.round(rpm) + ' ot/min). Vypni motor, nechaj zapnutý kľúč a skús znova.', 'warn'); return; }
  if (!confirm(`Spustiť test: ${t.label}?\n\nMotor musí byť vypnutý, kľúč zapnutý. ${t.hint || ''}`)) return;
  act.running = true; act.stop = false; actRender();
  state.running = false; await elm.queue;
  addLog('i', 'Test akčného člena: ' + t.label);
  out('Test beží… ' + (t.hint || ''), 'warn');
  const t0 = Date.now();
  let res;
  try {
    res = await runActuatorTest(t, async c => normalizeResponse(await cmd(c, 2500)), {
      shouldStop: () => act.stop || Date.now() - t0 > 30000,
      onTick: () => out(`Test beží ${Math.round((Date.now() - t0) / 1000)} s… ${t.hint || ''}`, 'warn'),
    });
  } catch (e) { res = { result: 'error', text: e.message }; }
  addLog('i', 'Výsledok testu: ' + res.result + ' – ' + res.text);
  out(res.result === 'finished' ? `Hotovo: ${res.text}` : res.result === 'stopped' ? 'Test zastavený.' : `Nepodarilo sa: ${res.text}`,
    res.result === 'finished' && res.code === 0 ? '' : res.result === 'stopped' ? '' : 'bad');
  act.running = false; actRender();
  state.running = true; pollLoop();
}
$('#actStop').onclick = () => { act.stop = true; };
actRender();

// ---------- UI ----------
// Prieskum a Denník sú v ponuke ⚙ (záložka tab-more) – ⚙ ostáva zvýraznené
function showTab(id) {
  const navId = ['tab-exp', 'tab-log', 'tab-clim'].includes(id) ? 'tab-more' : id;
  document.querySelectorAll('nav button').forEach(x => x.classList.toggle('on', x.dataset.tab === navId));
  document.querySelectorAll('main > section').forEach(s => s.hidden = s.id !== id);
  if (id === 'tab-log') addLog('i', 'zobrazenie denníka');
  window.scrollTo(0, 0);
}
document.querySelectorAll('nav button').forEach(b => b.onclick = () => showTab(b.dataset.tab));
document.querySelectorAll('[data-go]').forEach(b => b.onclick = () => showTab(b.dataset.go));
$('#btnConnect').onclick = () => start(false);
$('#btnPickAll').onclick = () => { if (state.running) return flash('Najprv sa odpoj.'); elm.pickAll = true; start(false); };
$('#btnDemo').onclick = () => start(true);
$('#btnStop').onclick = stop;
$('#btnScan').onclick = scanIds;
$('#btnExplore').onclick = startExplore;
$('#btnObd').onclick = obdCheck;
$('#btnExploreStop').onclick = stopExplore;
$('#btnRec').onclick = toggleRec;
$('#btnRecBak').onclick = recBak;
$('#btnLogExp').onclick = exportLog;
$('#btnClim').onclick = climToggle;
$('#btnClimMark').onclick = () => clim.on ? climMark('manual') : flash('Sledovanie klímy nebeží.');
$('#btnClimCsv').onclick = climCsv;
$('#btnClimScan').onclick = climScan;
showRecBak();
$('#ecuName').textContent = ECU.name;
if (!elm.supported) showNoBt();
render();
autoStart();

// ---------- displej stále zapnutý ----------
let wakeLock = null, awakeVid = null;
// Náhrada pre iPhone/Bluefy (Wake Lock zakázaný): stlmené neviditeľné video v slučke – iOS potom nezhasína displej.
// Video sa smie spustiť len po ťuknutí, preto sa volá aj z kliknutia.
function videoAwake() {
  if (!awakeVid) {
    awakeVid = document.createElement('video');
    Object.assign(awakeVid, { src: 'awake.mp4', loop: true, muted: true, playsInline: true });
    awakeVid.setAttribute('playsinline', ''); awakeVid.setAttribute('muted', '');
    awakeVid.style.cssText = 'position:fixed;width:2px;height:2px;opacity:0.02;bottom:0;left:0;pointer-events:none;z-index:1000';
    document.body.appendChild(awakeVid);
  }
  if (!awakeVid.paused) return;
  awakeVid.play().then(() => { $('#awake').textContent = 'Displej ostane zapnutý, kým je appka otvorená.'; })
    .catch(() => { $('#awake').textContent = 'Ťukni kamkoľvek do appky, aby displej nezhasínal.'; });
}
async function keepAwake() {
  if (document.visibilityState !== 'visible') return;
  if (wakeLock && !wakeLock.released) return;
  if ('wakeLock' in navigator) {
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      $('#awake').textContent = 'Displej ostane zapnutý, kým je appka otvorená.';
      if (awakeVid) awakeVid.pause();
      return;
    } catch {}
  }
  videoAwake();
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { keepAwake(); autoStart(); } });
// pri ťuknutí spusti video hneď (iOS ho povolí len priamo v ťuknutí), Wake Lock ho potom prípadne nahradí
document.addEventListener('click', () => { if (!(wakeLock && !wakeLock.released)) { videoAwake(); keepAwake(); } });
keepAwake();

// ---------- nová verzia appky ----------
// Raz za 10 min (a pri návrate do appky) pozrie, či na webe nie je novšia verzia. Počas pripojenia neobnovuje samo, len ponúkne.
const MY_VER = (document.querySelector('script[src*="app.js"]').src.match(/v=(\d+)/) || [])[1];
async function checkUpdate() {
  try {
    const html = await (await fetch('index.html?u=' + Date.now(), { cache: 'no-store' })).text();
    const v = (html.match(/app\.js\?v=(\d+)/) || [])[1];
    if (!v || !MY_VER || v === MY_VER) return;
    if (!state.running) { location.reload(); return; }
    const b = $('#updBar'); b.hidden = false; b.textContent = 'Je dostupná nová verzia appky – ťukni sem pre obnovenie';
  } catch {}
}
$('#updBar').onclick = () => location.reload();
setInterval(checkUpdate, 10 * 60 * 1000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
