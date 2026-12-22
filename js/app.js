// FAP Monitor – hlavná logika
const $ = s => document.querySelector(s);
const esc = t => String(t).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const elm = new Elm(msg => addLog('i', msg));
const state = { running: false, values: {}, raw: {}, rawAt: {}, lastSeen: 0, rec: [], recording: false, explore: null, ecuId: '' };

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
  const row = [Date.now(), c, r.replace(/[\r\n]+/g, ' ')];
  boxPush(row); if (state.recording) state.rec.push(row);
  return r;
}

// ---------- zvukové upozornenia ----------
// iPhone povolí zvuk až po ťuknutí do appky, preto sa zvukový výstup odomyká pri každom ťuknutí.
const snd = { ctx: null, on: localStorage.getItem('fapSound') !== '0' };
function soundUnlock() {
  if (!snd.on) return;
  try { const A = window.AudioContext || window.webkitAudioContext; if (!A) return; snd.ctx = snd.ctx || new A(); if (snd.ctx.state !== 'running') snd.ctx.resume().catch(() => {}); } catch {}
}
const TUNES = { start: [660, 880, 1100, 0, 660, 880, 1100], end: [1100, 880, 660], cut: [440, 0, 440, 0, 440], dtc: [990, 990, 0, 990, 990] };
function beep(kind) {
  if (!snd.on || !snd.ctx) return false;
  const c = snd.ctx;
  const play = () => TUNES[kind].forEach((f, i) => { if (!f) return;
    const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + 0.05 + i * 0.22;
    o.frequency.value = f; o.type = 'square'; g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.35, t + 0.02); g.gain.linearRampToValueAtTime(0.0001, t + 0.18);
    o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.2); });
  try { if (c.state === 'running') play(); else c.resume().then(play).catch(() => {}); } catch { return false; }
  return true;
}
function setSound(on) { snd.on = on; try { localStorage.setItem('fapSound', on ? '1' : '0'); } catch {} $('#btnSound').textContent = on ? '🔔 Zvuk: zapnutý' : '🔕 Zvuk: vypnutý'; }

// ---------- pripojenie ----------
// riadok so stavom je vidno len keď nie sme pripojení (alebo beží ukážka); pripojenie ukazuje dióda v hlavičke
function setStatus(txt, cls) {
  const s = $('#status'), led = $('#led'); s.textContent = txt; s.className = 'status ' + (cls || ''); s.hidden = cls === 'ok' && !elm.demo;
  led.className = 'led ' + (cls === 'ok' ? (elm.demo ? 'busy' : 'on') : cls === 'busy' ? 'busy blink' : ''); led.setAttribute('aria-label', txt);
}

// ---------- automatické pripojenie ----------
// Po otvorení appky a po výpadku (vypnuté zapaľovanie) sa skúša znova pripojiť k naposledy použitému adaptéru.
const auto = { on: false, timer: null, busy: false, tries: 0 };
function autoStop() { auto.on = false; clearTimeout(auto.timer); }
async function autoTry(first) {
  if (!auto.on || state.running || auto.busy) return;
  const dev = await elm.knownDevice();
  if (!dev) { if (first) setStatus('Klepni na Pripojiť', ''); auto.on = false; return; }
  auto.busy = true;
  setStatus('Hľadám adaptér ' + (dev.name || '') + '…', 'busy');
  try { await start(false, dev); } catch {}
  auto.busy = false;
  if (state.linkUp) { auto.tries = 0; autoStop(); return; } // hotovo – po ďalšom výpadku sa dá spustiť znova
  if (auto.on) { setStatus('Adaptér nedostupný – skúšam znova (zapni zapaľovanie)', ''); toggleButtons(true); auto.timer = setTimeout(() => autoTry(false), ++auto.tries < 24 ? 5000 : 30000); } // po ~2 min zriedkavejšie, šetrí batériu auta
}
function autoStart() { if (auto.on || state.linkUp || state.userStop || elm.demo) return; auto.on = true; autoTry(true); }

async function start(demo, dev) {
  if (state.connecting) return; // naraz len jedno pripájanie
  state.connecting = true;
  try { await connectNow(demo, dev); } finally { state.connecting = false; }
}
async function connectNow(demo, dev) {
  if (!dev) state.userStop = false; // ručné klepnutie na Pripojiť
  if (!demo && elm.demo) { location.reload(); return; }
  if (demo) demoReset();
  elm.demo = !!demo;
  if (!dev) autoStop();
  try {
    setStatus('Pripájam…', 'busy');
    if (!demo) {
      if (!elm.supported) { showNoBt(); setStatus('Bluetooth nie je dostupný', 'err'); return; }
      const name = await elm.connect(dev);
      if (state.userStop) { elm.disconnect(); return; } // medzitým odpojené používateľom
      addLog('i', 'Pripojené: ' + name);
      elm.onDisconnect = () => {
        const was = state.linkUp; state.linkUp = false; state.running = false; toggleButtons(false);
        dropLive(); render();
        setStatus('Adaptér odpojený', 'err');
        if (was && !state.userStop) { addLog('i', 'Spojenie stratené – automaticky sa pripojím znova'); setTimeout(autoStart, 2000); }
      };
    }
    await initElm();
    if (state.userStop) { elm.disconnect(); return; }
    if (!elm.demo && elm.device && elm.device.gatt && !elm.device.gatt.connected) throw new Error('spojenie sa prerušilo počas nastavovania');
    state.linkUp = true;
    toggleButtons(true); $('#bakBar').hidden = true;
    resumePoll();
  } catch (e) {
    addLog('i', 'Chyba: ' + e.message);
    setStatus(e.name === 'NotFoundError' ? 'Výber zrušený' : 'Chyba: ' + e.message, 'err');
    // adaptér je vybraný, len auto ešte neodpovedá (vypnutý kľúč) – skúšaj ďalej sám
    if (!dev && !demo && elm.device && e.name !== 'NotFoundError' && !state.userStop) { toggleButtons(true); setTimeout(autoStart, 4000); }
  }
}

