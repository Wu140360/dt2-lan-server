'use strict';
// Loads the game's cloud logic (runtime/server.js, taken from the H5 build) inside a VM,
// one instance per account. The client talks to us with the same JSON commands it used to
// answer locally, so quests, missions, crafting and the hideout keep working unchanged -
// only the storage moved from the browser's localStorage to data/saves/<account>.json.
//
// runtime/ only needs server.js + data/cloud/*.json, so the backend is independent from the
// game package: the package is uploaded later and served at /play/<id>/.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { webcrypto } = require('crypto');
const { DATA, ensure } = require('./store');

const RUNTIME_DIR = process.env.DT2_RUNTIME_DIR || path.join(__dirname, '..', 'runtime');
const SHIM_FILE = path.join(RUNTIME_DIR, 'server.js');
const IDLE_MS = 30 * 60 * 1000;

if (!fs.existsSync(SHIM_FILE)) {
  console.error('[shim] runtime/server.js not found under ' + RUNTIME_DIR);
  process.exit(1);
}
const shimCode = fs.readFileSync(SHIM_FILE, 'utf8');

// ---- Shared chat store (MadTalk) -------------------------------------------
// Chat has to be the same for every player, so it lives in a file next to the saves,
// not in a per-account sandbox.
const CHAT_DIR = path.join(DATA, 'chat');
function chatPath(room) {
  return path.join(CHAT_DIR, String(room || 'dt2').replace(/[^A-Za-z0-9_-]/g, '_') + '.json');
}
// Retention policy, editable from the admin console (data/chat/config.json).
const CHAT_CONFIG = path.join(CHAT_DIR, 'config.json');
const CHAT_DEFAULTS = { maxCount: 200, maxDays: 7, pageSize: 20 };

function chatConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(CHAT_CONFIG, 'utf8')) || {};
    return { ...CHAT_DEFAULTS, ...raw };
  } catch (e) { return { ...CHAT_DEFAULTS }; }
}
function chatConfigSave(patch) {
  const next = { ...chatConfig(), ...(patch || {}) };
  next.maxCount = Math.max(1, Math.min(5000, parseInt(next.maxCount, 10) || CHAT_DEFAULTS.maxCount));
  next.maxDays = Math.max(0, Math.min(3650, parseInt(next.maxDays, 10) || 0));   // 0 = 不限
  next.pageSize = Math.max(1, Math.min(200, parseInt(next.pageSize, 10) || CHAT_DEFAULTS.pageSize));
  ensure(CHAT_DIR);
  fs.writeFileSync(CHAT_CONFIG, JSON.stringify(next, null, 2));
  return next;
}

// Message dates are stamped as UTC "yyyy-MM-dd HH:mm:ss".
function chatStamp(msg) {
  const t = Date.parse(String((msg && msg.date) || '').replace(' ', 'T') + 'Z');
  return isNaN(t) ? 0 : t;
}
function chatTrim(list) {
  const cfg = chatConfig();
  let out = list;
  if (cfg.maxDays > 0) {
    const cut = Date.now() - cfg.maxDays * 86400000;
    out = out.filter((m) => chatStamp(m) >= cut);
  }
  if (out.length > cfg.maxCount) out = out.slice(-cfg.maxCount);
  return out;
}

function chatRead(room) {
  try { return chatTrim(JSON.parse(fs.readFileSync(chatPath(room), 'utf8')) || []); } catch (e) { return []; }
}
function chatAppend(room, msg) {
  ensure(CHAT_DIR);
  const list = chatRead(room);
  list.push(msg);
  const trimmed = chatTrim(list);
  fs.writeFileSync(chatPath(room), JSON.stringify(trimmed));
  return trimmed.length;
}

// Parsed once, injected into every sandbox so the shim never has to wait for it.
let econCache = null;
function economy() {
  if (econCache) return econCache;
  try {
    econCache = JSON.parse(fs.readFileSync(path.join(RUNTIME_DIR, 'data', 'cloud', 'hideout_economy.json'), 'utf8'));
  } catch (e) {
    console.error('[shim] hideout_economy.json missing', e.message);
    econCache = {};
  }
  return econCache;
}
const STORE_KEY = 'dt2_offline_server_v1';   // key game/server.js uses in localStorage
const CODES = path.join(DATA, 'codes.json');
const ROUTE_LOG = path.join(DATA, 'route.log');

