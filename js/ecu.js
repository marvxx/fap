// Parametre riadiacej jednotky Delphi DCM3.5 (PSA 2.0 HDi DW10C), varianta "DCM35v2".
// Adresy a prepočty z plnej verzie FAP 1.62 (com.fap.c.fap), tabuľka DCM35v2; km/aditívum/životnosť overené na aute.
// m = bitová maska (indikátor: 1 ak (hodnota & m) != 0).
// Index s/e = pozícia v hex reťazci "LL" + odpoveď (LL = dĺžka v bajtoch, potom "61C9...").
// Hodnota = hex(s..e) * f + o
const ECU = {
  name: 'Delphi DCM3.5 (DCM35v2)',
  header: '6A8',       // požiadavka na motor
  response: '688',     // odpoveď z motora
  blocks: ['21C9', '21CA', '21CB', '21CC', '21CD'],
  params: [
    // --- FAP / DPF (plná verzia FAP 1.62, tabuľka DCM35v2) ---
    { id: 'fapTemp',  g: 'fap', cmd: '21CB', s: 56, e: 60, f: 1,     o: 0, unit: '°C',   label: 'Teplota FAP', max: 700 },
    { id: 'dp',       g: 'fap', cmd: '21CB', s: 36, e: 40, f: 1,     o: 0, unit: 'mbar', label: 'Tlakový rozdiel na FAP', max: 150 },
    { id: 'sootG',    g: 'fap', cmd: '21CB', s: 24, e: 28, f: 0.001, o: 0, unit: 'g/l',  label: 'Sadze vo FAP', max: 6 },
    { id: 'ash',      g: 'fap', cmd: '21CB', s: 28, e: 30, f: 1,     o: 0, unit: '%',    label: 'Zanesenie popolom', max: 100 },
    { id: 'deposit',  g: 'fap', cmd: '21CB', s: 48, e: 52, f: 1,     o: 0, unit: 'g',    label: 'Usadeniny vo FAP' },
    { id: 'lastRegen',g: 'fap', cmd: '21CB', s: 62, e: 66, f: 1,     o: 0, unit: 'km',   label: 'Posledná regenerácia pred' },
    { id: 'avgRegen', g: 'fap', cmd: '21CB', s: 66, e: 70, f: 1,     o: 0, unit: 'km',   label: 'Priemer posledných 10 regenerácií' },
    { id: 'regenOn',  g: 'fap', cmd: '21CB', s: 61, e: 62, f: 1,     o: 0, m: 4, unit: '', label: 'Regenerácia beží' },
    { id: 'equipOn',  g: 'fap', cmd: '21CB', s: 61, e: 62, f: 1,     o: 0, m: 8, unit: '', label: 'Spotrebiče zapnuté pre regeneráciu' },
    { id: 'fapKm',    g: 'fap', cmd: '21CB', s: 74, e: 80, f: 1,     o: 0, unit: 'km',   label: 'Najazdené s FAP (od výmeny/vyčistenia)' }, // overené
    { id: 'fapLife',  g: 'fap', cmd: '21CB', s: 30, e: 36, f: 1,     o: 0, unit: 'km',   label: 'FAP – odhad zostávajúcej životnosti' },    // overené
    { id: 'addNow',   g: 'fap', cmd: '21CB', s: 44, e: 48, f: 1,     o: 0, unit: 'mL',   label: 'Aditívum v nádržke' },                     // overené
    { id: 'addCap',   g: 'fap', cmd: '21CB', s: 40, e: 44, f: 1,     o: 0, unit: 'mL',   label: 'Objem nádržky aditíva' },                  // overené
    // --- motor ---
    { id: 'rpm',      g: 'eng', cmd: '21C9', s: 6,  e: 10, f: 1,    o: 0,   unit: 'ot/min', label: 'Otáčky', max: 5000 },
    { id: 'speed',    g: 'eng', cmd: '21C9', s: 10, e: 12, f: 1,    o: 0,   unit: 'km/h', label: 'Rýchlosť', max: 200 },
    { id: 'gear',     g: 'eng', cmd: '21CC', s: 25, e: 26, f: 1,    o: 0,   unit: '',     label: 'Zaradený prevodový stupeň' },
    { id: 'pedal',    g: 'eng', cmd: '21C9', s: 12, e: 14, f: 1,    o: 0,   unit: '%',    label: 'Plynový pedál', max: 100 },
    { id: 'coolant',  g: 'eng', cmd: '21CD', s: 12, e: 14, f: 1,    o: -50, unit: '°C',   label: 'Chladiaca kvapalina', max: 120 },
    { id: 'oilTemp',  g: 'eng', cmd: '21CD', s: 30, e: 32, f: 1,    o: -50, unit: '°C',   label: 'Teplota oleja (≈ chladiaca, odhad ECU)' },
    { id: 'fuelTemp', g: 'eng', cmd: '21C9', s: 62, e: 64, f: 1,    o: -50, unit: '°C',   label: 'Teplota paliva' },
    { id: 'mafTemp',  g: 'eng', cmd: '21CA', s: 14, e: 16, f: 1,    o: -50, unit: '°C',   label: 'Teplota vzduchu (prietokomer)' },
    { id: 'manTemp',  g: 'eng', cmd: '21CA', s: 16, e: 18, f: 1,    o: -50, unit: '°C',   label: 'Teplota v sacom potrubí' },
    { id: 'boostReq', g: 'eng', cmd: '21CA', s: 18, e: 22, f: 1,    o: 0,   unit: 'mbar', label: 'Plniaci tlak – požadovaný' },
    { id: 'boost',    g: 'eng', cmd: '21CA', s: 22, e: 26, f: 1,    o: 0,   unit: 'mbar', label: 'Plniaci tlak – skutočný', max: 2800 },
    { id: 'atmo',     g: 'eng', cmd: '21CA', s: 26, e: 30, f: 1,    o: 0,   unit: 'mbar', label: 'Atmosférický tlak' },
    { id: 'vgtReq',   g: 'eng', cmd: '21CA', s: 30, e: 32, f: 1,    o: 0,   unit: '%',    label: 'Geometria turba – požadovaná' },
    { id: 'vgt',      g: 'eng', cmd: '21CA', s: 32, e: 34, f: 1,    o: 0,   unit: '%',    label: 'Geometria turba – skutočná' },
    { id: 'airReq',   g: 'eng', cmd: '21CA', s: 78, e: 82, f: 1,    o: 0,   unit: 'mg/vstrek', label: 'Prietok vzduchu – požadovaný' },
    { id: 'air',      g: 'eng', cmd: '21CA', s: 82, e: 86, f: 1,    o: 0,   unit: 'mg/vstrek', label: 'Prietok vzduchu – meraný' },
    { id: 'egrReq',   g: 'eng', cmd: '21CA', s: 46, e: 48, f: 1,    o: 0,   unit: '%',    label: 'EGR – požadovaná', max: 100 },
    { id: 'egrPos',   g: 'eng', cmd: '21CA', s: 48, e: 50, f: 1,    o: 0,   unit: '%',    label: 'EGR – skutočná', max: 100 },
    { id: 'mixReq',   g: 'eng', cmd: '21CA', s: 38, e: 40, f: 1,    o: 0,   unit: '%',    label: 'Škrtiaca klapka – požadovaná' },
    { id: 'mix',      g: 'eng', cmd: '21CA', s: 40, e: 42, f: 1,    o: 0,   unit: '%',    label: 'Škrtiaca klapka – skutočná' },
    { id: 'railReq',  g: 'eng', cmd: '21C9', s: 26, e: 30, f: 1,    o: 0,   unit: 'bar',  label: 'Tlak paliva – požadovaný' },
    { id: 'rail',     g: 'eng', cmd: '21C9', s: 30, e: 34, f: 1,    o: 0,   unit: 'bar',  label: 'Tlak paliva – meraný' },
    { id: 'fuelReg',  g: 'eng', cmd: '21C9', s: 24, e: 26, f: 1,    o: 0,   unit: '%',    label: 'Regulátor prietoku paliva' },
    { id: 'injQ',     g: 'eng', cmd: '21C9', s: 34, e: 38, f: 0.1,  o: 0,   unit: 'mg/vstrek', label: 'Vstreknuté množstvo' },
    { id: 'inj1',     g: 'eng', cmd: '21C9', s: 70, e: 74, f: 0.01, o: 0,   unit: 'ms',   label: 'Vstrek – valec 1' },
    { id: 'inj2',     g: 'eng', cmd: '21C9', s: 82, e: 86, f: 0.01, o: 0,   unit: 'ms',   label: 'Vstrek – valec 2' },
    { id: 'inj3',     g: 'eng', cmd: '21C9', s: 74, e: 78, f: 0.01, o: 0,   unit: 'ms',   label: 'Vstrek – valec 3' },
    { id: 'inj4',     g: 'eng', cmd: '21C9', s: 78, e: 82, f: 0.01, o: 0,   unit: 'ms',   label: 'Vstrek – valec 4' },
    { id: 'load',     g: 'eng', cmd: 'OBD',  s: 0,  e: 0,  f: 1,    o: 0,   unit: '%',    label: 'Zaťaženie motora (OBD2)' },
    { id: 'iat',      g: 'eng', cmd: 'OBD',  s: 0,  e: 0,  f: 1,    o: 0,   unit: '°C',   label: 'Teplota nasávaného vzduchu (OBD2)' },
    { id: 'maf',      g: 'eng', cmd: 'OBD',  s: 0,  e: 0,  f: 0.01, o: 0,   unit: 'g/s',  label: 'Prietok vzduchu (OBD2)' },
    // --- ostatné ---
    { id: 'batt',     g: 'oth', cmd: '21CC', s: 36, e: 38, f: 0.1,  o: 0,   unit: 'V',    label: 'Napätie batérie' },
    { id: 'fan',      g: 'oth', cmd: '21CD', s: 16, e: 18, f: 1,    o: 0,   unit: '%',    label: 'Ventilátor chladiča' },
    { id: 'ac',       g: 'oth', cmd: '21CD', s: 24, e: 28, f: 0.1,  o: 0,   unit: 'bar',  label: 'Tlak klimatizácie' },
    { id: 'oil',      g: 'oth', cmd: '21CD', s: 28, e: 30, f: 1,    o: 0,   m: 1, unit: '', label: 'Kontrolka oleja' },
    { id: 'injCorr',  g: 'oth', cmd: '21C9', s: 68, e: 70, f: 1,    o: 0,   m: 1, unit: '', label: 'Korekcia vstrekovačov' },
    { id: 'clutch',   g: 'oth', cmd: '21CC', s: 13, e: 14, f: 1,    o: 0,   m: 1, unit: '', label: 'Spojka stlačená' },
    { id: 'brake',    g: 'oth', cmd: '21CC', s: 13, e: 14, f: 1,    o: 0,   m: 6, unit: '', label: 'Brzda stlačená' },
  ],
};

