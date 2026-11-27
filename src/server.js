'use strict';
// HTTP server: the game (static files) + our account/save API.
//
//   GET  /                     game (client/index.html overrides the copy in the game dir)
//   GET  /account              account page: save download/upload/reset, logout
//   POST /api/register|login   {user, pass} -> {token, user}
//   POST /api/logout
//   GET  /api/me               account summary + save stats
//   GET  /api/save             download the save JSON
//   POST /api/save             upload/replace the save JSON
//   POST /api/reset            wipe the save
//   POST /api/route            {url, host, method, json} -> {status, body}
//
// Start:  node src/server.js [port]      (env: DT2_GAME_DIR, DT2_PORT, DT2_HOST)
const http = require('http');
const fs = require('fs');
const path = require('path');
const accounts = require('./accounts');
const shim = require('./shim');

const PORT = Number(process.argv[2] || process.env.DT2_PORT || 8650);
const HOST = process.env.DT2_HOST || '0.0.0.0';
const ROOT = path.join(__dirname, '..');
const CLIENT = path.join(ROOT, 'client');
const PUBLIC = path.join(ROOT, 'public');
const GAME = shim.GAME_DIR;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.data': 'application/octet-stream',
  '.mem': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

// The H5 package may be hosted on another origin (a static host, the game platform),
// so every API answer carries permissive CORS headers; auth is a token header, not a cookie.
function cors(res, req) {
  const origin = req && req.headers.origin;
  res.setHeader('Access-Control-Allow-Origin', origin || '*');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-DT2-Token');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function json(res, code, body, req) {
  const text = JSON.stringify(body);
  if (req) cors(res, req);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(text);
}

function readBody(req, limit = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  try { return JSON.parse(buf.toString('utf8')); } catch (e) { return null; }
}

function tokenOf(req) {
  const h = req.headers['x-dt2-token'];
  if (h) return String(h);
  const a = req.headers.authorization || '';
  const m = /^Bearer\s+(.+)$/i.exec(a);
  return m ? m[1] : '';
}

function requireUser(req, res) {
  const user = accounts.verify(tokenOf(req));
  if (!user) {
    json(res, 401, { error: '未登录或登录已过期' }, req);
    return null;
  }
  return user;
}

// ---------------------------------------------------------------- static files

function pickFile(urlPath) {
  const rel = decodeURIComponent(String(urlPath || '/').split('?')[0]).replace(/^\/+/, '') || 'index.html';
  const candidates = [];
  if (rel === 'account' || rel === 'account/') candidates.push(path.join(PUBLIC, 'account.html'));
  candidates.push(path.join(CLIENT, rel));   // our patched net.js / gate.js / index.html win
  if (rel === 'account' || rel === 'account/') candidates.push(path.join(PUBLIC, 'account.html'));
  candidates.push(path.join(GAME, rel));
  for (const file of candidates) {
    try {
      const st = fs.statSync(file);
      if (st.isFile()) return file;
    } catch (e) {}
  }
  return null;
}

function serveStatic(req, res, urlPath) {
  const file = pickFile(urlPath);
  if (!file) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 ' + urlPath);
    return;
  }
  const ext = path.extname(file).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const size = fs.statSync(file).size;
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': size,
    'Cache-Control': 'no-cache',
  });
  if (req.method === 'HEAD') { res.end(); return; }
  fs.createReadStream(file).pipe(res);
}

// ---------------------------------------------------------------- API

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  const p = url.pathname;

  try {
    if (p.startsWith('/api/')) {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, X-DT2-Token' });
        res.end();
        return;
      }

      if (p === '/api/register' || p === '/api/login') {
        const body = await readJsonBody(req);
        if (!body) return json(res, 400, { error: '请求格式错误' }, req);
        const out = p === '/api/register'
          ? accounts.register(body.user, body.pass)
          : accounts.login(body.user, body.pass);
        if (out.error) return json(res, 400, { error: out.error }, req);
        if (p === '/api/register') {
          const login = accounts.login(body.user, body.pass);
          if (login.error) return json(res, 400, login, req);
          return json(res, 200, { token: login.token, user: login.user }, req);
        }
        return json(res, 200, out, req);
      }

      if (p === '/api/logout') {
        accounts.logout(tokenOf(req));
        return json(res, 200, { ok: true }, req);
      }

      if (p === '/api/debug/log') {
        const body = await readJsonBody(req);
        if (body) console.log('[client] ' + body.cmd + ' -> ' + body.status + ' (' + body.len + ' bytes)');
        return json(res, 200, { ok: true }, req);
      }

      if (p === '/api/me') {
        const user = requireUser(req, res);
        if (!user) return;
        return json(res, 200, { ...accounts.publicUser(user), save: shim.stats(user) }, req);
      }

      if (p === '/api/save') {
        const user = requireUser(req, res);
        if (!user) return;
        if (req.method === 'GET') {
          const text = shim.readSave(user) || '{}';
          cors(res, req);
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': 'attachment; filename="dt2-save-' + user + '.json"',
            'Cache-Control': 'no-store',
          });
          res.end(text);
          return;
        }
        const raw = (await readBody(req, 32 * 1024 * 1024)).toString('utf8');
        try { JSON.parse(raw); } catch (e) { return json(res, 400, { error: '存档不是合法 JSON' }, req); }
        shim.writeSave(user, raw);
        return json(res, 200, { ok: true, save: shim.stats(user) }, req);
      }

      if (p === '/api/reset') {
        const user = requireUser(req, res);
        if (!user) return;
        shim.resetSave(user);
        return json(res, 200, { ok: true }, req);
      }

      if (p === '/api/route') {
        const user = requireUser(req, res);
        if (!user) return;
        const body = await readJsonBody(req);
        if (!body) return json(res, 400, { status: 400, body: '{"httpResult":{"code":400}}' }, req);
        const out = shim.route(user, body);
        if (process.env.DT2_VERBOSE) {
          const cmd = body.json && body.json.cmd;
          console.log('[route] ' + user + ' ' + (cmd || body.url) + ' -> ' + out.status);
          if (cmd === 'batchCommand') console.log('        batch: ' + String(body.json.param || '').slice(0, 600));
          if (/^(getLinkedUsers|createUser|playerAuthenticate|playerSetId|userExists)$/.test(cmd)) {
            const j = body.json;
            console.log('        ' + cmd + ' param=' + j.param + ' param2=' + j.param2 + ' data=' + j.data +
              ' userid=' + j.userid + ' pw=' + (j.pw === null ? 'null' : typeof j.pw));
          }
        }
        return json(res, 200, out, req);
      }

      return json(res, 404, { error: 'unknown api' }, req);
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain' });
      res.end('method not allowed');
      return;
    }
    serveStatic(req, res, p);
  } catch (e) {
    console.error('[http]', e);
    if (!res.headersSent) json(res, 500, { error: 'internal error' }, req);
    else res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log('DT2 LAN server');
  console.log('  game dir : ' + GAME);
  console.log('  listen   : http://' + (HOST === '0.0.0.0' ? '127.0.0.1' : HOST) + ':' + PORT + '/');
  console.log('  account  : http://127.0.0.1:' + PORT + '/account');
});

function shutdown() {
  console.log('\n[server] flushing saves...');
  try { shim.flushAll(); } catch (e) {}
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