// data/cloud/*.json is read once and shared between accounts (same string instances).
const fileCache = new Map();
function localFetch(url) {
  const clean = String(url).split('?')[0].replace(/^\/+/, '');
  const full = path.join(RUNTIME_DIR, clean);
  if (fileCache.has(full)) {
    const text = fileCache.get(full);
    return Promise.resolve({ ok: true, status: 200, text: async () => text, json: async () => JSON.parse(text) });
  }
  try {
    const text = fs.readFileSync(full, 'utf8');
    fileCache.set(full, text);
    return Promise.resolve({ ok: true, status: 200, text: async () => text, json: async () => JSON.parse(text) });
  } catch (e) {
    return Promise.reject(e);
  }
}

function savePath(account) { return path.join(DATA, 'saves', account + '.json'); }

function createInstance(account) {
  const file = savePath(account);
  let store = {};
  try { store = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch (e) { store = {}; }

  let timer = null;
  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    ensure(path.dirname(file));
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(store));
    fs.renameSync(tmp, file);
  }
  function schedule() {
    if (timer) return;
    timer = setTimeout(flush, 400);
  }

  const localStorage = {
    getItem(key) {
      return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null;
    },
    setItem(key, value) { store[key] = String(value); schedule(); },
    removeItem(key) { delete store[key]; schedule(); },
  };

  const sandbox = {
    console,
    setTimeout, clearTimeout, setInterval, clearInterval,
    URL, URLSearchParams, TextEncoder, TextDecoder,
    crypto: webcrypto,
    localStorage,
    location: { search: '' },
    addEventListener() {}, removeEventListener() {},
    fetch: localFetch,
    DT2Net: { log() {} },
    __RealGetRandomValues: webcrypto.getRandomValues.bind(webcrypto),
    __dt2Econ: economy(),
    __dt2Chat: { read: chatRead, append: chatAppend, config: chatConfig },
    __dt2TzOffset: process.env.DT2_TZ_OFFSET || '8',
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(shimCode, sandbox, { filename: 'game/server.js' });
  if (!sandbox.DT2Offline) throw new Error('game/server.js did not expose DT2Offline');

  return { api: sandbox.DT2Offline, flush, store, location: sandbox.location, sandbox, lastUsed: Date.now() };
}

const instances = new Map();

// 当前账号是不是在关卡里（面板/触屏操控要靠它区分"战斗"和"关卡外"）
function inMission(account) {
  const inst = instances.get(account);
  if (!inst || !inst.sandbox) return false;
  try {
    const c = inst.sandbox.DT2Cheat;
    return !!(c && typeof c.inMission === 'function' && c.inMission());
  } catch (e) { return false; }
}


function instanceFor(account) {
  let inst = instances.get(account);
  if (!inst) {
    inst = createInstance(account);
    instances.set(account, inst);
  }
  inst.lastUsed = Date.now();
  return inst;
}

// Free memory for accounts nobody touched for a while.
setInterval(() => {
  const now = Date.now();
  for (const [account, inst] of instances) {
    if (now - inst.lastUsed > IDLE_MS) {
      try { inst.flush(); } catch (e) { console.error('[shim] flush failed', account, e.message); }
      instances.delete(account);
    }
  }
}, 5 * 60 * 1000).unref();

function flushAll() {
  for (const [, inst] of instances) {
    try { inst.flush(); } catch (e) { console.error('[shim] flush failed', e.message); }
  }
}

function bindToNewest(db, forced) {
  if (db.sessions[forced]) return;
  const pks = Object.keys(db.users || {});
  if (!pks.length) return;
  let newest = pks[0];
  for (const pk of pks) {
    if (String(db.users[pk].created || '') >= String(db.users[newest].created || '')) newest = pk;
  }
  db.sessions[forced] = newest;
}