function stop() {
  autoStop(); auto.tries = 0; state.userStop = true; state.linkUp = false; state.running = false;
  if (elm.demo) { location.reload(); return; } // vymyslené dáta nesmú ostať v pamäti pri skutočnom aute
  elm.disconnect(); toggleButtons(false); dropLive(); render(); setStatus('Odpojené');
}
// Ukážka beží s prázdnou históriou v pamäti; uložené údaje sa jej netýkajú.
function demoReset() {
  autoStop(); state.values = {}; state.raw = {}; state.rawAt = {}; faults = []; dtcKnown = null; hist = []; longH = []; regens = []; trips = []; starts = []; svc = { odo: { km: 200000, f: null }, items: SVC_DEF.map(x => ({ ...x })), log: [] };
  curRegen = null; bucket = null; trip = null; tripOff = 0;
}
// Pozastavenie bežného čítania pre test/sken. Vždy beží najviac jedna slučka.
async function pausePoll() { state.running = false; await elm.queue; await state.loop; }
function resumePoll() {
  if (!state.linkUp) return; // medzitým sa auto odpojilo
  state.running = true;
  state.loop = Promise.resolve(state.loop).then(pollLoop).catch(e => addLog('i', 'Chyba čítania: ' + e.message));
}
// Po strate spojenia zahodí okamžité hodnoty (otáčky, teploty…); pomalé údaje o filtri ostanú zobrazené.
function dropLive() {
  state.raw = {}; state.rawAt = {};
  for (const k of Object.keys(state.values)) if (!SLOW.has(k)) delete state.values[k];
}
// Pomalé údaje o filtri – posledná známa hodnota má zmysel aj po výpadku. Ostatné sú okamžité.
const SLOW = new Set(ECU.params.filter(p => p.g === 'fap' && !['fapTemp', 'dp', 'regenOn', 'equipOn'].includes(p.id)).map(p => p.id).concat('dtc'));
const STALE_MS = 20000;
// Otáčky načítané práve teraz (nie posledné známe). null = nepodarilo sa overiť. Volať len pri pozastavenom čítaní.
async function freshVal(id) {
  const r = normalizeResponse(await cmd(req('21C9'), 3000));
  return r.ok && !r.negative ? decodeParam(ECU.params.find(p => p.id === id), r.resp) : null;
}
const freshRpm = () => freshVal('rpm');
// Zásahy do auta (test dielu, mazanie) len na overenej variante riadiacej jednotky. Volať pri pozastavenom čítaní.
async function serviceOk() {
  if (elm.demo) return true;
  if (!state.cal) await checkCal({ payload: '' });
  return !!(state.cal && state.cal.v2);
}
const NOT_V2 = 'Táto riadiaca jednotka nie je overená (DCM35v2). Z bezpečnostných dôvodov to nespustím.';

function toggleButtons(on) {
  $('#btnConnect').hidden = on; $('#btnDemo').hidden = on; $('#btnStop').hidden = !on;
}

