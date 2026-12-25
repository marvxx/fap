// Komunikácia s ELM327 adaptérom cez Bluetooth Low Energy (Web Bluetooth).
// Vgate iCar Pro BLE a podobné adaptéry používajú jednu z týchto služieb.
const BLE_SERVICES = [
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2', // Vgate iCar Pro BLE
  '0000fff0-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '000018f0-0000-1000-8000-00805f9b34fb',
  '0000beef-0000-1000-8000-00805f9b34fb',
];

class Elm {
  constructor(log) {
    this.log = log || (() => {});
    this.buf = '';
    this.waiter = null;
    this.queue = Promise.resolve();
    this.device = null;
    this.demo = false;
  }

  get supported() { return !!(navigator.bluetooth && navigator.bluetooth.requestDevice); }

  // Adaptér, ktorému už používateľ dal povolenie (Chrome: navigator.bluetooth.getDevices). null = nevieme bez kliknutia.
  async knownDevice() {
    if (this.device) return this.device; // vybraný v tomto otvorení stránky – netreba nové povolenie (iPhone/Bluefy)
    if (!navigator.bluetooth || !navigator.bluetooth.getDevices) return null;
    let list = [];
    try { list = await navigator.bluetooth.getDevices(); } catch { return null; }
    const id = localStorage.getItem('fapDevId');
    return list.find(d => d.id === id) || list.find(d => /vlink|vgate|obd|elm/i.test(d.name || '')) || list[0] || null;
  }

  async connect(dev) {
    let d = dev;
    if (!d) {
      // Bez povolenia na pamätanie (Bluefy) treba výber – zúžime ho na OBD adaptéry, aby stačilo jedno klepnutie.
      const saved = localStorage.getItem('fapDevName');
      const filters = [{ namePrefix: 'IOS-Vlink' }, { namePrefix: 'vLink' }, { namePrefix: 'V-LINK' }, { namePrefix: 'Vgate' }, { namePrefix: 'OBD' }, { namePrefix: 'ELM' }, { namePrefix: 'Android-Vlink' }];
      if (saved && !filters.some(f => saved.startsWith(f.namePrefix))) filters.unshift({ name: saved });
      d = await navigator.bluetooth.requestDevice(this.pickAll ? { acceptAllDevices: true, optionalServices: BLE_SERVICES } : { filters, optionalServices: BLE_SERVICES });
      this.pickAll = false;
    }
    if (d !== this.device) { this.device = d; d.addEventListener('gattserverdisconnected', () => this.onDisconnect && this.onDisconnect()); }
    try { localStorage.setItem('fapDevId', d.id); if (d.name) localStorage.setItem('fapDevName', d.name); } catch {}
    let guard; // poistka sa po pripojení musí zrušiť, inak by o 12 s odpojila fungujúce spojenie
    const giveUp = new Promise((_, rej) => { guard = setTimeout(() => { try { d.gatt.disconnect(); } catch {} rej(new Error('adaptér sa neozval')); }, 12000); });
    let server; try { server = await Promise.race([d.gatt.connect(), giveUp]); } finally { clearTimeout(guard); }
    this.late = false;
    let notify = null, write = null;
    for (const uuid of BLE_SERVICES) {
      let svc;
      try { svc = await server.getPrimaryService(uuid); } catch { continue; }
      const chars = await svc.getCharacteristics();
      for (const c of chars) {
        if (!notify && (c.properties.notify || c.properties.indicate)) notify = c;
        if (!write && (c.properties.write || c.properties.writeWithoutResponse)) write = c;
      }
      if (notify && write) { this.log(`BLE služba ${uuid.substring(0, 8)}`); break; }
      notify = write = null;
    }
    if (!notify || !write) throw new Error('Adaptér nemá známu BLE službu. Je to BLE verzia Vgate?');
    if (this.notifyChar && this._onNotify) try { this.notifyChar.removeEventListener('characteristicvaluechanged', this._onNotify); } catch {}
    this.notifyChar = notify; this.writeChar = write;
    this._onNotify = e => this.onData(new TextDecoder().decode(e.target.value));
    await notify.startNotifications();
    notify.addEventListener('characteristicvaluechanged', this._onNotify);
    return this.device.name || 'adaptér';
  }

  disconnect() { try { this.device && this.device.gatt.disconnect(); } catch {} }

