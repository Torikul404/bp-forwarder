'use strict';
// ---- শুরুতেই: ক্র্যাশ ধরা ও লগ জমানো (ইঞ্জিন কেন চালু হয়নি সেটা অ্যাপের "লগ" এ দেখা যাবে) ----
const EARLY = [];
function log(m) {
  const line = new Date().toISOString().substr(11, 8) + ' ' + m;
  EARLY.push(line); if (EARLY.length > 60) EARLY.shift();
  try { console.log(line); } catch (e) {}
}
process.on('uncaughtException', e => log('uncaught: ' + (e && (e.stack || e.message) || e)));
process.on('unhandledRejection', e => log('unhandled: ' + (e && (e.stack || e.message) || e)));
log('Node ' + process.version + ' চালু হয়েছে');
// BP Forwarder — অ্যাপের ভেতরে চলা Node.js ব্যাকএন্ড
// ফিডে (Firestore) নতুন অর্ডার/সম্পন্ন অর্ডার এলে WhatsApp গ্রুপে পাঠায়।
// UI ও এই প্রোগ্রাম কথা বলে http://127.0.0.1:8787 দিয়ে।
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const FB = require('./fbconfig.json');

const PORT = 8787;
const POLL_MS = 15000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- স্থায়ী ফোল্ডার ----------
// মোবাইল Node এ os.homedir() এরর দিতে পারে — তাই প্রতিটা নিরাপদে ডাকা হয়
const safe = f => { try { return f(); } catch (e) { return ''; } };
function pickBase() {
  const c = [process.env.DATADIR, process.env.HOME, safe(() => os.homedir()), process.env.TMPDIR, safe(() => os.tmpdir())].filter(Boolean);
  for (const x of c) {
    try { const d = path.join(x, 'bp-fwd'); fs.mkdirSync(d, { recursive: true }); fs.accessSync(d, fs.constants.W_OK); return d; } catch (e) {}
  }
  return null;
}
const BASE = pickBase();
const CFG_FILE = BASE && path.join(BASE, 'config.json');
const STATE_FILE = BASE && path.join(BASE, 'state.json');
const AUTH_DIR = path.join(BASE || process.env.TMPDIR || safe(() => os.tmpdir()) || '/data/local/tmp', 'auth');
log('ডেটা ফোল্ডার: ' + (BASE || '(নেই!)'));
const readJson = (f, d) => { try { return Object.assign({}, d, JSON.parse(fs.readFileSync(f, 'utf8'))); } catch (e) { return d; } };
const writeJson = (f, o) => { if (!f) return; try { fs.writeFileSync(f, JSON.stringify(o)); } catch (e) { log('সেভ হয়নি: ' + e.message); } };

// ---------- স্ট্যাটাস ও লগ ----------
const S = { wa: 'শুরু হচ্ছে', pairing: '', group: '', groups: [], feed: 'শুরু হচ্ছে', queue: 0, sent: 0, last: '', base: BASE || '(সেভ হবে না!)', log: EARLY };

let cfg = readJson(CFG_FILE, { email: '', password: '', phone: '', group: '', link: '', tplNew: '', tplDone: '', tplFund: '', hide: 'Auto-forward\nProvider:', kinds: 'new,done,fund' });
let state = readJson(STATE_FILE, { lastTs: 0, sent: [] });
if (!state.lastTs) { state.lastTs = Date.now(); writeJson(STATE_FILE, state); }
const kinds = () => String(cfg.kinds || 'new,done').split(',').map(s => s.trim()).filter(Boolean);
const digits = s => String(s || '').replace(/\D/g, '');
const inviteCode = s => { s = String(s || '').trim(); const m = s.match(/chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9_-]{10,})/i) || s.match(/^([A-Za-z0-9_-]{16,})$/); return m ? m[1] : ''; };