// FAPlite posiela bloky 21xx s príponou 8001 (inak motor odpovie 7F 21 12 = neplatný formát).
// Výnimky ako vo FAPlite: 2180, 21FE, 17FF00, 21D1…
const REQ_PLAIN = new Set(); // bloky, ktoré odpovedali len bez prípony
function req(id) { return (/^21[0-9A-F]{2}$/i.test(id) && !/^21(80|FE|D1)$/i.test(id) && !REQ_PLAIN.has(id)) ? id + '8001' : id; }

// Dekóduje hodnotu z odpovede vo formáte "LL61CB...."
function decodeParam(p, resp) {
  if (!resp || resp.length < p.e) return null;
  const hex = resp.substring(p.s, p.e);
  if (/^F+$/.test(hex) && hex.length % 2 === 0) return null; // neplatná hodnota
  const raw = parseInt(hex, 16);
  if (Number.isNaN(raw)) return null;
  if (p.m) return (raw & p.m) ? 1 : 0;
  return raw * p.f + p.o;
}

// Odpoveď na 17FF00 ("LL57NN" + 3 bajty na chybu: 2 bajty kód, 1 bajt stav) -> zoznam chýb
function decodeDtcs(resp) {
  const out = [];
  if (!resp || resp.substring(2, 4) !== '57') return out;
  const n = parseInt(resp.substring(4, 6), 16);
  for (let i = 0; i < n; i++) {
    const raw = resp.substring(6 + i * 6, 10 + i * 6), st = resp.substring(10 + i * 6, 12 + i * 6);
    if (raw.length < 4) break;
    const hi = parseInt(raw[0], 16);
    const code = 'PCBU'[hi >> 2] + (hi & 3) + raw.substring(1);
    out.push({ raw, code, status: st, text: (typeof DTC_TXT !== 'undefined' && DTC_TXT[raw]) || 'neznámy kód' });
  }
  return out;
}