  onData(txt) {
    this.buf += txt;
    if (this.buf.includes('>') && this.waiter) {
      const out = this.buf; this.buf = '';
      const w = this.waiter; this.waiter = null; w(out);
    }
  }

  async writeRaw(str) {
    const bytes = new TextEncoder().encode(str);
    for (let i = 0; i < bytes.length; i += 20) {
      const chunk = bytes.slice(i, i + 20);
      if (this.writeChar.properties.writeWithoutResponse) await this.writeChar.writeValueWithoutResponse(chunk);
      else await this.writeChar.writeValue(chunk);
    }
  }

  // Pošle príkaz a počká na odpoveď (znak '>'). Príkazy idú v poradí jeden po druhom.
  send(cmd, timeout = 3000) {
    const job = this.queue.then(() => this.demo ? demoReply(cmd) : this._drain().then(() => this._send(cmd, timeout)));
    this.queue = job.catch(() => {});
    return job;
  }

  // Po vypršaní času môže odpoveď ešte prísť a priradila by sa k ďalšiemu príkazu. Medzera rozpracovaný príkaz
  // v ELM327 preruší (vráti '>'), v pokoji ju adaptér ignoruje.
  _drain() {
    if (!this.late) return Promise.resolve();
    this.late = false;
    if (this.buf.includes('>')) { this.buf = ''; return Promise.resolve(); }
    return new Promise(res => {
      const t = setTimeout(() => { this.waiter = null; res(); }, 600);
      this.waiter = () => { clearTimeout(t); res(); };
      this.writeRaw(' ').catch(() => { clearTimeout(t); this.waiter = null; res(); });
    });
  }

  _send(cmd, timeout) {
    return new Promise((resolve) => {
      this.buf = '';
      const t = setTimeout(() => { this.waiter = null; this.late = true; resolve('TIMEOUT'); }, timeout);
      this.waiter = (out) => { clearTimeout(t); resolve(out.replace(/>/g, '').trim()); };
      this.writeRaw(cmd + '\r').catch(e => { clearTimeout(t); this.waiter = null; resolve('ERROR ' + e.message); });
    });
  }
}