async function initElm() {
  setStatus('Nastavujem adaptér…', 'busy');
  ECU.header = '6A8'; state.session = false; state.autoRx = false; fails = 0; // zvyšky z predošlého pokusu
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
  // poradie: ATAL, ATV1 (premenlivá dĺžka CAN rámca – PSA), 81 (StartCommunication), 1003
  const startComm = async () => { await cmd('81', 3000); await cmd('1003', 3000); state.session = true; };
  const steps = [
    ['ATV1 + 81/1003', async () => { await cmd('ATAL'); await cmd('ATV1'); state.engV = 'ATV1'; await startComm(); }],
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
    if (r) { addLog('i', 'Motor odpovedá (' + what + ')'); if (!elm.demo) localStorage.setItem('fapStep', what); break; }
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

// Motor po pripojení cez CAN dáva len bloky 21D1–21D9; údaje o filtri sú v 21C9–21CD.
// Skúsime diagnostické relácie a potom K-line (ISO 14230).
async function unlockBlocks() {
  const test = async () => { const r = normalizeResponse(await cmd(req('21C9'), 3000)); addLog('i', '21C9 → ' + (r.ok ? r.payload.substring(0, 12) : r.err)); return r.ok && !r.negative; };
  setStatus('Sprístupňujem dáta FAP…', 'busy');
  if (await test()) { addLog('i', 'Bloky 21C9–21CD dostupné'); return true; }
  for (const seq of [['10C0'], ['10A4'], ['10C0', '10A4'], ['2180'], ['1081']]) {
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
    const u = localStorage.getItem('fapUnlock'); if (u && u !== 'kline' && !u.includes('1085')) for (const c of u.split(',')) await cmd(c, 3000);
  }
  fails = 0;
  const r = normalizeResponse(await cmd(state.blocksOk ? req('21C9') : '21FE', 3000));
  if (r.ok && !r.negative) { state.lastSeen = Date.now(); setStatus('Pripojené k motoru', 'ok'); return; }
  setStatus('Motor neodpovedá – vypnuté zapaľovanie? Skúšam ďalej.', 'busy');
  if (Date.now() - state.lastSeen > 10000) dropLive();
  await new Promise(res => setTimeout(res, 1000));
}
// Všetko, čo musí bežať pri každom prečítaní – aj počas sledovania klímy a prieskumu.
function onSample() { computeValues(); guessRegen(); trackRegen(); evalHealth(); render(); }
async function readBlock(b) {
  const r = normalizeResponse(await cmd(req(b))); noteResult(r);
  if (r.ok && !r.negative) { state.raw[b] = r.resp; state.lastSeen = state.rawAt[b] = Date.now(); if (b === '21CC') { computeValues(); trackStart(); } }
}
async function pollLoop() {
  let n = 0, lastTester = Date.now(), dtcAt = 0;
  while (state.running) {
    if (fails >= 6) { await recover(); onSample(); }
    if (Date.now() - dtcAt > 20000 && fails < 3) { dtcAt = Date.now(); await dtcWatch(); if (!state.running) return; }
    if (state.session && Date.now() - lastTester > 2000) { await cmd('3E'); lastTester = Date.now(); }
    if (state.explore && state.explore.ids.length) { await exploreTick(); if (state.running) onSample(); continue; }
    if (clim.on) { await climTick(); continue; }
    if (!state.blocksOk) await obdPoll();
    // kľúč zapnutý, motor stojí: napätie čítame čo najčastejšie, aby sa zachytil pokles pri štarte
    else for (const b of state.values.rpm < 600 && n % 6 ? ['21CC', '21C9'] : ECU.blocks) {
      if (!state.running) return;
      await readBlock(b);
    }
    if (!state.running) return;
    if (!state.running) return;
    onSample(); n++;
  }
}

function computeValues() {
  const now = Date.now();
  for (const b of Object.keys(state.raw)) if (now - (state.rawAt[b] || 0) > STALE_MS) { // blok prestal chodiť – staré číslo sa nesmie tváriť ako živé
    delete state.raw[b]; addLog('i', b + ' neprichádza – hodnoty skryté');
    for (const p of ECU.params) if (p.cmd === b && !SLOW.has(p.id)) delete state.values[p.id];
  }
  for (const p of ECU.params) {
    if (!state.raw[p.cmd]) continue;
    const v = decodeParam(p, state.raw[p.cmd]);
    if (v !== null) state.values[p.id] = v; else if (!SLOW.has(p.id)) delete state.values[p.id]; // FF = snímač bez platnej hodnoty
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
  const [rt] = regenText(); $('#regenNext').textContent = regenNext(v); $('#regenEgr').textContent = 'Kontrola cez EGR: ' + rt;
  renderChart(); renderRegens(); renderNight(); renderHealth(); renderTrips(); renderStarts(); renderFaults(); renderExtras(); renderDrive();
  $('#seen').textContent = state.lastSeen ? 'aktualizované ' + new Date(state.lastSeen).toLocaleTimeString('sk-SK') : '';
}

function flash(t) { const f = $('#flash'); f.textContent = t; f.hidden = false; setTimeout(() => f.hidden = true, 8000); }

// ---------- prieskum (hľadanie teploty a tlaku FAP) ----------
async function scanIds() {
  if (!state.running) { flash('Najprv sa pripoj'); return; }
  const found = [], refused = [], silent = [];
  state.explore = { ids: [], base: {}, prev: {}, min: {}, max: {} };
  $('#scanOut').textContent = 'Skenujem 21C0 – 21FF…';
  await pausePoll();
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
  resumePoll();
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
  state.explore = null; await pausePoll();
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
  resumePoll();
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
  state.lastSeen = Date.now(); if (ECU.blocks.includes(c)) { state.raw[c] = r.resp; state.rawAt[c] = Date.now(); }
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
// klíma 76D sa otvára 81 + 1003 (10C0 je len pre K-line), keepalive 3E, ATV0/ATV1 sa prepína pri zlyhaní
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
  // 21CB vždy: stráženie regenerácie nesmie počas sledovania klímy vypadnúť
  for (const b of clim.ok === false || clim.n % 5 === 1 ? ECU.blocks : ['21CD', '21C9', '21CB']) { if (!state.running) return; await readBlock(b); }
  onSample();
  // 2) klimatizačná jednotka
  if (clim.ok !== false) { // nedostupnú jednotku už zbytočne neoslovujeme
  await climHeader(CLIM.header, CLIM.response, clim.vmode);
  if (!clim.opened) await climOpen(); else await cmd('3E');
  let got = 0;
  for (const b of ['21C0', '21C1']) {
    const r = await climRead(b);
    if (r.ok && !r.negative) { got++; for (const p of CLIM.params) if (p.cmd === b) { const x = decodeParam(p, r.resp); if (x !== null) clim.v[p.id] = x; } }
  }
  if (got) { clim.ok = true; clim.miss = 0; if (!elm.demo) try { localStorage.setItem('fapClimV', clim.vmode); } catch {} }
  else if (++clim.miss >= 3) { // 3 cykly ticho → druhý režim ATV a nová relácia
    clim.miss = 0; clim.tries = (clim.tries || 0) + 1;
    clim.vmode = clim.vmode === 'ATV1' ? 'ATV0' : 'ATV1'; clim.opened = false;
    addLog('i', 'klíma neodpovedá – skúšam ' + clim.vmode);
    if (clim.tries >= 4 && clim.ok !== true) clim.ok = false;
  }
  await climHeader(ECU.header, ECU.response, state.engV || 'ATV0');
  }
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
  await pausePoll();
  const standing = async () => await freshVal('speed') === 0;
  if (!await standing()) { out.textContent = 'Spusti to, len keď auto stojí (rýchlosť 0) – hľadanie oslovuje aj brzdy a riadenie.'; resumePoll(); return; }
  const lines = [], good = r => r && !/NO ?DATA|STOPPED|\?|ERROR|^\s*$/i.test(r);
  const q = async c => (await cmd(c, 900)).replace(/[\r\n>]+/g, ' ').trim();
  try {
    await cmd('ATH1');
    let moved = false;
    for (const [h, rx] of CLIM_CANDS) for (const v of ['ATV1', 'ATV0']) {
      if (moved) break;
      await cmd('ATH0'); await climHeader(ECU.header, ECU.response, state.engV || 'ATV0');
      if (!await standing()) { moved = true; lines.push('Prerušené – auto sa pohlo alebo motor neodpovedá.'); break; }
      await cmd('ATH1');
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
    resumePoll();
  }
  const hit = lines.filter(l => l.includes('✓'));
  out.textContent = (hit.length ? `Odpovedalo ${hit.length}× – pošli mi Denník.\n` : 'Nikto neodpovedal – pošli mi Denník.\n') + lines.join('\n');
}

// ---------- záznam a export ----------
// Záloha rozbehnutého záznamu ide do IndexedDB (localStorage má len ~5 MB spoločných pre všetky appky na adrese).
// Každých 20 s sa pripíše len to nové. s = začiatok záznamu, aby sa staré prerušené záznamy nemiešali s novým.
const mkDb = name => ({
  open() {
    return this.p = this.p || new Promise((ok, no) => {
      const q = indexedDB.open(name, 1);
      q.onupgradeneeded = () => q.result.createObjectStore('rec', { autoIncrement: true });
      q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error);
    }).catch(e => { this.p = null; throw e; });
  },
  async run(mode, f) {
    const t = (await this.open()).transaction('rec', mode), r = f(t.objectStore('rec'));
    return new Promise((ok, no) => { t.oncomplete = () => ok(r && r.result); t.onerror = t.onabort = () => no(t.error || new Error('zápis zlyhal')); });
  },
  add(s, rows) { return this.run('readwrite', o => o.add({ s, rows })); },
  all() { return this.run('readonly', o => o.getAll()); },
  // zmaže len záznamy, ktoré vyhovujú (nikdy nie práve bežiaci)
  drop(test) { return this.run('readwrite', o => { const q = o.openCursor(); q.onsuccess = () => { const c = q.result; if (!c) return; if (test(c.value.s)) c.delete(); c.continue(); }; }); },
});
const recDb = mkDb('fap-monitor'), boxDb = mkDb('fap-monitor-box');
const recState = { saved: 0, busy: null };
async function recFlush() {
  if (!state.recording || elm.demo || recState.busy) return recState.busy;
  const n = state.rec.length, from = recState.saved, s = state.recStart; if (n === from) return;
  recState.busy = recDb.add(s, state.rec.slice(from, n)).then(() => { if (state.recStart === s) recState.saved = n; $('#storeBar').hidden = true; })
    .catch(e => { addLog('i', 'Záloha záznamu zlyhala: ' + e.message); $('#storeBar').hidden = false; }).then(() => { recState.busy = null; });
  return recState.busy;
}
async function toggleRec() {
  if (!state.recording) { state.rec = []; state.recStart = Date.now(); recState.saved = 0; state.recording = true; recLabel(); showRecBak(); return; }
  recFlush(); // záloha ostane, kým sa súbor naozaj neuloží
  state.recording = false; recLabel();
  const s = state.recStart;
  const done = !state.rec.length || await exportRec(state.rec);
  await recState.busy;
  if (done) await recDb.drop(x => x === s).catch(() => {});
  await showRecBak();
}
function recLabel() { $('#btnRec').textContent = state.recording ? '■ Zastaviť záznam (' + state.rec.length + ')' : '● Nahrávať záznam'; $('#btnRec').classList.toggle('rec', state.recording); }
setInterval(() => { if (state.recording) recLabel(); }, 1000);
setInterval(recFlush, 20000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') recFlush(); });
let recLeft = [], recLeftS = new Set(), recSeq = 0; // pripravené vopred – iPhone otvorí zdieľanie len hneď po ťuknutí
async function showRecBak() {
  const b = $('#btnRecBak'), seq = ++recSeq, ss = new Set(); if (!b) return;
  let rows = []; try { rows = JSON.parse(localStorage.getItem('fapRecBak') || '[]'); } catch {} // záloha zo starších verzií
  try { for (const x of await recDb.all()) if (!(state.recording && x.s === state.recStart)) { ss.add(x.s); rows = rows.concat(x.rows); } } catch {}
  if (seq !== recSeq) return; // medzitým prebehlo novšie načítanie
  recLeftS = ss; recLeft = rows.sort((a, b) => a[0] - b[0]);
  b.hidden = !recLeft.length || state.recording; b.textContent = '💾 Uložiť prerušený záznam (' + recLeft.length + ')';
}
async function recBak() {
  const ss = recLeftS; // zmaže sa len to, čo je naozaj v uloženom súbore
  if (!recLeft.length || !await exportRec(recLeft)) return; // zrušené zdieľanie = záloha ostáva
  try { localStorage.removeItem('fapRecBak'); } catch {}
  await recDb.drop(s => ss.has(s)).catch(() => {});
  await showRecBak();
}

function stamp() { return new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-'); }
async function shareFile(name, text, type) {
  const file = new File([text], name, { type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return true; } catch (e) { if (e && e.name === 'AbortError') return false; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click(); return true;
}
function exportRec(rec, name = 'fap-zaznam-') {
  const csv = 'cas;prikaz;odpoved\n' + rec.map(r => `${new Date(r[0]).toISOString()};${r[1]};${r[2]}`).join('\n')
    + '\n\n# DENNIK\n' + logLines.map(l => '# ' + l).join('\n');
  return shareFile(name + stamp() + '.csv', csv, 'text/csv');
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
// Ukladanie s kontrolou: plné úložisko sa musí prejaviť, nie potichu stratiť históriu.
function store(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); $('#storeBar').hidden = true; return true; }
  catch (e) { addLog('i', 'Uloženie ' + key + ' zlyhalo: ' + e.name); $('#storeBar').hidden = false; return false; }
}
const HIST_MS = 60 * 60 * 1000;
let hist = []; try { hist = JSON.parse(localStorage.getItem('fapHist') || '[]').filter(h => Date.now() - h[0] < HIST_MS); } catch {}
let faults = []; try { faults = JSON.parse(localStorage.getItem('fapFaults') || '[]'); } catch {}
let dtcKnown = null; try { dtcKnown = JSON.parse(localStorage.getItem('fapDtcKnown') || 'null'); } catch {}
let regens = []; try { regens = JSON.parse(localStorage.getItem('fapRegens') || '[]'); } catch {}
let curRegen = null, lastHist = 0, lastSave = 0;
// Počítadlo km s FAP skáče po 8 km – medzi skokmi ho spresní rýchlosť. Zároveň ráta vzdialenosť jazdy.
const odo = { base: null, add: 0, t: 0 };
function trackKm(v, now) {
  const d = v.speed != null && odo.t ? v.speed * Math.min(5000, now - odo.t) / 3.6e6 : 0;
  odo.t = now; if (trip && d) trip.dist = (trip.dist || 0) + d;
  if (v.fapKm == null) return;
  if (v.fapKm !== odo.base) { odo.base = v.fapKm; odo.add = 0; if (!elm.demo) try { localStorage.setItem('fapLastKm', v.fapKm); } catch {} } else odo.add = Math.min(7.9, odo.add + d);
  v.kmFine = odo.base + odo.add; odoLink();
  if (odo.shown !== odo.base) { odo.shown = odo.base; svcNudge(); }
}
function trackRegen() {
  const v = state.values, now = Date.now();
  trackKm(v, now);
  const save = !elm.demo; // ukážka sa neukladá
  trackSample(v, now, save);
  if (v.regenOn == null) return;
  if (curRegen && v.regenOn === 1 && now - curRegen.end > 10 * 60000) closeRegen(save, true); // nová, stará ostala neukončená
  // motor zhasol počas regenerácie = prerušená (keď je motor vypnutý, novú nezačíname)
  if (curRegen && v.rpm != null && v.rpm < 300) { curRegen.intr = true; return closeRegen(save, false); }
  if (v.regenOn === 1 && !curRegen && !(v.rpm < 500)) {
    curRegen = { start: now, end: now, km0: v.fapKm, km1: v.fapKm, soot0: v.sootG, soot1: v.sootG, tMax: v.fapTemp || 0, dpMax: v.dp || 0, partial: !hist.length || (hist[hist.length - 1] && hist[hist.length - 1][3] === 1) };
    addLog('i', 'Regenerácia začala'); beep('start'); boxEvent('Regenerácia', 45 * 60000);
  }
  if (curRegen) {
    const cut = now - curRegen.end > 60000; // výpadok alebo vypnutý motor – koniec sme nevideli
    if (v.regenOn === 0 && cut) return closeRegen(save, true);
    curRegen.end = now; curRegen.km1 = v.fapKm; curRegen.soot1 = v.sootG;
    curRegen.tMax = Math.max(curRegen.tMax, v.fapTemp || 0); curRegen.dpMax = Math.max(curRegen.dpMax, v.dp || 0);
    curRegen.prevKm = v.lastRegen; curRegen.avgKm = v.avgRegen;
    if (save) store('fapCurRegen', curRegen);
    if (v.regenOn === 0) closeRegen(save, false);
  }
}
function closeRegen(save, cut) {
  if (cut) curRegen.cut = true;
  boxEnd(60000);
  const intr = curRegen.intr;
  regens.unshift(curRegen); regens = regens.slice(0, 200); curRegen = null;
  if (save) { store('fapRegens', regens); localStorage.removeItem('fapCurRegen'); }
  addLog('i', cut ? 'Regenerácia – koniec nezachytený' : intr ? 'Regenerácia prerušená vypnutím motora' : 'Regenerácia skončila');
  if (!cut) beep(intr ? 'cut' : 'end');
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
  longH.push([now, v.kmFine == null ? null : Math.round(v.kmFine * 10) / 10, Math.round(bucket.ts / bucket.n), Math.round(bucket.tm),
    bucket.dn ? Math.round(bucket.ds / bucket.dn) : null, v.sootG == null ? null : Math.round(v.sootG * 100) / 100, bucket.rg]);
  bucket = null;
  if (longH.length > 30000) longH = thin(longH, 10000);
  if (save) store('fapLong', longH);
}
// Po ~500 hodinách jazdy zlúči najstaršie minúty po dvoch – nič sa nezahodí, len má menšie rozlíšenie.
function thin(rows, n) {
  const mean = (a, b) => a == null ? b : b == null ? a : Math.round((a + b) * 50) / 100, out = [];
  for (let i = 0; i < n; i += 2) { const a = rows[i], b = rows[i + 1]; out.push([b[0], b[1], mean(a[2], b[2]), Math.max(a[3], b[3]), mean(a[4], b[4]), b[5], a[6] || b[6] ? 1 : 0]); }
  return out.concat(rows.slice(n));
}
// Regenerácie, ktoré prebehli bez appky: riadiaca jednotka hlási, pred koľkými km bola posledná.
function trackOffline(v, now, save) {
  if (v.fapKm == null || v.lastRegen == null || !save) return;
  const at = Math.round(v.fapKm - v.lastRegen);
  const prev = +localStorage.getItem('fapRegenAt');
  if (!prev || at < prev - 50) { localStorage.setItem('fapRegenAt', at); return; } // prvé pripojenie alebo vyčistený filter
  if (at - prev <= 20) return; // počítadlo skáče po 8 km, menší rozdiel nie je nová regenerácia
  const recent = curRegen || (regens[0] && regens[0].end && now - regens[0].end < 15 * 60000);
  if (!recent) {
    regens.unshift({ offline: true, atKm: at, found: now, avgKm: v.avgRegen });
    regens = regens.slice(0, 200); store('fapRegens', regens);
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
  if (save && now - lastSave > 60000) { lastSave = now; store('fapHist', hist); }
}
try { const c = JSON.parse(localStorage.getItem('fapCurRegen') || 'null'); if (c && c.start) { if (Date.now() - c.end < 10 * 60000) curRegen = c; else { curRegen = c; closeRegen(true, true); } } } catch {}

// Jednorazové vyčistenie po starších verziách: vymyslené dáta z Ukážky (km 8504–8700) a falošné „regenerácie bez appky“
// spred prvého pripojenia (skoky počítadla po 8 km).
if (!localStorage.getItem('fapClean39')) {
  const fake = k => k >= 8504 && k <= 8700, real = longH.some(h => h[1] > 9000);
  if (real) { longH = longH.filter(h => !fake(h[1])); regens = regens.filter(r => !fake(r.km0)); }
  const first = longH.find(h => h[1] != null);
  if (first) regens = regens.filter(r => !(r.offline && r.atKm < first[1] - 8));
  if (store('fapLong', longH) && store('fapRegens', regens)) localStorage.setItem('fapClean39', '1');
}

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
  for (let i = 1; i < pts.length; i++) { if (pts[i][1] < pts[i - 1][1] - 50) off += pts[i - 1][1] - pts[i][1]; xs.push(Math.max(xs[i - 1], pts[i][1] + off)); }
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
// Odhad ďalšej regenerácie z priemeru posledných 10 podľa riadiacej jednotky.
function regenNext(v) {
  if (v.regenOn === 1) {
    if (!curRegen) return '';
    const m = Math.floor((Date.now() - curRegen.start) / 60000), done = regens.filter(r => !r.offline && !r.cut && !r.intr && !r.partial).slice(0, 10).map(r => (r.end - r.start) / 60000).sort((a, b) => a - b);
    return `Beží ${curRegen.partial ? 'aspoň ' : ''}${m} min` + (done.length >= 2 ? `, bežne trvá asi ${Math.round(done[done.length >> 1])} min.` : '.');
  }
  const last = regens.find(r => !r.offline), warn = last && last.intr && Date.now() - last.end < 14 * 86400000 ? 'Posledná regenerácia bola prerušená vypnutím motora. Motor ju skúsi znova – nechaj ju dobehnúť. ' : '';
  if (v.lastRegen == null || !(v.avgRegen >= 50)) return warn;
  const left = Math.round((v.avgRegen - v.lastRegen) / 10) * 10;
  return warn + (left <= 0 ? 'Ďalšia môže prísť kedykoľvek – najazdené je viac než zvyčajný interval.' : left <= 50 ? `Ďalšia príde čoskoro, asi o ${left} km. Hodí sa dlhšia jazda.` : `Ďalšia asi o ${left} km (odhad podľa priemeru).`);
}
function renderRegens() {
  const fmtD = ms => { const m = Math.round(ms / 60000); return m < 1 ? '< 1 min' : m + ' min'; };
  const row = (r, live) => {
    if (r.offline) return `<div class="rg"><b>Regenerácia bez appky · pri ${Math.round(r.atKm).toLocaleString('sk-SK')} km s FAP</b><small>zistené ${new Date(r.found).toLocaleDateString('sk-SK')} z údajov riadiacej jednotky – teplotu a dĺžku nepoznáme</small></div>`;
    const d = new Date(r.start);
    const km = r.km1 != null && r.km0 != null ? '~' + Math.round(r.km1 - r.km0) : null;
    const soot = r.soot0 != null && r.soot1 != null ? `sadze ${r.soot0.toFixed(2)} → ${r.soot1.toFixed(2)} g/l · ` : '';
    return `<div class="rg"><b>${live ? '🔥 práve beží · ' : ''}${d.toLocaleDateString('sk-SK')} ${d.toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit' })} · ${fmtD(r.end - r.start)}${r.intr ? ' (prerušená vypnutím motora)' : r.cut ? ' (koniec nezachytený – možno prerušená)' : r.partial ? ' (zachytená len časť)' : ''}</b>`
      + `<small>max ${Math.round(r.tMax)} °C · max ΔP ${Math.round(r.dpMax)} mbar · ${soot}${km != null ? 'počas nej ' + km + ' km · ' : ''}${r.prevKm != null ? 'predchádzajúca pred ' + Math.round(r.prevKm) + ' km' : ''}</small></div>`;
  };
  const v = state.values;
  const head = v.lastRegen != null ? `<div class="rg"><b>Podľa riadiacej jednotky</b><small>posledná pred ${fmt(v.lastRegen)} km · priemer 10 posledných ${fmt(v.avgRegen)} km</small></div>` : '';
  $('#regenHist').innerHTML = head + (curRegen ? row(curRegen, true) : '') + regens.map(r => row(r)).join('') || '<p class="muted small">Zatiaľ žiadna zachytená regenerácia.</p>';
}


// ---------- test štartu: pokles napätia batérie pri štartovaní ----------
// Pri zapnutom kľúči sa napätie číta ~3× za sekundu. Najnižšia vzorka je horný odhad skutočného minima.
let starts = []; try { starts = JSON.parse(localStorage.getItem('fapStarts') || '[]'); } catch {}
let sBuf = [], sPend = null;
function trackStart() {
  const v = state.values, now = Date.now();
  if (v.batt == null || v.rpm == null) return;
  if (sBuf.length && now - sBuf[sBuf.length - 1][0] > 5000) { sBuf = []; sPend = null; } // výpadok
  sBuf.push([now, v.batt, v.rpm]); while (now - sBuf[0][0] > 30000) sBuf.shift();
  if (!sPend) {
    const i = sBuf.length - 1;
    if (v.rpm > 600 && i > 0 && sBuf[i - 1][2] <= 600 && sBuf.some(x => x[2] === 0)) sPend = { t: now };
    return;
  }
  if (v.rpm < 300) { sPend = null; return; } // motor hneď zhasol
  if (now - sPend.t < 8000) return;
  const win = sBuf.filter(x => x[0] > sPend.t - 8000 && x[0] <= sPend.t + 1500);
  const low = win.reduce((a, b) => b[1] < a[1] ? b : a);
  const rest = sBuf.filter(x => x[2] === 0 && x[0] < low[0] - 300).map(x => x[1]).sort((a, b) => a - b);
  sPend = null;
  const restV = rest.length ? rest[rest.length >> 1] : null;
  if (restV == null || restV - low[1] < 0.5) { addLog('i', 'Test štartu: pokles napätia sa nezachytil'); return; }
  const s = { t: now, rest: restV, min: low[1], chg: v.batt, cool: v.coolant == null ? null : v.coolant };
  starts.unshift(s); starts = starts.slice(0, 500);
  if (!elm.demo) store('fapStarts', starts);
  addLog('i', `Test štartu: pokoj ${restV.toFixed(1)} V, najmenej ${s.min.toFixed(1)} V, nabíjanie ${s.chg.toFixed(1)} V`);
  if (startLevel(s) === 'bad') flash(`Slabý štart: napätie kleslo na ${s.min.toFixed(1)} V. Daj otestovať batériu.`);
}
const startLevel = s => s.min < 9 ? 'bad' : s.min < 9.6 ? 'warn' : 'ok';
function renderStarts() {
  const box = $('#startList'); if (!box) return;
  if (!starts.length) { box.innerHTML = '<p class="muted small">Zatiaľ žiadny štart. Zapni kľúč, pripoj appku, počkaj pár sekúnd na údaje a až potom naštartuj.</p>'; return; }
  const V = x => x.toFixed(1).replace('.', ',') + ' V', s = starts[0];
  // porovnanie len so štartmi pri podobnej teplote motora
  const like = starts.slice(1).filter(x => x.cool != null && s.cool != null && Math.abs(x.cool - s.cool) <= 10).slice(0, 10);
  const avg = like.length >= 3 ? like.reduce((a, x) => a + x.min, 0) / like.length : null;
  const txt = { bad: 'slabý štart – daj otestovať batériu', warn: 'na hranici – sleduj', ok: 'v poriadku' };
  box.innerHTML = (avg != null ? `<p class="small ${s.min < avg - 0.5 ? 'startworse' : 'muted'}">Posledný štart ${V(s.min)}, bežne pri podobnej teplote ${V(avg)}${s.min < avg - 0.5 ? ' – horšie než zvyčajne' : ''}.</p>` : '')
    + starts.slice(0, 15).map(x => `<div class="hrow ${startLevel(x)}"><i></i><div><b>${new Date(x.t).toLocaleString('sk-SK', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}${x.cool != null ? ' · motor ' + Math.round(x.cool) + ' °C' : ''}</b><span>najmenej ${V(x.min)}</span><small>${txt[startLevel(x)]} · pred štartom ${V(x.rest)} · potom ${V(x.chg)}</small></div></div>`).join('');
}

// ---------- záloha a obnova histórie ----------
const BAK_TAG = 'fap-monitor-zaloha';
async function backupSave() {
  if (elm.demo) return flash('V ukážke sa nezálohuje.');
  const data = { long: longH, regens, trips, starts, faults, service: svc, fuelK, regenAt: +localStorage.getItem('fapRegenAt') || null };
  if (!longH.length && !regens.length && !trips.length && !starts.length && !faults.length && !svc.odo && !svc.log.length && !svc.items.some(i => i.lastT || i.lastKm != null)) return flash('Zatiaľ nie je čo zálohovať.');
  if (await shareFile('fap-zaloha-' + stamp() + '.txt', JSON.stringify({ app: BAK_TAG, v: 1, created: Date.now(), data }), 'text/plain')) { localStorage.setItem('fapBakAt', Date.now()); $('#bakBar').hidden = true; renderBackup(); }
}
// Súbor zvonka: prevezmú sa len známe polia správneho typu.
function backupClean(d) {
  const num = x => typeof x === 'number' && isFinite(x) ? x : null, list = x => Array.isArray(x) ? x.filter(y => y && typeof y === 'object') : [];
  const pick = (o, ks) => { const r = {}; for (const k of ks) if (num(o[k]) != null) r[k] = o[k]; return r; };
  const flags = (o, r, ks) => { for (const k of ks) if (o[k]) r[k] = true; return r; };
  return {
    long: list(d.long).filter(h => Array.isArray(h) && h.length === 7 && num(h[0]) && num(h[2]) != null && num(h[3]) != null).map(h => h.map(num)),
    regens: list(d.regens).map(r => flags(r, pick(r, ['start', 'end', 'km0', 'km1', 'soot0', 'soot1', 'tMax', 'dpMax', 'prevKm', 'avgKm', 'atKm', 'found']), ['partial', 'cut', 'offline', 'intr']))
      .filter(r => r.offline ? r.atKm != null && r.found : r.start && r.end && r.tMax != null && r.dpMax != null),
    trips: list(d.trips).map(t => { const r = pick(t, ['start', 'last', 'upd', 'km0', 'km1', 'dist', 'regen', 'fuel', 'c0', 'w60']);
      r.tr = {}; for (const m of TREND) { const a = t.tr && t.tr[m.id]; if (Array.isArray(a) && num(a[0]) != null && num(a[1]) > 0) r.tr[m.id] = [a[0], a[1]]; } r.mx = pick(t.mx || {}, ['cool', 'oil', 'fap', 'speed', 'batt']); r.it = {};
      for (const h of HEALTH) { const i = t.it && t.it[h.id]; if (i) r.it[h.id] = { w: num(i.w) || 0, b: num(i.b) || 0, worst: i.worst === 'bad' ? 'bad' : 'warn', val: String(i.val || '').slice(0, 80), note: String(i.note || '').slice(0, 120) }; }
      return r; }).filter(t => t.start && t.last),
    starts: list(d.starts).map(x => Object.assign({ cool: null }, pick(x, ['t', 'rest', 'min', 'chg', 'cool']))).filter(x => x.t && x.rest != null && x.min != null && x.chg != null),
    faults: list(d.faults).filter(f => num(f.t) && /^[0-9A-F]{4}$/.test(f.raw) && /^[PCBU][0-9A-F]{4}$/.test(f.code)).map(f => ({ t: f.t, raw: f.raw, code: f.code, old: !!f.old, snap: pick(f.snap || {}, Object.keys(SNAP)) })),
    service: svcClean(d.service), fuelK: num(d.fuelK) > 0.7 && d.fuelK < 1.4 ? d.fuelK : null,
    regenAt: num(d.regenAt),
  };
}
async function backupLoad(file) {
  const out = t => { $('#bakOut').textContent = t; };
  if (state.linkUp || elm.demo) return out('Najprv sa odpoj od auta, potom obnov zálohu.');
  let j = null; try { j = JSON.parse(await file.text()); } catch {}
  if (!j || j.app !== BAK_TAG || !j.data) return out('Toto nie je záloha z FAP Monitora.');
  const d = backupClean(j.data);
  // zlúčenie: nič z telefónu sa nestratí, pridá sa len to, čo chýba
  const join = (a, b, key) => { const m = new Map(); for (const x of b.concat(a)) m.set(key(x), x); return [...m.values()].sort((x, y) => key(y) - key(x)); };
  const nl = join(longH, d.long, h => h[0]).reverse(), nr = join(regens, d.regens, r => r.start || r.found), nt = join(trips, d.trips, t => t.start), ns = join(starts, d.starts, x => x.t);
  const nfm = new Map(); for (const f of d.faults.concat(faults)) nfm.set(f.t + f.raw, f); const nf = [...nfm.values()].sort((a, b) => b.t - a.t);
  const old = [longH, regens, trips, starts, faults], added = [nl, nr, nt, ns, nf].map((x, i) => x.length - old[i].length);
  const ok = store('fapLong', nl) && store('fapRegens', nr) && store('fapTrips', nt) && store('fapStarts', ns) && store('fapFaults', nf) && store('fapService', svcMerge(svc, d.service));
  if (!ok) { [['fapLong', longH], ['fapRegens', regens], ['fapTrips', trips], ['fapStarts', starts], ['fapFaults', faults], ['fapService', svc]].forEach(([k, x]) => store(k, x)); return out('Obnova sa nezmestila do úložiska telefónu. Pôvodná história ostala.'); }
  longH = nl; regens = nr; trips = nt; starts = ns; faults = nf; svc = svcMerge(svc, d.service);
  if (d.fuelK && fuelK === 1) { fuelK = d.fuelK; localStorage.setItem('fapFuelK', fuelK); }
  if (d.regenAt && !localStorage.getItem('fapRegenAt')) localStorage.setItem('fapRegenAt', d.regenAt);
  out(`Obnovené ✓ Pridané: ${added[2]} jázd, ${added[1]} regenerácií, ${added[3]} štartov, ${added[4]} chýb, ${added[0]} minút grafu.`);
  render(); renderBackup();
}
function renderBackup() {
  const at = +localStorage.getItem('fapBakAt');
  $('#bakInfo').textContent = `V telefóne: ${trips.length} jázd, ${regens.length} regenerácií, ${starts.length} štartov, ${longH.length} minút grafu. ` + (at ? 'Posledná záloha ' + new Date(at).toLocaleDateString('sk-SK') + '.' : 'Zatiaľ bez zálohy.');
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
      if (run && state.runMin < 0.35) return { val: v.batt.toFixed(1) + ' V', st: 'na', note: 'po štarte – alternátor sa rozbieha' };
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
let trips = []; try { trips = JSON.parse(localStorage.getItem('fapTrips') || '[]').filter(t => !t.demo); } catch {}
let trip = null, tripOff = 0;
try { trip = JSON.parse(localStorage.getItem('fapTripCur') || 'null'); } catch {}
if (trip && Date.now() - trip.upd > 10 * 60000) endTrip(); // stará rozbehnutá jazda (appka bola zavretá)
function tripSave() { if (!elm.demo) store('fapTripCur', trip); }
function endTrip() {
  if (!trip) return;
  if (trip.last - trip.start >= 60000) {
    trips.unshift(trip); trips = trips.slice(0, 300);
    if (!trip.demo) store('fapTrips', trips);
    addLog('i', 'Jazda uložená do histórie');
    tripSummary(trip);
  }
  if (!trip.demo) localStorage.removeItem('fapTripCur');
  trip = null; renderSum();
}
function trackTrip(v) {
  const now = Date.now(), run = v.rpm > 500;
  if (!trip) { if (!run) return; trip = { start: now, last: now, upd: now, km0: v.fapKm, km1: v.fapKm, it: {}, mx: {}, regen: 0, demo: elm.demo }; }
  const gap = now - trip.upd, dt = Math.min(10000, gap); trip.upd = now;
  if (run) extraTrip(trip, v, now, gap);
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
    const km = t.dist != null ? t.dist.toFixed(1).replace('.', ',') + ' km · ' : t.km1 != null && t.km0 != null ? '~' + Math.max(0, Math.round(t.km1 - t.km0)) + ' km · ' : '';
    const st = iss.some(x => x.it.b >= 10000) ? 'bad' : iss.length ? 'warn' : 'ok';
    const head = `${t.live ? '▶ práve teraz · ' : ''}${d.toLocaleDateString('sk-SK')} ${d.toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit' })} · ${km}${dur(t.last - t.start)}${t.regen ? ' · 🔥 regenerácia' : ''}`;
    const body = iss.length ? iss.map(x => `<div class="ti ${x.it.b >= 10000 ? 'bad' : 'warn'}">⚠ <b>${x.h.short}</b> ${dur(x.it.b + x.it.w) === '0 min' ? '< 1 min' : dur(x.it.b + x.it.w)} · najhoršie ${esc(x.it.val)}${x.it.note ? ' (' + esc(x.it.note) + ')' : ''}</div>`).join('') : '<div class="ti ok">✓ bez problémov</div>';
    const m = t.mx, f = (x, u) => x == null ? '–' : Math.round(x) + u;
    const l1 = l100(t.fuel, t.dist);
    const stats = `${l1 != null ? sk(l1) + ' l/100 km · ' : ''}kvapalina max ${f(m.cool, ' °C')} · olej max ${f(m.oil, ' °C')} · FAP max ${f(m.fap, ' °C')} · nabíjanie min ${m.batt == null ? '–' : m.batt.toFixed(1) + ' V'}`;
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
  $('#nTemp').textContent = v.fapTemp == null ? '–' : v.fapTemp <= 100 ? '≤100' : Math.round(v.fapTemp);
  $('#nSoot').textContent = v.sootG == null ? '–' : v.sootG.toFixed(2);
  $('#nConn').textContent = state.linkUp && Date.now() - state.lastSeen < 15000 ? 'pripojené' : 'BEZ SPOJENIA S MOTOROM';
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
  if (nightOn && $('#tab-drive').hidden && $('#night').hidden && Date.now() - lastTouch > 20000) showNight(true);
  renderNight();
  if (awakeVid && awakeVid.paused && !(wakeLock && !wakeLock.released)) awakeVid.play().catch(() => {}); // iOS video občas zastaví
}, 2000);
setNight(nightOn);

// ---------- chyby: čítanie a mazanie ----------
async function dtcRead() {
  if (!state.running) { $('#dtcOut').textContent = 'Najprv sa pripoj k autu.'; return; }
  await pausePoll();
  if (await dtcReadRaw()) { $('#dtcOut').textContent = 'Načítané ' + new Date().toLocaleTimeString('sk-SK'); $('#dtcOut').className = 'regen'; }
  else { $('#dtcOut').textContent = 'Chyby sa nepodarilo načítať (' + state.dtcErr + ')'; $('#dtcOut').className = 'regen bad'; }
  render();
  resumePoll();
}
async function dtcClear() {
  const out = (t, c) => { $('#dtcOut').textContent = t; $('#dtcOut').className = 'regen ' + (c || ''); };
  if (!state.running) { out('Najprv sa pripoj k autu.', 'warn'); return; }
  const rpm = state.values.rpm;
  if (rpm == null) { out('Neviem overiť, že motor stojí (chýbajú otáčky). Mazanie nespustím.', 'warn'); return; }
  if (rpm > 0) { out('Motor beží – vypni ho, nechaj zapnutý kľúč a skús znova.', 'warn'); return; }
  const n = (state.dtcs || []).length;
  if (!confirm(`Vymazať ${n ? n + ' chýb' : 'chyby'} z pamäte motora?\n\nMotor vypnutý, kľúč zapnutý. Zmazané chyby sa už nedajú zobraziť.`)) return;
  await pausePoll();
  if (!await serviceOk()) { out(NOT_V2, 'warn'); resumePoll(); return; }
  const live = await freshRpm();
  if (live !== 0) { out(live == null ? 'Neviem overiť, že motor stojí. Mazanie nespustím.' : 'Motor beží – vypni ho, nechaj zapnutý kľúč a skús znova.', 'warn'); resumePoll(); return; }
  addLog('i', 'Mazanie chýb (14FF00)');
  out('Mažem…', 'warn');
  let r = normalizeResponse(await cmd('14FF00', 6000));
  const said = r.ok && r.payload.startsWith('54');
  const refused = r.ok && r.negative && !/^7F1478/.test(r.payload); // 7F1478 = ešte pracuje, výsledok určí až kontrolné čítanie
  addLog('i', 'Mazanie: ' + (said ? 'OK' : (r.err || r.payload)));
  await new Promise(res => setTimeout(res, said || refused ? 1500 : 4000));
  const read = await dtcReadRaw() || await dtcReadRaw();
  const left = (state.dtcs || []).length;
  if (refused) out('Riadiaca jednotka mazanie odmietla (' + r.payload + '). Pošli mi Denník.', 'bad');
  else if (!read) out(said ? 'Vymazané, ale kontrolné čítanie zlyhalo – neoverené. Daj Načítať znova.' : 'Neviem, či sa chyby vymazali – riadiaca jednotka neodpovedala. Daj Načítať znova.', 'warn');
  else if (!left) out('Vymazané ✓ Pamäť chýb je prázdna.');
  else out(said ? `Vymazané, ale chyby (${left}) sa hneď vrátili – porucha stále trvá.` : `Mazanie sa nepotvrdilo, v pamäti ostávajú chyby (${left}). Skús znova.`, 'bad');
  render();
  resumePoll();
}
// true = zoznam je čerstvý; pri zlyhaní sa starý zoznam zahodí, aby sa nevydával za aktuálny
async function dtcReadRaw() {
  const d = normalizeResponse(await cmd('17FF00', 3000)), good = d.ok && d.payload.startsWith('57') && d.payload.length >= 4;
  if (good) { state.values.dtc = parseInt(d.resp.substring(4, 6), 16); state.dtcs = decodeDtcs(d.resp); noteFaults(); }
  else { delete state.values.dtc; state.dtcs = null; state.dtcErr = d.err || d.payload; }
  return good;
}
// Pravidelná kontrola počas jazdy. Výpadok čítania tu zoznam nemaže, len sa skúsi o 20 s znova.
async function dtcWatch() {
  const d = normalizeResponse(await cmd('17FF00'));
  if (!(d.ok && d.payload.startsWith('57') && d.payload.length >= 4)) return;
  state.values.dtc = parseInt(d.resp.substring(4, 6), 16); state.dtcs = decodeDtcs(d.resp); noteFaults();
}
// ---------- nová chyba: hlásenie a hodnoty motora v tej chvíli ----------
const SNAP = { rpm: ['Otáčky', 'ot/min', 0], speed: ['Rýchlosť', 'km/h', 0], coolant: ['Kvapalina', '°C', 0], pedal: ['Plyn', '%', 0], fapTemp: ['FAP', '°C', 0], dp: ['ΔP', 'mbar', 0],
  sootG: ['Sadze', 'g/l', 2], boost: ['Turbo', 'mbar', 0], boostReq: ['žiadané', 'mbar', 0], rail: ['Tlak paliva', 'bar', 0], railReq: ['žiadaný', 'bar', 0], air: ['Vzduch', 'mg', 0], egrPos: ['EGR', '%', 0], batt: ['Batéria', 'V', 1], kmFine: ['Km s FAP', 'km', 0] };
function noteFaults() {
  const now = Date.now(), list = state.dtcs || [];
  if (list.length !== state.values.dtc) return; // neúplný zoznam – nerobiť z neho závery
  const first = dtcKnown === null, had = new Set(dtcKnown || []), fresh = list.filter(d => !had.has(d.raw));
  dtcKnown = list.map(d => d.raw);
  if (!elm.demo) store('fapDtcKnown', dtcKnown);
  if (!fresh.length) return;
  const snap = {}; if (!first) for (const k of Object.keys(SNAP)) if (typeof state.values[k] === 'number') snap[k] = Math.round(state.values[k] * 100) / 100;
  const loud = [];
  for (const d of fresh) {
    if (!first && !faults.some(f => f.raw === d.raw && now - f.t < 3600000)) loud.push(d); // blikajúca chyba hlási najviac raz za hodinu
    else if (!first) continue;
    faults.unshift({ t: now, raw: d.raw, code: d.code, old: first, snap });
  }
  faults = faults.slice(0, 200);
  if (!elm.demo) store('fapFaults', faults);
  if (loud.length) { addLog('i', 'Nová chyba: ' + loud.map(d => d.code).join(', ')); beep('dtc'); boxEvent('Chyba ' + loud.map(d => d.code).join(', '), 120000); $('#alertBar').textContent = '⚠ Nová chyba motora: ' + loud.map(d => d.code + ' ' + d.text).join(' · ') + ' – ťukni pre podrobnosti'; $('#alertBar').hidden = false; }
}
function renderFaults() {
  const box = $('#faultHist'); if (!box) return;
  box.innerHTML = faults.length ? faults.slice(0, 30).map(f => {
    const sn = Object.keys(SNAP).filter(k => f.snap[k] != null).map(k => `${SNAP[k][0]} ${f.snap[k].toFixed(SNAP[k][2]).replace('.', ',')} ${SNAP[k][1]}`).join(' · ');
    return `<div class="dtc"><b>${f.code}</b><span>${(typeof DTC_TXT !== 'undefined' && DTC_TXT[f.raw]) || 'neznámy kód'}</span><small>${new Date(f.t).toLocaleString('sk-SK', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })}${f.old ? ' · bola tam už pri prvom čítaní' : ''}${sn ? '<br>' + sn : ''}</small></div>`;
  }).join('') : '<p class="muted small">Zatiaľ žiadna. Nová chyba sa zapíše sama aj s hodnotami motora.</p>';
}
$('#alertBar').onclick = () => { $('#alertBar').hidden = true; showNight(false); showTab('tab-dtc'); };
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
  if (!state.running || act.running) { out('Najprv sa pripoj k autu.', 'warn'); return; }
  const rpm = state.values.rpm;
  if (rpm == null) { out('Neviem overiť, že motor stojí (chýbajú otáčky). Test nespustím.', 'warn'); return; }
  if (rpm > 0) { out('Motor beží (' + Math.round(rpm) + ' ot/min). Vypni motor, nechaj zapnutý kľúč a skús znova.', 'warn'); return; }
  if (!confirm(`Spustiť test: ${t.label}?\n\nMotor musí byť vypnutý, kľúč zapnutý. ${t.hint || ''}`)) return;
  act.running = true; act.stop = false; actRender();
  await pausePoll();
  if (!await serviceOk()) { out(NOT_V2, 'warn'); act.running = false; actRender(); resumePoll(); return; }
  const live = await freshRpm();
  if (live !== 0) { out(live == null ? 'Neviem overiť, že motor stojí. Test nespustím.' : 'Motor beží. Vypni motor, nechaj zapnutý kľúč a skús znova.', 'warn'); act.running = false; actRender(); resumePoll(); return; }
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
  addLog('i', 'Výsledok testu: ' + res.result + ' – ' + res.text + (res.safe ? '' : ' – zastavenie nepotvrdené'));
  if (!res.safe) out(`⚠ ${res.text}. Zastavenie sa nepotvrdilo, diel môže ešte bežať – vypni kľúč zapaľovania.`, 'bad');
  else out(res.result === 'finished' ? `Hotovo: ${res.text}` : res.result === 'stopped' ? 'Test zastavený.' : `Nepodarilo sa: ${res.text}`,
    res.result === 'finished' && res.code === 0 ? '' : res.result === 'stopped' ? '' : 'bad');
  act.running = false; actRender();
  resumePoll();
}
$('#actStop').onclick = () => { act.stop = true; };
actRender();

// ---------- UI ----------
// Prieskum a Denník sú v ponuke ⚙ (záložka tab-more) – ⚙ ostáva zvýraznené
function showTab(id) {
  const navId = ['tab-exp', 'tab-log', 'tab-clim', 'tab-svc', 'tab-box'].includes(id) ? 'tab-more' : id;
  document.querySelectorAll('nav button').forEach(x => x.classList.toggle('on', x.dataset.tab === navId));
  document.querySelectorAll('main > section').forEach(s => s.hidden = s.id !== id);
  if (id === 'tab-more') renderBackup();
  if (id === 'tab-svc') renderService();
  if (id === 'tab-box') renderBox();
  driveTab(id === 'tab-drive');
  if (id === 'tab-health') renderMonths();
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
extrasInit(); driveInit();
$('#btnBak').onclick = backupSave;
setSound(snd.on);
$('#btnSound').onclick = () => { setSound(!snd.on); soundUnlock(); };
$('#btnSoundTest').onclick = () => { if (!snd.on) setSound(true); soundUnlock(); if (!beep('start')) flash('Tento prehliadač zvuk nepodporuje.'); };
document.addEventListener('click', soundUnlock, true);
$('#btnBakLoad').onclick = () => $('#bakFile').click();
$('#bakFile').onchange = e => { const f = e.target.files[0]; if (f) backupLoad(f); e.target.value = ''; };
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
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