// Prevedie text odpovede ELM327 (jeden alebo viac rámcov) na "LL" + hex bajty.
function normalizeResponse(text) {
  const lines = text.replace(/>/g, '').split(/[\r\n]+/).map(l => l.trim().replace(/\s+/g, '')).filter(Boolean)
    .filter(l => !/^(SEARCHING|BUSINIT|STOPPED)/i.test(l));
  if (!lines.length) return { ok: false, err: 'prázdna odpoveď' };
  // "7F xx 78" = odpoveď sa pripravuje; ak za ňou prišla skutočná odpoveď, použi tú
  if (lines.length > 1 && /^7F[0-9A-F]{2}78$/i.test(lines[0])) lines.shift();
  const joined = lines.join(' ');
  if (/NO ?DATA|UNABLE|ERROR|CAN ?ERROR|BUS|\?/i.test(joined) && !/^[0-9A-F]+$/i.test(lines[0])) {
    return { ok: false, err: joined };
  }
  let payload = '';
  if (/^[0-9A-F]{3}$/i.test(lines[0]) && lines.length > 1 && /^0:/.test(lines[1])) {
    const len = parseInt(lines[0], 16);
    for (const l of lines.slice(1)) { const m = l.match(/^[0-9A-F]:(.*)$/i); if (m) payload += m[1]; }
    if (payload.length < len * 2) return { ok: false, err: 'neúplná odpoveď' }; // stratený rámec – posunuté hodnoty by boli nezmysel
    payload = payload.substring(0, len * 2);
  } else {
    payload = lines.filter(l => /^[0-9A-F]+$/i.test(l)).join('');
  }
  payload = payload.toUpperCase();
  if (!payload) return { ok: false, err: joined };
  const ll = (payload.length / 2 & 255).toString(16).toUpperCase().padStart(2, '0');
  return { ok: true, payload, resp: ll + payload, negative: payload.startsWith('7F') };
}

