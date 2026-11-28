'use strict';
// HTTP server: player API + admin web UI + uploaded game packages.
//
//   GET  /                     落地页：已挂载的游戏包列表
//   GET  /admin                管理后台（仅 admin 角色）
//   GET  /play/<id>/...        已挂载的游戏包（H5 包里的 game_files/ 作为站点根）
//
//   POST /api/register|login|logout     玩家账号
//   GET  /api/me | /api/save            玩家自己的存档
//   POST /api/save | /api/reset
//   POST /api/route                     客户端命令转发
//
//   POST /api/admin/login               {user, pass}
//   GET  /api/admin/overview            玩家列表 + 包列表 + 磁盘
//   POST /api/admin/gold                {user, amount}
//   POST /api/admin/player/reset        {user}
//   GET  /api/admin/player/save?user=
//   POST /api/admin/packages            原始 zip 包体，头 X-Package-Name
//   POST /api/admin/packages/mount|unmount  {id}
//   DELETE /api/admin/packages?id=
const http = require('http');
const fs = require('fs');
const path = require('path');
const accounts = require('./accounts');
const shim = require('./shim');
const packages = require('./packages');

const PORT = Number(process.argv[2] || process.env.DT2_PORT || 8650);
const HOST = process.env.DT2_HOST || '0.0.0.0';
const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.data': 'application/octet-stream',
  '.mem': 'application/octet-stream', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.map': 'application/json',
};

function cors(res, req) {
  const origin = req && req.headers.origin;
  res.setHeader('Access-Control-Allow-Origin', origin || '*');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-DT2-Token, X-Package-Name');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function json(res, code, body, req) {
  if (req) cors(res, req);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function html(res, text) {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(text);
}

function readBody(req, limit = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  try { return JSON.parse(buf.toString('utf8')); } catch (e) { return null; }
}

function tokenOf(req) {
  const h = req.headers['x-dt2-token'];
  if (h) return String(h);
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
  return m ? m[1] : '';
}

function player(req, res) {
  const user = accounts.verify(tokenOf(req));
  if (!user) { json(res, 401, { error: '未登录或登录已过期' }, req); return null; }
  return user;
}

function admin(req, res) {
  const user = accounts.verifyAdmin(tokenOf(req));
  if (!user) { json(res, 403, { error: '需要管理员登录' }, req); return null; }
  return user;
}

function serveFile(req, res, file, extraHeaders) {
  let st;
  try { st = fs.statSync(file); } catch (e) { return false; }
  if (!st.isFile()) return false;
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': 'no-cache',
    ...(extraHeaders || {}),
  });
  if (req.method === 'HEAD') { res.end(); return true; }
  fs.createReadStream(file).pipe(res);
  return true;
}