// ---------- Ukážkový režim (bez auta) ----------
const demoState = { t0: Date.now(), fapKm: 8504, soot: 38 };
function hx(v, bytes) { v = Math.max(0, Math.round(v)); return v.toString(16).toUpperCase().padStart(bytes * 2, '0').slice(-bytes * 2); }
function demoReply(cmd) {
  return new Promise(res => setTimeout(() => res(demoBuild(cmd)), 60 + Math.random() * 60));
}
function demoBuild(cmd) {
  cmd = cmd.toUpperCase().replace(/^(21[0-9A-F]{2})8001$/, '$1');
  if (cmd.startsWith('AT')) return cmd === 'ATZ' ? 'ELM327 v2.3' : cmd === 'ATRV' ? '14.1V' : 'OK';
  const s = (Date.now() - demoState.t0) / 1000;
  const rpm = 1600 + 700 * Math.sin(s / 7) + 200 * Math.sin(s / 1.3);
  const speed = 70 + 25 * Math.sin(s / 11);
  const coolant = Math.min(90, 40 + s * 0.8);
  // rámec s n bajtmi dát (bez 61 xx), naplnený nulami
  const frame = (id, n, put) => {
    const d = new Array(n).fill('00');
    put((i, hex) => { for (let k = 0; k < hex.length / 2; k++) d[i + k] = hex.substr(k * 2, 2); });
    const p = '61' + id + d.join('');
    if (p.length / 2 <= 7) return p;
    let out = (p.length / 2).toString(16).toUpperCase().padStart(3, '0') + '\r';
    out += '0:' + p.substr(0, 12) + '\r';
    let rest = p.substr(12), n2 = 1;
    while (rest.length) { out += (n2 % 16).toString(16).toUpperCase() + ':' + rest.substr(0, 14) + '\r'; rest = rest.substr(14); n2++; }
    return out.trim();
  };
  // index v "LL61CBdd..." -> bajt dát: (index-6)/2
  const at = idx => (idx - 6) / 2;
  if (cmd === '21FE') return frame('FE', 24, put => put(0, '0101'));
  if (cmd === '21C9') return frame('C9', 36, put => { put(at(26), hx(900, 2)); put(at(34), hx(140 + 40 * Math.sin(s / 7), 2)); put(at(30), hx(880 + 20 * Math.sin(s), 2)); put(at(62), hx(85, 1)); put(at(74), hx(46, 2)); put(at(78), hx(44, 2)); put(at(82), hx(45, 2)); put(at(6), hx(rpm, 2)); put(at(10), hx(speed, 1)); put(at(12), hx(25 + 15 * Math.sin(s / 3), 1)); put(at(70), hx(45 + 10 * Math.sin(s), 2)); });
  if (cmd === '21CA') return frame('CA', 44, put => { put(at(18), hx(1000 + rpm * 0.45 + 60, 2)); put(at(78), hx(500, 2)); put(at(82), hx(470, 2)); put(at(22), hx(1000 + rpm * 0.45, 2)); put(at(26), hx(985, 2)); put(at(46), hx(30, 1)); put(at(48), hx(28, 1)); });
  if (cmd === '21CB') {
    demoState.fapKm += 0.02; demoState.soot = Math.min(99, 38 + (demoState.fapKm - 8504) * 0.08);
    const rg = s % 90 > 60, temp = rg ? 590 + 20 * Math.sin(s) : 220 + 80 * Math.sin(s / 9);
    return frame('CB', 38, put => { put(at(24), hx(rg ? 2400 : 3100, 2)); put(at(36), hx(rpm / 80, 2)); put(at(48), hx(31, 2)); put(at(56), hx(temp, 2)); put(at(60), hx(rg ? 0x0C : 0, 1)); put(at(62), hx(412, 2)); put(at(66), hx(436, 2)); put(at(28), hx(5, 1)); put(at(30), hx(214600, 3)); put(at(40), hx(1350, 2)); put(at(44), hx(1262, 2)); put(at(74), hx(demoState.fapKm, 3)); });
  }
  if (cmd === '21CC') return frame('CC', 18, put => { put(at(24), hx(speed > 0 ? Math.min(6, 1 + Math.floor(speed / 25)) : 0, 1)); put(at(36), hx(141, 1)); });
  if (cmd === '21CD') return frame('CD', 14, put => { put(at(12), hx(coolant + 50, 1)); put(at(16), hx(coolant > 85 ? 40 : 0, 1)); put(at(24), hx(120, 2)); put(at(28), hx(3, 1)); put(at(30), hx(coolant + 45, 1)); });
  { const m = cmd.match(/^30([0-9A-F]{2})(00|01|11)$/); if (m) {
    if (m[2] === '00') { demoState.act = Date.now(); return '70' + m[1]; }
    if (m[2] === '11') return '70' + m[1] + '11';
    return '70' + m[1] + (Date.now() - (demoState.act || 0) < 3000 ? '01' : '0200');
  } }
  if (cmd === '21C0') { const ev = 2 + 6 * Math.abs(Math.sin(s / 25)); return frame('C0', 22, put => { put(at(6), hx((ev + 6 + 40) * 10, 2)); put(at(22), hx((ev + 40) * 10, 2)); put(at(30), hx(80, 2)); put(at(46), hx(45, 1)); }); }
  if (cmd === '21C1') return frame('C1', 6, put => { put(at(6), hx(0, 1)); put(at(8), hx(30, 1)); put(at(12), hx(20, 1)); });
  if (cmd === '14FF00') { demoState.cleared = true; return '54FF00'; }
  if (cmd === '17FF00' && !demoState.cleared) return '5702047007047108';
  if (cmd === '17FF00') return '57 00'.replace(' ', '');
  if (cmd === '3E00') return '7E00';
  if (cmd === '0100') return '41 00 98 3B 80 13';
  if (cmd === '0120') return '41 20 80 01 80 00';
  if (cmd === '012C') return '41 2C 4D';
  if (cmd === '010C') return '410C' + hx(rpm * 4, 2);
  if (cmd === '010D') return '410D' + hx(speed, 1);
  if (cmd === '0105') return '4105' + hx(coolant + 40, 1);
  if (/^21[0-9A-F]{2}$/.test(cmd)) { const id = parseInt(cmd.substr(2), 16); return id >= 0xC0 && id < 0xD8 ? frame(cmd.substr(2), 12, put => put(0, hx(id + Math.random() * 3, 1))) : '7F2112'; }
  return 'NO DATA';
}