// Testy akčných členov DCM35v2 (plná verzia FAP 1.62, i1.p[30]); všetky: motor stojí, kľúč ON.
// KWP 30 xx 00 = štart, 30 xx 01 = stav, 30 xx 11 = stop; kladná odpoveď 70 xx.
const ACTUATOR_TESTS = [
  { id: '58', label: 'Ventilátor chladiča – nízke otáčky', hint: 'Ventilátor by sa mal roztočiť.' },
  { id: '57', label: 'Ventilátor chladiča – vysoké otáčky', hint: 'Ventilátor by sa mal roztočiť naplno.' },
  { id: '11', label: 'Vstrekovač 1', hint: 'Počúvaj cvakanie vstrekovača.' },
  { id: '14', label: 'Vstrekovač 2', hint: 'Počúvaj cvakanie vstrekovača.' },
  { id: '12', label: 'Vstrekovač 3', hint: 'Počúvaj cvakanie vstrekovača.' },
  { id: '13', label: 'Vstrekovač 4', hint: 'Počúvaj cvakanie vstrekovača.' },
  { id: '60', label: 'Regulátor prietoku paliva (VT čerpadlo)', hint: 'Prilož prsty na diel, mal by vibrovať.' },
  { id: '21', label: 'Ohrev lambda sondy', hint: 'Počúvaj cvaknutie relé.' },
  { id: '19', label: 'Relé napájania motora', hint: 'Počúvaj cvaknutie relé.' },
  { id: '28', label: 'Žeraviace sviečky', hint: 'Počúvaj cvaknutie relé žeravenia.' },
];
// Význam bajtu resp[8:10] po skončení testu (tabuľka "m" z FAP 1.62)
const ACTUATOR_STATUS = ['OK', 'Skrat na +', 'Skrat na kostru', 'Prerušený obvod', 'Občasný skrat',
  'Člen zablokovaný', 'Člen znečistený', 'Test zastavený', 'Chyba snímača nasávaného vzduchu',
  'Odpojená hadica pri prietokomere', 'Všeobecná chyba', 'Všeobecná chyba', 'Všeobecná chyba',
  'Všeobecná chyba', 'Všeobecná chyba', 'Všeobecná chyba', 'Člen sa pohol, ale nevznikol tlak vzduchu'];