const LANDING = (pkgs) => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>Dead Trigger 2 · 本地服务器</title>
<style>body{margin:0;min-height:100vh;background:radial-gradient(circle at 50% 25%,#1b1d1f,#07080a 70%);
color:#e7e2d3;font:14px/1.7 "Microsoft YaHei",system-ui,sans-serif;display:flex;align-items:center;justify-content:center;padding:40px}
.card{width:min(560px,100%);background:linear-gradient(180deg,rgba(24,26,28,.98),rgba(10,11,12,.98));
border:1px solid rgba(214,178,92,.45);border-radius:6px;padding:28px 30px}
h1{margin:0 0 6px;font-size:20px;letter-spacing:2px;color:#e6c97e}.sub{color:#8d949a;font-size:12px;margin-bottom:20px}
a.game{display:flex;justify-content:space-between;align-items:center;padding:12px 14px;margin-bottom:10px;border-radius:4px;
border:1px solid rgba(255,255,255,.12);background:rgba(255,255,255,.04);color:#e9dfc6;text-decoration:none}
a.game:hover{background:rgba(214,178,92,.16)}.meta{color:#8d949a;font-size:12px}
.foot{margin-top:18px;font-size:12px;color:#6f767c}.foot a{color:#c8a24a}</style></head><body><div class="card">
<h1>DEAD TRIGGER 2</h1><div class="sub">本地服务器 · 选择一个已挂载的游戏包进入</div>
${pkgs.length ? pkgs.map((p) => `<a class="game" href="/play/${p.id}/"><span>${p.name}</span>
<span class="meta">${new Date(p.uploaded).toLocaleString()}</span></a>`).join('')
    : '<div class="sub">还没有挂载游戏包，请到管理后台上传。</div>'}
<div class="foot"><a href="/admin">管理后台</a></div></div></body></html>`;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  const p = url.pathname;

  try {
    if (req.method === 'OPTIONS') { cors(res, req); res.writeHead(204); res.end(); return; }

    // ---------------------------------------------------------------- admin UI
    if (p === '/admin' || p === '/admin/') {
      return serveFile(req, res, path.join(PUBLIC, 'admin.html')) || json(res, 404, { error: 'admin ui missing' }, req);
    }

    // ---------------------------------------------------------------- game packages
    if (p === '/' || p === '/index.html') {
      return html(res, LANDING(packages.list().filter((x) => x.mounted)));
    }
    if (p.startsWith('/play/')) {
      const [, , id, ...rest] = p.split('/');
      const file = packages.resolve(id, rest.join('/') || 'index.html');
      if (!file) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('package not mounted'); return; }
      if (serveFile(req, res, file)) return;
      res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found');
      return;
    }

    // ---------------------------------------------------------------- API
    if (p.startsWith('/api/')) {
      if (p === '/api/register' || p === '/api/login') {
        const body = await readJson(req);
        if (!body) return json(res, 400, { error: '请求格式错误' }, req);
        if (p === '/api/register') {
          const out = accounts.register(body.user, body.pass);
          if (out.error) return json(res, 400, out, req);
          return json(res, 200, accounts.login(body.user, body.pass), req);
        }
        const out = accounts.login(body.user, body.pass);
        if (out.error) return json(res, 400, out, req);
        return json(res, 200, out, req);
      }

      if (p === '/api/admin/login') {
        const body = await readJson(req);
        if (!body) return json(res, 400, { error: '请求格式错误' }, req);
        const out = accounts.login(body.user, body.pass, 'admin');
        if (out.error) return json(res, 401, out, req);
        return json(res, 200, out, req);
      }

      if (p === '/api/logout') {
        accounts.logout(tokenOf(req));
        return json(res, 200, { ok: true }, req);
      }

      if (p === '/api/me') {
        const user = player(req, res); if (!user) return;
        return json(res, 200, { ...accounts.publicUser(user), save: shim.stats(user) }, req);
      }

      if (p === '/api/save') {
        const user = player(req, res); if (!user) return;
        if (req.method === 'GET') {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Content-Disposition', 'attachment; filename="dt2-save-' + user + '.json"');
          res.setHeader('Cache-Control', 'no-store');
          cors(res, req);
          res.writeHead(200);
          res.end(shim.readSave(user) || '{}');
          return;
        }
        const raw = (await readBody(req, 32 * 1024 * 1024)).toString('utf8');
        try { JSON.parse(raw); } catch (e) { return json(res, 400, { error: '存档不是合法 JSON' }, req); }
        shim.writeSave(user, raw);
        return json(res, 200, { ok: true, save: shim.stats(user) }, req);
      }

      if (p === '/api/reset') {
        const user = player(req, res); if (!user) return;
        shim.resetSave(user);
        return json(res, 200, { ok: true }, req);
      }

      if (p === '/api/route') {
        const user = player(req, res); if (!user) return;
        const body = await readJson(req);
        if (!body) return json(res, 400, { status: 400, body: '{"httpResult":{"code":400}}' }, req);
        const out = shim.route(user, body);
        if (process.env.DT2_VERBOSE) {
          const cmd = body.json && body.json.cmd;
          console.log('[route] ' + user + ' ' + (cmd || body.url) + ' -> ' + out.status);
        }
        return json(res, 200, out, req);
      }

      // ------------------------------------------------------------ admin API
      if (p === '/api/admin/impersonate' && req.method === 'POST') {
        if (!admin(req, res)) return;
        const body = await readJson(req);
        if (!body || !body.user) return json(res, 400, { error: '缺少账号' }, req);
        const out = accounts.issueToken(accounts.normalize(body.user));
        if (!out) return json(res, 404, { error: '账号不存在' }, req);
        return json(res, 200, out, req);
      }

      if (p === '/api/admin/debug/requests') {
        if (!admin(req, res)) return;
        const n = Math.min(200, parseInt(url.searchParams.get('n'), 10) || 40);
        return json(res, 200, { requests: shim.recent.slice(-n) }, req);
      }

      if (p === '/api/admin/overview') {
        if (!admin(req, res)) return;
        const list = accounts.listPlayers().map((u) => ({ ...u, save: shim.stats(u.user) }));
        return json(res, 200, { players: list, packages: packages.list() }, req);
      }

      if (p === '/api/admin/gold') {
        if (!admin(req, res)) return;
        const body = await readJson(req);
        if (!body || !body.user) return json(res, 400, { error: '缺少账号' }, req);
        if (!accounts.publicUser(body.user)) return json(res, 404, { error: '账号不存在' }, req);
        const out = shim.addGold(body.user, body.amount);
        console.log('[admin] gold +' + body.amount + ' -> ' + body.user + ' => ' + JSON.stringify(out));
        return json(res, out.ok ? 200 : 400, out, req);
      }

      if (p === '/api/admin/player/reset') {
        if (!admin(req, res)) return;
        const body = await readJson(req);
        if (!body || !body.user) return json(res, 400, { error: '缺少账号' }, req);
        shim.resetSave(body.user);
        return json(res, 200, { ok: true }, req);
      }

      if (p === '/api/admin/player/save') {
        if (!admin(req, res)) return;
        const who = url.searchParams.get('user') || '';
        const text = shim.readSave(who);
        if (!text) return json(res, 404, { error: '没有存档' }, req);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(text);
        return;
      }

      if (p === '/api/admin/codes') {
        if (!admin(req, res)) return;
        if (req.method === 'GET') return json(res, 200, { codes: shim.readCodes() }, req);
        if (req.method === 'DELETE') {
          const code = String(url.searchParams.get('code') || '').toUpperCase();
          const codes = shim.readCodes();
          delete codes[code];
          shim.writeCodes(codes);
          return json(res, 200, { ok: true }, req);
        }
        const body = await readJson(req);
        if (!body || !body.code) return json(res, 400, { error: '缺少兑换码' }, req);
        const code = String(body.code).trim().toUpperCase();
        if (!/^[A-Z0-9_-]{3,24}$/.test(code)) return json(res, 400, { error: '码只能包含字母数字下划线短横线（3-24 位）' }, req);
        const codes = shim.readCodes();
        codes[code] = {
          gold: Math.max(0, parseInt(body.gold, 10) || 0),
          money: Math.max(0, parseInt(body.money, 10) || 0),
          once: body.once !== false,
          items: Array.isArray(body.items) ? body.items.filter((x) => x && x.id) : [],
        };
        shim.writeCodes(codes);
        return json(res, 200, { ok: true, code, def: codes[code] }, req);
      }

      if (p === '/api/admin/packages' && req.method === 'POST') {
        if (!admin(req, res)) return;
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
          return json(res, 200, { ok: true, package: pkg }, req);
        } catch (e) {
          fs.unlink(zipPath, () => {});
          console.error('[admin] package failed', e.message);
          return json(res, 400, { error: e.message }, req);
        }
      }

      if (p === '/api/admin/packages/mount' || p === '/api/admin/packages/unmount') {
        if (!admin(req, res)) return;
        const body = await readJson(req);
        if (!body || !body.id) return json(res, 400, { error: '缺少 id' }, req);
        const pkg = packages.setMounted(body.id, p.endsWith('mount'));
        if (!pkg) return json(res, 404, { error: '包不存在' }, req);
        return json(res, 200, { ok: true, package: pkg }, req);
      }

      if (p === '/api/admin/packages' && req.method === 'DELETE') {
        if (!admin(req, res)) return;
        const id = url.searchParams.get('id') || '';
        if (!packages.get(id)) return json(res, 404, { error: '包不存在' }, req);
        packages.remove(id);
        return json(res, 200, { ok: true }, req);
      }

      return json(res, 404, { error: 'unknown api' }, req);
    }

    // ---------------------------------------------------------------- misc
    if (p === '/account') return serveFile(req, res, path.join(PUBLIC, 'account.html'));
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404');
  } catch (e) {
    console.error('[http]', e);
    if (!res.headersSent) json(res, 500, { error: 'internal error' }, req); else res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log('DT2 LAN server');
  console.log('  runtime  : ' + shim.RUNTIME_DIR);
  console.log('  listen   : http://' + (HOST === '0.0.0.0' ? '127.0.0.1' : HOST) + ':' + PORT + '/');
  console.log('  admin    : http://127.0.0.1:' + PORT + '/admin');
});

process.on('SIGINT', () => { try { shim.flushAll(); } catch (e) {} process.exit(0); });
process.on('SIGTERM', () => { try { shim.flushAll(); } catch (e) {} process.exit(0); });