// ---------- Firebase (REST) ----------
let idTok = '', refTok = '', tokExp = 0;
async function jpost(url, body, headers) {
  const r = await fetch(url, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {}), body: JSON.stringify(body) });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch (e) { j = { raw: t }; }
  if (!r.ok) { const msg = (j && j.error && (j.error.message || j.error)) || ('HTTP ' + r.status); throw new Error(String(msg)); }
  return j;
}
async function signIn() {
  const r = await jpost('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + FB.apiKey, { email: cfg.email, password: cfg.password, returnSecureToken: true });
  idTok = r.idToken; refTok = r.refreshToken; tokExp = Date.now() + (Number(r.expiresIn) - 120) * 1000;
}
async function refreshTok() {
  const r = await fetch('https://securetoken.googleapis.com/v1/token?key=' + FB.apiKey, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(refTok) });
  const j = await r.json();
  if (!j.id_token) throw new Error('refresh ব্যর্থ');
  idTok = j.id_token; refTok = j.refresh_token; tokExp = Date.now() + (Number(j.expires_in) - 120) * 1000;
}
async function ensureTok() {
  if (!idTok) return signIn();
  if (Date.now() > tokExp) { try { await refreshTok(); } catch (e) { await signIn(); } }
}
async function queryFeed() {
  const body = { structuredQuery: {
    from: [{ collectionId: 'feed' }],
    where: { fieldFilter: { field: { fieldPath: 'ts' }, op: 'GREATER_THAN', value: { timestampValue: new Date(state.lastTs).toISOString() } } },
    orderBy: [{ field: { fieldPath: 'ts' }, direction: 'ASCENDING' }],
    limit: 50
  } };
  const arr = await jpost('https://firestore.googleapis.com/v1/projects/' + FB.projectId + '/databases/(default)/documents:runQuery', body, { Authorization: 'Bearer ' + idTok });
  return (Array.isArray(arr) ? arr : []).filter(x => x && x.document).map(x => {
    const f = x.document.fields || {};
    return { id: x.document.name.split('/').pop(), text: f.text && f.text.stringValue || '', kind: f.kind && f.kind.stringValue || '', ts: f.ts && f.ts.timestampValue ? Date.parse(f.ts.timestampValue) : Date.now() };
  });
}