// Spustí test ako FAP 1.62: štart, potom poll stavu (resp[6:8]: 01 = beží, 11 = zastavený, iné = skončil).
// send(cmd) -> Promise<{ok, resp}> (napr. c => normalizeResponse(await cmd(c, 2000)));
// shouldStop() -> true pošle stop 30xx11. onTick(stav) sa volá pri každom polle.
// Každý koniec okrem riadneho dobehnutia posiela stop. safe:false = zastavenie sa nepotvrdilo, člen môže ešte bežať.
async function runActuatorTest(t, send, { shouldStop = () => false, onTick = () => {}, pollMs = 500 } = {}) {
  const ok = r => !!(r && r.ok && r.resp.substring(2, 6) === '70' + t.id);
  const ask = async c => { try { return await send(c); } catch (e) { return { ok: false, err: e.message }; } };
  const wait = () => new Promise(res => setTimeout(res, pollMs));
  const halt = async out => {
    for (let i = 0; i < 2; i++) { if (ok(await ask('30' + t.id + '11'))) return { ...out, safe: true }; if (!i) await wait(); }
    return { ...out, safe: false };
  };
  const start = await ask('30' + t.id + '00');
  if (!ok(start)) {
    // jasné odmietnutie = test nebeží; ticho alebo „odpoveď sa pripravuje“ znamená, že sa spustiť mohol
    if (start.ok && start.negative && !/^7F..78/.test(start.payload)) return { result: 'error', text: 'ECU test neprijala', safe: true };
    return halt({ result: 'error', text: 'ECU štart testu nepotvrdila' });
  }
  let miss = 0;
  for (;;) {
    if (shouldStop()) return halt({ result: 'stopped', text: 'Zastavené' });
    await wait();
    const r = await ask('30' + t.id + '01');
    if (!ok(r)) { if (++miss < 2) continue; return halt({ result: 'error', text: 'Chyba pri kontrole stavu' }); } // jeden výpadok toleruj
    miss = 0;
    const st = r.resp.substring(6, 8);
    onTick(st);
    if (st === '01') continue;
    const code = r.resp.length > 9 ? parseInt(r.resp.substring(8, 10), 16) : 0;
    return { result: st === '11' ? 'stopped' : 'finished', code, text: ACTUATOR_STATUS[code] || ('kód ' + code), safe: true };
  }
}