// The client asks "which user belongs to Facebook id X?" first and creates one when the
// answer is empty. Doing that here - before the request is routed - keeps the client on the
// much simpler "linked user -> authenticate" path, which is the one that works.
function ensureLinked(inst, db, uid, key) {
  if (!uid) return;
  key = key || 'FacebookID';
  db.links = db.links || {};
  if (db.links[key] && db.links[key][uid]) return;

  const pks = Object.keys(db.users || {});
  if (!pks.length) {
    inst.api.route({
      url: 'https://api.madfingergames.com/api/',
      host: 'api.madfingergames.com',
      method: 'POST',
      query: new URLSearchParams(),
      text: '',
      json: { cmd: 'createUser', userid: 'fb' + uid, pw: '', nickname: 'Survivor', data: 'Normal', param: '', param2: 'true' },
    });
  }
  const all = Object.keys(db.users || {});
  if (!all.length) return;
  let newest = all[0];
  for (const pk of all) {
    if (String(db.users[pk].created || '') >= String(db.users[newest].created || '')) newest = pk;
  }
  db.links[key] = db.links[key] || {};
  db.links[key][uid] = newest;
  db.links.Facebook = db.links.Facebook || {};
  db.links.Facebook[uid] = newest;
}

// ---- Redeem codes: data/codes.json, hot-reloaded on change -------------------
let codesCache = null;
let codesMtime = 0;
function readCodes() {
  try {
    const st = fs.statSync(CODES);
    if (st.mtimeMs !== codesMtime) {
      codesCache = JSON.parse(fs.readFileSync(CODES, 'utf8')) || {};
      codesMtime = st.mtimeMs;
    }
  } catch (e) {
    if (!codesCache) codesCache = {};
  }
  return codesCache;
}
function writeCodes(codes) {
  ensure(path.dirname(CODES));
  fs.writeFileSync(CODES, JSON.stringify(codes, null, 2));
  codesCache = codes;
  codesMtime = 0;
}

// ---- Ring buffer of the last production/transactions calls, for the admin debug view ----
const recent = [];
function noteRecent(account, payload, res) {
  const j = payload && payload.json;
  if (!j || !/^(production|trans|storage)/.test(String(j.cmd || ''))) return;
  let code = null, desc = null;
  try {
    const b = JSON.parse(String(res.body));
    code = b.httpResult && b.httpResult.code;
    desc = b.httpResult && b.httpResult.desc;
  } catch (e) {}
  recent.push({ t: new Date().toISOString(), account, cmd: j.cmd, param: j.param, param2: j.param2, data: j.data, code, desc });
  if (recent.length > 400) recent.shift();
}

// ---- One line per distinct url+status, so nothing the client asks for stays invisible ----
const routeSeen = new Set();
function noteRoute(account, req, res) {
  const key = (res.status || 0) + ' ' + (req.host || '') + ' ' + String(req.url || '').split('?')[0];
  if (routeSeen.has(key)) return;
  routeSeen.add(key);
  try { fs.appendFileSync(ROUTE_LOG, new Date().toISOString() + ' ' + account + ' ' + key + '\n'); } catch (e) {}
}

// The client sends the command it already decrypted: { url, host, method, json }.
// server.js's route() only needs host/url/method/json, so nothing else has to travel.
function route(account, payload) {
  const inst = instanceFor(account);
  const db = inst.api.db();
  const forced = 'lan-' + account;
  const json = payload && payload.json;

  // The game checks location.search for ?skiptutorial when it creates the account.
  if (payload && typeof payload.search === 'string') inst.location.search = payload.search;

  // Pre-link the account so the client never has to create one itself.
  if (json && typeof json === 'object' && json.cmd === 'getLinkedUsers' && json.data) {
    ensureLinked(inst, db, String(json.data), json.param);
  }

  // Bind the account to a user before routing as well: the client's first calls after
  // createUser (link / authenticate) already expect a valid session.
  bindToNewest(db, forced);
  if (json && typeof json === 'object') {
    const original = json.sid;
    if (!db.sessions[forced] && original && db.sessions[original]) db.sessions[forced] = db.sessions[original];
    json.sid = forced;
    json.__acct = account;              // 登录本服的账号，聊天记录据此归属
  }

  inst.sandbox.__dt2Codes = readCodes();

  const req = {
    url: (payload && payload.url) || '',
    host: (payload && payload.host) || '',
    method: (payload && payload.method) || 'POST',
    json: json || null,
    query: new URLSearchParams(payload && payload.query ? payload.query : []),
    text: '',
  };
  const res = inst.api.route(req) || { status: 404, body: '' };

  // Second chance: createUser may have just added the user.
  bindToNewest(db, forced);

  noteRecent(account, payload, res);
  noteRoute(account, req, res);

  return { status: res.status || 200, body: res.body == null ? '' : String(res.body) };
}

// Save management -------------------------------------------------------------
function readSave(account) {
  try { return fs.readFileSync(savePath(account), 'utf8'); } catch (e) { return null; }
}