// ---------- ম্যাসেজ পরিষ্কার ও ধরন চেনা ----------
// hide: প্রতি লাইনে একটা শব্দ; যে লাইনে শব্দটা থাকবে সেই লাইন গ্রুপে যাবে না
function clean(text) {
  const words = String(cfg.hide == null ? '' : cfg.hide).split('\n').map(s => s.trim().toLowerCase()).filter(Boolean);
  let lines = String(text || '').replace(/\r/g, '').split('\n');
  if (words.length) lines = lines.filter(l => !words.some(w => l.toLowerCase().includes(w)));
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
// ফিডের লেখার প্রথম লাইন দেখে ধরন: fund / done / new (না মিললে ফিডের নিজের kind)
function classify(d) {
  const first = String(d.text || '').split('\n').map(s => s.trim()).find(Boolean) || '';
  if (/ফান্ড\s*অ্যাড/.test(first)) return 'fund';
  if (/অর্ডার\s*সম্পন্ন/.test(first)) return 'done';
  if (/অর্ডার/.test(first)) return 'new';
  return d.kind;
}

// ---------- ম্যাসেজ টেমপ্লেট ----------
// {text}=পুরো লেখা, {line1}..{line9}=নির্দিষ্ট লাইন, {kind}=new/done, {date} {time}=বাংলাদেশ সময়
function render(it) {
  const tpl = String((it.kind === 'done' ? cfg.tplDone : it.kind === 'fund' ? cfg.tplFund : cfg.tplNew) || '').replace(/\r/g, '');
  if (!tpl.trim()) return it.text;
  const lines = String(it.text || '').replace(/\r/g, '').split('\n');
  const bd = new Date((it.ts || Date.now()) + 6 * 3600 * 1000).toISOString();
  const out = tpl.replace(/\{(text|kind|date|time|line([1-9]))\}/g, (m, k, n) =>
    k === 'text' ? it.text : k === 'kind' ? it.kind : k === 'date' ? bd.substr(0, 10) : k === 'time' ? bd.substr(11, 5) : (lines[Number(n) - 1] || '').trim());
  return out.trim() || it.text;
}

// ---------- পাঠানোর লাইন ----------
const queue = [];
let sock = null, ready = false, groupJid = '', sending = false;
async function pump() {
  if (sending || !ready || !groupJid) return;
  sending = true;
  try {
    while (queue.length && ready) {
      const it = queue[0];
      try {
        await sock.sendMessage(groupJid, { text: render(it) });
        queue.shift();
        state.sent.push(it.id); if (state.sent.length > 300) state.sent = state.sent.slice(-300);
        state.lastTs = Math.max(state.lastTs, it.ts); writeJson(STATE_FILE, state);
        S.sent++; S.last = new Date().toISOString().substr(11, 8) + ' — ' + it.text.split('\n')[0].substring(0, 40);
        log('পাঠানো হয়েছে: ' + it.id);
        S.queue = queue.length;
        await sleep(2500 + Math.random() * 2500);
      } catch (e) {
        it.tries = (it.tries || 0) + 1; log('পাঠানো ব্যর্থ: ' + e.message);
        if (it.tries >= 5) { queue.shift(); log('৫ বার ব্যর্থ, বাদ দিলাম: ' + it.id); }
        S.queue = queue.length; await sleep(5000);
      }
    }
  } finally { sending = false; }
}
async function feedLoop() {
  for (;;) {
    try {
      if (!cfg.email || !cfg.password) { S.feed = 'ইমেইল ও পাসওয়ার্ড দিন'; await sleep(3000); continue; }
      await ensureTok();
      const docs = await queryFeed();
      for (const d of docs) {
        d.kind = classify(d); d.text = clean(d.text);
        if (!d.text || !kinds().includes(d.kind)) continue;
        if (state.sent.includes(d.id) || queue.some(q => q.id === d.id)) continue;
        queue.push(d);
      }
      S.queue = queue.length; S.feed = 'ঠিক আছে (' + new Date().toISOString().substr(11, 8) + ')';
      pump();
    } catch (e) { S.feed = 'সমস্যা: ' + e.message; idTok = ''; log('ফিড: ' + e.message); }
    await sleep(POLL_MS);
  }
}

// ---------- WhatsApp (Baileys) ----------
let baileys = null;
let failCount = 0; // পরপর কতবার সংযোগ ব্যর্থ — দেরি বাড়াতে
try { baileys = require('@whiskeysockets/baileys'); let bv = ''; try { bv = require('@whiskeysockets/baileys/package.json').version; } catch (e) {} log('Baileys লোড হয়েছে ' + bv); } catch (e) {
  S.wa = 'Baileys লোড হয়নি: ' + String(e.message).split('\n')[0]; log(S.wa);
  // রোগনির্ণয়: ফোনে node_modules এ কী কী আছে
  try {
    const nm = path.join(__dirname, 'node_modules');
    const top = fs.readdirSync(nm).filter(n => !n.startsWith('.'));
    log('node_modules এ ' + top.length + 'টা: ' + top.slice(0, 70).join(' '));
    const ls = path.join(nm, 'libsignal');
    log('libsignal ফোল্ডার: ' + (fs.existsSync(ls) ? 'আছে → ' + fs.readdirSync(ls).join(' ') : 'নেই'));
    const bq = path.join(nm, '@whiskeysockets');
    log('@whiskeysockets এ: ' + (fs.existsSync(bq) ? fs.readdirSync(bq).join(' ') : 'নেই'));
  } catch (e2) { log('node_modules দেখা যায়নি: ' + e2.message); }
}
// Baileys এর warn/error আমাদের "লগ" এ দেখানো হয় (আগে সব চুপ ছিল, তাই লুকানো এরর দেখা যেত না)
let lastWaLog = '';
const fmtWa = (o, m) => {
  let s = typeof o === 'string' ? o : (m || '');
  if (o && typeof o === 'object') { const e = o.err || o.error || o; const em = e && (e.message || e.msg); if (em) s += ' ' + em; const st = e && e.output && e.output.statusCode; if (st) s += ' (' + st + ')'; }
  return String(s).replace(/\s+/g, ' ').trim().slice(0, 170);
};
const waLogger = (() => {
  const l = { level: 'warn', child() { return l; }, trace() {}, debug() {}, info() {}, fatal() {},
    warn(o, m) { const t = fmtWa(o, m); if (t && t !== lastWaLog) { lastWaLog = t; log('WA warn: ' + t); } },
    error(o, m) { const t = fmtWa(o, m); if (t && t !== lastWaLog) { lastWaLog = t; log('WA error: ' + t); } } };
  return l;
})();
const silent = waLogger;
let connecting = false, genId = 0;

async function resolveGroup() {
  groupJid = ''; S.group = '';
  if (!sock || !ready) return;
  const groups = Object.values(await sock.groupFetchAllParticipating());
  S.groups = groups.map(g => g.subject);
  const code = inviteCode(cfg.link);
  if (cfg.link && !code) { S.group = 'গ্রুপ লিংকটা ঠিক নয়'; return; }
  if (code) {
    let info;
    try { info = await sock.groupGetInviteInfo(code); }
    catch (e) { S.group = 'লিংক কাজ করছে না: ' + e.message; log(S.group); return; }
    if (!groups.some(x => x.id === info.id)) {
      try { await sock.groupAcceptInvite(code); log('লিংক দিয়ে গ্রুপে ঢুকলাম: ' + info.subject); }
      catch (e) { S.group = 'গ্রুপে ঢোকা যায়নি (অ্যাডমিন অনুমোদন লাগতে পারে): ' + e.message; log(S.group); return; }
    }
    groupJid = info.id; S.group = 'ঠিক আছে: ' + info.subject; log('গ্রুপ পাওয়া গেছে (লিংক): ' + info.subject);
    return;
  }
  if (!cfg.group) { S.group = 'গ্রুপের লিংক বা নাম দিন'; return; }
  const g = groups.find(x => String(x.subject).trim().toLowerCase() === String(cfg.group).trim().toLowerCase());
  if (!g) { S.group = '"' + cfg.group + '" নামে গ্রুপ মেলেনি'; return; }
  groupJid = g.id; S.group = 'ঠিক আছে: ' + g.subject; log('গ্রুপ পাওয়া গেছে: ' + g.subject);
}

// ---------- WhatsApp Web এর বর্তমান ভার্সন (Baileys এর নিজের ফাংশনের উপর নির্ভর না করে) ----------
let waVer = null, waVerAt = 0;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
async function getText(url, headers) {
  const r = await fetch(url, { headers: Object.assign({ 'User-Agent': UA }, headers || {}), signal: AbortSignal.timeout(15000) });
  const t = await r.text(); log(url.replace(/^https:\/\//, '').slice(0, 40) + ' → HTTP ' + r.status + ', ' + t.length + ' বাইট');
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return t;
}
async function getWaVersion(force) {
  if (!force && waVer && Date.now() - waVerAt < 5 * 60 * 1000) return waVer;
  const tries = [
    async () => { const t = await getText('https://web.whatsapp.com/sw.js', { 'Sec-Fetch-Dest': 'script', 'Sec-Fetch-Mode': 'same-origin', 'Sec-Fetch-Site': 'same-origin', Accept: '*/*' }); const m = t.match(/\\?"client_revision\\?":\s*(\d+)/); if (!m) throw new Error('client_revision পাওয়া যায়নি'); return [2, 3000, +m[1]]; },
    async () => { const t = await getText('https://raw.githubusercontent.com/wppconnect-team/wa-version/main/versions.json'); const all = (t.match(/2\.3000\.(\d+)/g) || []).map(x => +x.split('.')[2]); if (!all.length) throw new Error('ভার্সন পাওয়া যায়নি'); return [2, 3000, Math.max.apply(null, all)]; }
  ];
  for (const f of tries) {
    try { const v = await f(); waVer = v; waVerAt = Date.now(); log('WA Web ভার্সন: ' + v.join('.')); return v; }
    catch (e) { log('ভার্সন আনতে ব্যর্থ: ' + e.message); }
  }
  return null;
}

async function connectWA() {
  if (!baileys || connecting) return;
  connecting = true; const my = ++genId;
  try {
    const make = baileys.default || baileys.makeWASocket;
    const { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, Browsers } = baileys;
    const { state: auth, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    let version = await getWaVersion(failCount >= 2);
    if (!version) { try { version = (await fetchLatestBaileysVersion()).version; log('বিকল্প (Baileys) ভার্সন: ' + version.join('.')); } catch (e) { log('ভার্সন আনা যায়নি (ডিফল্ট চলবে)'); } }
    sock = make(Object.assign({ auth, logger: silent, browser: Browsers.macOS('Chrome'), markOnlineOnConnect: false, syncFullHistory: false }, version ? { version } : {}));
    S.wa = 'সংযোগ হচ্ছে…';
    sock.ev.on('creds.update', saveCreds);
    // পেয়ারিং কোড: সার্ভারের pair-device সংকেত (qr ইভেন্ট) এলে একবারই চাওয়া হয়; না এলে ১০ সেকেন্ড পরে
    let asked = false;
    const askCode = async () => {
      if (asked || my !== genId || sock.authState.creds.registered) return;
      if (!cfg.phone) { S.wa = 'পেয়ারিংয়ের জন্য WhatsApp নম্বর দিন'; return; }
      asked = true;
      try { S.pairing = await sock.requestPairingCode(digits(cfg.phone)); S.phone = digits(cfg.phone); S.wa = 'পেয়ারিং কোড বসান'; log('পেয়ারিং কোড তৈরি (' + digits(cfg.phone) + ')'); }
      catch (e) { S.wa = 'কোড আনা যায়নি: ' + e.message; log(S.wa); }
    };
    if (!sock.authState.creds.registered) setTimeout(askCode, 10000);
    sock.ev.on('connection.update', async u => {
      if (my !== genId) return;
      const { connection, lastDisconnect } = u;
      if (u.qr) askCode();
      if (connection === 'open') {
        ready = true; failCount = 0; S.wa = 'সংযুক্ত'; S.pairing = ''; log('WhatsApp সংযুক্ত');
        try { await resolveGroup(); } catch (e) { log('গ্রুপ খোঁজা ব্যর্থ: ' + e.message); }
        pump();
      }
      if (connection === 'close') {
        ready = false; connecting = false; S.pairing = ''; // পুরনো (মেয়াদ-শেষ) কোড যেন দেখা না যায়
        const code = lastDisconnect && lastDisconnect.error && lastDisconnect.error.output && lastDisconnect.error.output.statusCode;
        if (code === DisconnectReason.loggedOut) {
          try { fs.rmSync(AUTH_DIR, { recursive: true, force: true }); } catch (e) {}
          S.wa = 'লগআউট হয়েছে — আবার পেয়ারিং করুন'; S.pairing = ''; log(S.wa);
          setTimeout(connectWA, 3000);
        } else if (code === DisconnectReason.restartRequired) {
          log('পেয়ারিং সম্পন্ন, পুনরায় সংযোগ (515)'); setTimeout(connectWA, 500);
        } else {
          failCount++;
          const wait = Math.min(120000, 4000 * Math.pow(2, Math.min(failCount - 1, 5)));
          S.wa = 'সংযোগ ছিন্ন (' + code + '), ' + Math.round(wait / 1000) + ' সেকেন্ড পর আবার';
          log(S.wa + (lastDisconnect && lastDisconnect.error ? ' — ' + lastDisconnect.error.message : ''));
          setTimeout(connectWA, wait);
        }
      }
    });
  } catch (e) { S.wa = 'WhatsApp ত্রুটি: ' + e.message; log(S.wa); setTimeout(connectWA, 10000); }
  finally { connecting = false; }
}
function restartWA() { genId++; ready = false; try { sock && sock.end && sock.end(undefined); } catch (e) {} connecting = false; setTimeout(connectWA, 500); }

// ---------- স্থানীয় HTTP API ----------
function json(res, o, code) { res.writeHead(code || 200, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(o)); }
function body(req, cb) { let b = ''; req.on('data', c => { b += c; if (b.length > 40000) req.destroy(); }); req.on('end', () => { try { cb(JSON.parse(b || '{}')); } catch (e) { cb({}); } }); }
http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type'); res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const u = req.url.split('?')[0];
  if (req.method === 'GET' && u === '/status') return json(res, Object.assign({ ok: true }, S));
  if (req.method === 'GET' && u === '/config') return json(res, { email: cfg.email, phone: cfg.phone, group: cfg.group, link: cfg.link || '', tplNew: cfg.tplNew || '', tplDone: cfg.tplDone || '', tplFund: cfg.tplFund || '', hide: cfg.hide == null ? '' : cfg.hide, kinds: cfg.kinds, hasPassword: !!cfg.password });
  if (req.method === 'POST' && u === '/config') return body(req, b => {
    const phoneChanged = digits(b.phone) !== digits(cfg.phone), groupChanged = String(b.group || '') !== String(cfg.group || '') || String(b.link || '') !== String(cfg.link || '');
    if (typeof b.email === 'string') cfg.email = b.email.trim();
    if (typeof b.password === 'string' && b.password) cfg.password = b.password;
    if (typeof b.phone === 'string') cfg.phone = digits(b.phone);
    if (typeof b.group === 'string') cfg.group = b.group.trim();
    if (typeof b.link === 'string') cfg.link = b.link.trim();
    if (typeof b.tplNew === 'string') cfg.tplNew = b.tplNew.slice(0, 2000);
    if (typeof b.tplDone === 'string') cfg.tplDone = b.tplDone.slice(0, 2000);
    if (typeof b.tplFund === 'string') cfg.tplFund = b.tplFund.slice(0, 2000);
    if (typeof b.hide === 'string') cfg.hide = b.hide.slice(0, 1000);
    if (typeof b.kinds === 'string') cfg.kinds = b.kinds;
    writeJson(CFG_FILE, cfg); idTok = ''; log('সেটিংস সেভ হয়েছে');
    if (phoneChanged && baileys && sock && !sock.authState.creds.registered) restartWA();
    else if (groupChanged && ready) resolveGroup().catch(() => {});
    json(res, { ok: true });
  });
  if (req.method === 'POST' && u === '/reset') {
    try { fs.rmSync(AUTH_DIR, { recursive: true, force: true }); } catch (e) {}
    S.pairing = ''; S.wa = 'রিসেট হয়েছে'; log('WhatsApp লিংক রিসেট'); restartWA(); return json(res, { ok: true });
  }
  json(res, { ok: false, error: 'not_found' }, 404);
}).on('error', e => log('সার্ভার ত্রুটি: ' + e.message)).listen(PORT, '127.0.0.1', () => log('স্থানীয় সার্ভার চালু :' + PORT + ' | ফোল্ডার: ' + S.base));

feedLoop();
connectWA();
