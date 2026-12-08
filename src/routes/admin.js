'use strict';
// Admin API: login, players, save tools, packages, redeem codes and the debug console.
const fs = require('fs');
const path = require('path');
const accounts = require('../accounts');
const shim = require('../shim');
const packages = require('../packages');
const { reply, readJson } = require('../http-util');
const { DATA } = require('../store');
const { admin } = require('../guards');

async function handleAdmin(req, res, url) {
  const p = url.pathname;
  if (!p.startsWith('/api/admin/')) return false;

  // ---- auth ---------------------------------------------------------------
  if (p === '/api/admin/login') {
    const body = await readJson(req);
    if (!body) return reply(res, 400, { error: '请求格式错误' }, req);
    const out = accounts.login(body.user, body.pass, 'admin');
    if (out.error) return reply(res, 401, out, req);
    return reply(res, 200, out, req);
  }

  if (p === '/api/admin/impersonate' && req.method === 'POST') {
    if (!admin(req, res)) return true;
    const body = await readJson(req);
    if (!body || !body.user) return reply(res, 400, { error: '缺少账号' }, req);
    const out = accounts.issueToken(accounts.normalize(body.user));
    if (!out) return reply(res, 404, { error: '账号不存在' }, req);
    return reply(res, 200, out, req);
  }

  // ---- overview -----------------------------------------------------------
  if (p === '/api/admin/overview') {
    if (!admin(req, res)) return true;
    const list = accounts.listPlayers().map((u) => ({ ...u, save: shim.stats(u.user) }));
    return reply(res, 200, { players: list, packages: packages.list() }, req);
  }

  if (p === '/api/admin/gold') {
    if (!admin(req, res)) return true;
    const body = await readJson(req);
    if (!body || !body.user) return reply(res, 400, { error: '缺少账号' }, req);
    if (!accounts.publicUser(body.user)) return reply(res, 404, { error: '账号不存在' }, req);
    const out = shim.addGold(body.user, body.amount);
    return reply(res, out.ok ? 200 : 400, out, req);
  }

  if (p === '/api/admin/player/reset') {
    if (!admin(req, res)) return true;
    const body = await readJson(req);
    if (!body || !body.user) return reply(res, 400, { error: '缺少账号' }, req);
    shim.resetSave(body.user);
    return reply(res, 200, { ok: true }, req);
  }

  if (p === '/api/admin/player/save') {
    if (!admin(req, res)) return true;
    const who = url.searchParams.get('user') || '';
    const text = shim.readSave(who);
    if (!text) return reply(res, 404, { error: '没有存档' }, req);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(text);
    return true;
  }

  // ---- debug: items & stations -------------------------------------------
  if (p === '/api/admin/player/give' && req.method === 'POST') {
    if (!admin(req, res)) return true;
    const b = await readJson(req);
    if (!b || !b.user || !b.item) return reply(res, 400, { error: '需要 user 和 item' }, req);
    const out = shim.mutateSave(b.user, (u) => {
      const items = u.user.Storage.Items;
      const id = String(b.item);
      const rank = Math.max(1, parseInt(b.rank, 10) || 1);
      const count = Math.max(0, parseInt(b.count, 10) || 1);
      const existing = items.filter((i) => i.ItemID === id)[0];
      if (existing) {
        existing.Count = (existing.Count || 0) + count;
        existing.Rank = Math.max(existing.Rank || 1, rank);
      } else {
        const rec = { ItemID: id, Count: count, Rank: rank, Location: b.location || 'Inventory' };
        if (b.endTime) rec.EndTime = b.endTime;
        items.push(rec);
      }
      return { ok: true, item: id, count, rank };
    });
    return reply(res, out.error ? 400 : 200, out, req);
  }

  if (p === '/api/admin/player/station' && req.method === 'POST') {
    if (!admin(req, res)) return true;
    const b = await readJson(req);
    if (!b || !b.user || !b.station) return reply(res, 400, { error: '需要 user 和 station' }, req);
    const out = shim.mutateSave(b.user, (u) => {
      const name = /^Hideout\.NPC\./.test(b.station) ? b.station : 'Hideout.NPC.' + b.station;
      const rank = Math.max(1, Math.min(50, parseInt(b.rank, 10) || 1));
      const h = u.user.Hideout = u.user.Hideout || {};
      h[name] = h[name] || { RankInfo: {} };
      h[name].RankInfo = h[name].RankInfo || {};
      h[name].RankInfo.Rank = rank;
      h[name].RankInfo.UpgradeStart = '01/01/0001 00:00:00';
      return { ok: true, station: name, rank };
    });
    return reply(res, out.error ? 400 : 200, out, req);
  }

  // ---- debug: chat --------------------------------------------------------
  if (p === '/api/admin/chat/config') {
    if (!admin(req, res)) return true;
    if (req.method === 'GET') return reply(res, 200, shim.chatConfig(), req);
    const b = await readJson(req);
    return reply(res, 200, shim.chatConfigSave(b || {}), req);
  }

  if (p === '/api/admin/chat') {
    if (!admin(req, res)) return true;
    const room = url.searchParams.get('room') || 'dt2';
    if (req.method === 'GET') return reply(res, 200, { room, messages: shim.chatList(room) }, req);
    if (req.method === 'DELETE') { shim.chatClear(room); return reply(res, 200, { ok: true, room }, req); }
    return reply(res, 400, { error: '不支持的请求' }, req);
  }

  // ---- debug: logs & trace ------------------------------------------------
  if (p === '/api/admin/logs') {
    if (!admin(req, res)) return true;
    const file = url.searchParams.get('file') === 'route' ? 'route' : 'client';
    const n = parseInt(url.searchParams.get('n'), 10) || 80;
    return reply(res, 200, { file, lines: shim.logTail(file, n) }, req);
  }

  if (p === '/api/admin/trace' && req.method === 'POST') {
    if (!admin(req, res)) return true;
    const b = await readJson(req);
    return reply(res, 200, { trace: shim.trace(b && b.on) }, req);
  }

  if (p === '/api/admin/debug/requests') {
    if (!admin(req, res)) return true;
    const n = Math.min(200, parseInt(url.searchParams.get('n'), 10) || 40);
    return reply(res, 200, { requests: shim.recent.slice(-n) }, req);
  }

  // ---- redeem codes -------------------------------------------------------
  // ---- 竞技场成绩（调试用）----
  if (p === '/api/admin/arena' && req.method === 'GET') {
    if (!admin(req, res)) return true;
    let rows = [];
    try { rows = JSON.parse(fs.readFileSync(path.join(DATA, 'arena.json'), 'utf8')) || []; } catch (e) { rows = []; }
    // 每个账号只返回最好一局，和玩家面板保持一致
    const best = new Map();
    rows.forEach((r) => {
      const c = best.get(r.user);
      if (!c || r.score > c.score || (r.score === c.score && r.time < c.time)) best.set(r.user, r);
    });
    return reply(res, 200, {
      total: rows.length,
      rows: Array.from(best.values()).map((r) => ({
        user: r.user, mission: r.mission, at: r.at, result: r.result,
        score: r.score, kills: r.kills, waves: r.waves, time: r.time,
      })).sort((a, b) => (b.score - a.score) || (a.time - b.time)),
    }, req);
  }
  if (p === '/api/admin/arena' && req.method === 'DELETE') {
    if (!admin(req, res)) return true;
    const who = url.searchParams.get('user');
    let rows = [];
    try { rows = JSON.parse(fs.readFileSync(path.join(DATA, 'arena.json'), 'utf8')) || []; } catch (e) { rows = []; }
    const kept = who ? rows.filter((r) => r.user !== who) : [];
    fs.writeFileSync(path.join(DATA, 'arena.json'), JSON.stringify(kept));
    return reply(res, 200, { ok: true, removed: rows.length - kept.length, kept: kept.length }, req);
  }

  if (p === '/api/admin/codes') {
    if (!admin(req, res)) return true;
    if (req.method === 'GET') return reply(res, 200, { codes: shim.readCodes() }, req);
    if (req.method === 'DELETE') {
      const code = String(url.searchParams.get('code') || '').toUpperCase();
      const codes = shim.readCodes();
      delete codes[code];
      shim.writeCodes(codes);
      return reply(res, 200, { ok: true }, req);
    }
    const body = await readJson(req);
    if (!body || !body.code) return reply(res, 400, { error: '缺少兑换码' }, req);
    const code = String(body.code).trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,24}$/.test(code)) return reply(res, 400, { error: '码只能包含字母数字下划线短横线（3-24 位）' }, req);
    const codes = shim.readCodes();
    codes[code] = {
      gold: Math.max(0, parseInt(body.gold, 10) || 0),
      money: Math.max(0, parseInt(body.money, 10) || 0),
      once: body.once !== false,
      items: Array.isArray(body.items) ? body.items.filter((x) => x && x.id) : [],
    };
    shim.writeCodes(codes);
    return reply(res, 200, { ok: true, code, def: codes[code] }, req);
  }

  // ---- packages -----------------------------------------------------------
  if (p === '/api/admin/packages' && req.method === 'POST') {
    if (!admin(req, res)) return true;
    const rawName = decodeURIComponent(req.headers['x-package-name'] || 'package.zip');
    const id = packages.slug(path.basename(rawName, path.extname(rawName)));
    const tmp = path.join(packages.DIR, '_tmp');
    fs.mkdirSync(tmp, { recursive: true });
    const zipPath = path.join(tmp, id + '.zip');
    const started = Date.now();
    await new Promise((resolve, reject) => {
      const out = fs.createWriteStream(zipPath);
      let size = 0;
      req.on('data', (c) => { size += c.length; if (size > 2 * 1024 * 1024 * 1024) req.destroy(new Error('too large')); });
      req.pipe(out);
      out.on('finish', resolve);
      out.on('error', reject);
      req.on('error', reject);
    });
    console.log('[admin] package upload ' + rawName + ' ' + (fs.statSync(zipPath).size / 1048576).toFixed(1) + ' MB');
    try {
      const pkg = await packages.install(id, rawName, zipPath);
      fs.unlink(zipPath, () => {});
      console.log('[admin] package installed ' + pkg.id + ' in ' + ((Date.now() - started) / 1000).toFixed(1) + 's');
      return reply(res, 200, { ok: true, package: pkg }, req);
    } catch (e) {
      fs.unlink(zipPath, () => {});
      console.error('[admin] package failed', e.message);
      return reply(res, 400, { error: e.message }, req);
    }
  }

  if (p === '/api/admin/packages/mount' || p === '/api/admin/packages/unmount') {
    if (!admin(req, res)) return true;
    const body = await readJson(req);
    if (!body || !body.id) return reply(res, 400, { error: '缺少 id' }, req);
    // 注意：'unmount' 也以 'mount' 结尾，直接 endsWith('mount') 会把卸载当成挂载
    const pkg = packages.setMounted(body.id, !p.endsWith('/unmount'));
    if (!pkg) return reply(res, 404, { error: '包不存在' }, req);
    return reply(res, 200, { ok: true, package: pkg }, req);
  }

  if (p === '/api/admin/packages' && req.method === 'DELETE') {
    if (!admin(req, res)) return true;
    const id = url.searchParams.get('id') || '';
    if (!packages.get(id)) return reply(res, 404, { error: '包不存在' }, req);
    packages.remove(id);
    return reply(res, 200, { ok: true }, req);
  }

  return reply(res, 404, { error: 'unknown admin api' }, req);
}

module.exports = { handleAdmin };