function writeSave(account, text) {
  const inst = instances.get(account);
  if (inst) { inst.flush(); instances.delete(account); }
  ensure(path.dirname(savePath(account)));
  const tmp = savePath(account) + '.tmp';
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, savePath(account));
}

function resetSave(account) {
  const inst = instances.get(account);
  if (inst) { inst.flush(); instances.delete(account); }
  try { fs.unlinkSync(savePath(account)); } catch (e) {}
}

function stats(account) {
  const text = readSave(account);
  if (!text) return { exists: false, bytes: 0 };
  let summary = {};
  try {
    // Saved exactly like the browser did it: { "<localStorage key>": "<db json>" }
    const wrapped = JSON.parse(text);
    const inner = wrapped[STORE_KEY] || '{}';
    const db = JSON.parse(inner);
    const users = db.users || {};
    const pk = Object.keys(users)[0];
    const u = pk ? users[pk] : null;
    if (u) {
      const d = (u.user && u.user.Data) || {}, ud = d.UserData || {};
      summary = {
        money: d.Money, gold: d.Gold,
        xp: ud.PlayerExperience || 0,
        nickname: (u.fields && u.fields.NickName) || u.nickname || '',
        level: parseInt((u.fields && u.fields.PlayerRank) || 0, 10) || 0,
      };
    }
  } catch (e) {}
  return { exists: true, bytes: Buffer.byteLength(text), ...summary };
}

// Admin action: credit gold to the newest user of that account's save.
function addGold(account, amount) {
  const inst = instanceFor(account);
  const db = inst.api.db();
  const pks = Object.keys(db.users || {});
  if (!pks.length) return { ok: false, error: '该账号还没有存档（先登录一次游戏）' };
  let newest = pks[0];
  for (const pk of pks) {
    if (String(db.users[pk].created || '') >= String(db.users[newest].created || '')) newest = pk;
  }
  const u = db.users[newest];
  u.user.Data = u.user.Data || {};
  const add = Math.max(0, Math.floor(Number(amount) || 0));
  u.user.Data.Gold = (u.user.Data.Gold || 0) + add;
  // The shim keeps its own debounced save; write the serialised db into its store and flush,
  // otherwise the on-disk copy would still hold the old balance.
  inst.store[STORE_KEY] = JSON.stringify(db);
  inst.flush();
  return { ok: true, user: u.username, gold: u.user.Data.Gold, money: u.user.Data.Money || 0 };
}

// ---- Admin helpers ---------------------------------------------------------
// Mutating a save without booting the sandbox: read the wrapped store, hand the player
// record to the callback, write it back.
function mutateSave(account, fn) {
  const text = readSave(account);
  if (!text) return { error: '没有存档' };
  let wrapped, db;
  try {
    wrapped = JSON.parse(text);
    db = JSON.parse(wrapped[STORE_KEY] || '{}');
  } catch (e) { return { error: '存档损坏' }; }
  const pks = Object.keys(db.users || {});
  if (!pks.length) return { error: '存档里没有角色' };
  const pk = pks.find((k) => (db.users[k].username || '') === account) || pks[pks.length - 1];
  const u = db.users[pk];
  const out = fn(u, db) || {};
  if (out.error) return out;
  wrapped[STORE_KEY] = JSON.stringify(db);
  writeSave(account, JSON.stringify(wrapped));
  return out;
}

function chatList(room) { return chatRead(room); }
function chatClear(room) {
  const file = chatPath(room);
  try { fs.unlinkSync(file); } catch (e) {}
  return true;
}

let chatAlways = false;
function trace(on) {
  if (on === undefined) return !!process.env.DT2_VERBOSE || chatAlways;
  chatAlways = !!on;
  return chatAlways;
}

function logTail(file, n) {
  const p = path.join(DATA, file === 'route' ? 'route.log' : 'client.log');
  try {
    const lines = String(fs.readFileSync(p, 'utf8')).trim().split(/\r?\n/);
    return lines.slice(-Math.max(1, Math.min(500, n || 80)));
  } catch (e) { return []; }
}

module.exports = { instances, route, addGold, readCodes, writeCodes, readSave, writeSave, resetSave, stats,
  recent, flushAll, RUNTIME_DIR, DATA, mutateSave, chatList, chatClear, trace, logTail,
  chatConfig, chatConfigSave, inMission };