// Čísla kalibrácií varianty DCM35v2 (zo zoznamu rozpoznávania v plnej verzii FAP). Iná varianta = iné pozície parametrov.
const DCM35V2_CALS = new Set([0x0,0x654600,0x655513,0x670063,0x670065,0x670066,0x670067,0x670834,0x670883,0x670884,0x670885,0x670904,0x671492,0x671493,0x671494,0x671495,0x671496,0x671583,0x671696,0x671698,0x671701,0x671703,0x671722,0x671949,0x672049,0x672050,0x672199,0x672200,0x672201,0x672202,0x672203,0x672204,0x672205,0x672226,0x672410,0x672411,0x672412,0x672413,0x672519,0x672546,0x672584,0x672585,0x672586,0x672623,0x672642,0x672643,0x672644,0x672645,0x672690,0x672691,0x672692,0x672988,0x672998,0x673031,0x673474,0x673475,0x673477,0x673547,0x673548,0x673549,0x673550,0x673783,0x776054,0x776058,0x782238,0x782248,0x782250,0x782252,0x782517,0x782568,0x782571,0x782573,0x782575,0x785129,0x785132,0x785136,0x785696,0x788936,0x788937,0x788938,0x788940,0x788941,0x788942,0x788944,0x788949,0x789100,0x789105,0x789147,0x789148,0x789152,0x789198,0x789204,0x789211,0x789212,0x789292,0x789550,0x789554,0x789948,0x789949,0x789955,0x790096,0x790097,0x790519,0x791113,0x791444]);
// Kalibrácia: 21FE → resp[48:54]; náhradne 2180 → resp[20:30], potom resp[6:16].
function calFrom(resp21FE, resp2180) {
  const cands = [];
  if (resp21FE && resp21FE.substring(2, 6) === '61FE') cands.push(resp21FE.substring(48, 54));
  if (resp2180 && resp2180.substring(2, 6) === '6180') cands.push(resp2180.substring(20, 30), resp2180.substring(6, 16));
  for (const h of cands) {
    if (!/^[0-9A-F]+$/i.test(h) || /^F+$/i.test(h)) continue;
    const n = parseInt(h, 16);
    return { hex: h.toUpperCase(), v2: DCM35V2_CALS.has(n) };
  }
  return null;
}

// Klimatizačná jednotka (automatická klíma): KWP na CAN 76D → 66D, bloky BEZ prípony 8001.
// Pozície ako pri motore (reťazec "LL" + payload). Neoverené na aute.
const CLIM = {
  header: '76D', response: '66D',
  params: [
    { id: 'blow',   cmd: '21C0', s: 6,  e: 10, f: 0.1, o: -40, unit: '°C', label: 'Vyfukovaný vzduch (vodič)' },
    { id: 'evap',   cmd: '21C0', s: 22, e: 26, f: 0.1, o: -40, unit: '°C', label: 'Teplota výparníka' },
    { id: 'sun',    cmd: '21C0', s: 30, e: 34, f: 0.5, o: 0,   unit: '%',  label: 'Slnečný snímač' },
    { id: 'vent',   cmd: '21C0', s: 46, e: 48, f: 1,   o: 0,   unit: '%',  label: 'Požadovaná ventilácia' },
    { id: 'recirc', cmd: '21C1', s: 6,  e: 8,  f: 1,   o: 0,   unit: '%',  label: 'Klapka recirkulácie' },
    { id: 'distr',  cmd: '21C1', s: 8,  e: 10, f: 1,   o: 0,   unit: '%',  label: 'Rozdeľovač vzduchu' },
    { id: 'mix',    cmd: '21C1', s: 12, e: 14, f: 1,   o: 0,   unit: '%',  label: 'Zmiešavacia klapka (vodič)' },
  ],
};
