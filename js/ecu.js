// Parametre riadiacej jednotky Delphi DCM3.5 (PSA 2.0 HDi DW10C), varianta "DCM35v2".
// Adresy a prepočty zistené z FAPlite + overiť na aute.
// Index s/e = pozícia v hex reťazci "LL" + odpoveď (LL = dĺžka v bajtoch, potom "61C9...").
// Hodnota = hex(s..e) * f + o
const ECU = {
  name: 'Delphi DCM3.5 (DCM35v2)',
  header: '6A8',       // požiadavka na motor
  response: '688',     // odpoveď z motora
  blocks: ['21C9', '21CA', '21CB', '21CC', '21CD'],
  params: [
    // --- FAP / DPF ---
    { id: 'soot',   g: 'fap', cmd: '21CB', s: 28, e: 30, f: 1, o: 0, unit: '%',  label: 'Zanesenie FAP (sadze)', note: 'NEOVERENÉ – len z tabuľky DCM35 v1', max: 100 },
    { id: 'fapKm',  g: 'fap', cmd: '21CB', s: 74, e: 80, f: 1, o: 0, unit: 'km', label: 'Najazdené s FAP (od výmeny/vyčistenia)' }, // overené: 8104→8504 km (aug–sep 2026)
    { id: 'fapLife',g: 'fap', cmd: '21CB', s: 30, e: 36, f: 1, o: 0, unit: 'km', label: 'FAP – odhad zostávajúcej životnosti' }, // overené: ~212–215 tis. km
    { id: 'addNow', g: 'fap', cmd: '21CB', s: 44, e: 48, f: 1, o: 0, unit: 'mL', label: 'Aditívum v nádržke' }, // overené: 1266 → 1262 mL
    { id: 'addCap', g: 'fap', cmd: '21CB', s: 40, e: 44, f: 1, o: 0, unit: 'mL', label: 'Objem nádržky aditíva' }, // overené: 1350 mL
    // --- motor ---
    { id: 'rpm',    g: 'eng', cmd: '21C9', s: 6,  e: 10, f: 1,    o: 0,   unit: 'ot/min', label: 'Otáčky', max: 5000 },
    { id: 'speed',  g: 'eng', cmd: '21C9', s: 10, e: 12, f: 1,    o: 0,   unit: 'km/h', label: 'Rýchlosť', max: 200 },
    { id: 'pedal',  g: 'eng', cmd: '21C9', s: 12, e: 14, f: 1,    o: 0,   unit: '%',    label: 'Plynový pedál', max: 100 },
    { id: 'coolant',g: 'eng', cmd: '21CD', s: 12, e: 14, f: 1,    o: -50, unit: '°C',   label: 'Chladiaca kvapalina', max: 120 },
    { id: 'boost',  g: 'eng', cmd: '21CA', s: 22, e: 26, f: 1,    o: 0,   unit: 'mbar', label: 'Plniaci tlak (turbo)', max: 2800 },
    { id: 'atmo',   g: 'eng', cmd: '21CA', s: 26, e: 30, f: 1,    o: 0,   unit: 'mbar', label: 'Atmosférický tlak' },
    { id: 'egrReq', g: 'eng', cmd: '21CA', s: 46, e: 48, f: 1,    o: 0,   unit: '%',    label: 'EGR – požadovaná', max: 100 },
    { id: 'egrPos', g: 'eng', cmd: '21CA', s: 48, e: 50, f: 1,    o: 0,   unit: '%',    label: 'EGR – skutočná', max: 100 },
    { id: 'load',   g: 'eng', cmd: 'OBD',  s: 0,  e: 0,  f: 1,    o: 0,   unit: '%',    label: 'Zaťaženie motora (OBD2)' },
    { id: 'iat',    g: 'eng', cmd: 'OBD',  s: 0,  e: 0,  f: 1,    o: 0,   unit: '°C',   label: 'Teplota nasávaného vzduchu (OBD2)' },
    { id: 'maf',    g: 'eng', cmd: 'OBD',  s: 0,  e: 0,  f: 0.01, o: 0,   unit: 'g/s',  label: 'Prietok vzduchu (OBD2)' },
    { id: 'gear',   g: 'eng', cmd: '21CC', s: 25, e: 26, f: 1,    o: 0,   unit: '',     label: 'Zaradený prevodový stupeň' }, // z FAPlite DCM35v2, overiť
    { id: 'inj1',   g: 'eng', cmd: '21C9', s: 70, e: 74, f: 0.01, o: 0,   unit: 'ms',   label: 'Vstrek – valec 1' },
    // --- ostatné ---
    { id: 'batt',   g: 'oth', cmd: '21CC', s: 36, e: 38, f: 0.1,  o: 0,   unit: 'V',    label: 'Napätie batérie' },
    { id: 'fan',    g: 'oth', cmd: '21CD', s: 16, e: 18, f: 1,    o: 0,   unit: '%',    label: 'Ventilátor chladiča' },
    { id: 'ac',     g: 'oth', cmd: '21CD', s: 24, e: 28, f: 0.1,  o: 0,   unit: 'bar',  label: 'Tlak klimatizácie' },
    { id: 'oil',    g: 'oth', cmd: '21CD', s: 28, e: 30, f: 1,    o: 0,   unit: '',     label: 'Olej (stav, surová hodnota)' },
    { id: 'deposit',g: 'oth', cmd: '21CB', s: 48, e: 52, f: 1,    o: 0,   unit: 'g',    label: 'Kandidát: usadeniny vo FAP (z inej PSA jednotky)' },
    { id: 'pedals', g: 'oth', cmd: '21CC', s: 13, e: 14, f: 1,    o: 0,   unit: '',     label: 'Spojka/brzda (bity)' },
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
    payload = payload.substring(0, len * 2);
  } else {
    payload = lines.filter(l => /^[0-9A-F]+$/i.test(l)).join('');
  }
  payload = payload.toUpperCase();
  if (!payload) return { ok: false, err: joined };
  const ll = (payload.length / 2 & 255).toString(16).toUpperCase().padStart(2, '0');
  return { ok: true, payload, resp: ll + payload, negative: payload.startsWith('7F') };
}
