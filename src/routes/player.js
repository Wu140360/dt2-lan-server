'use strict';
// Player API: register, login, logout, profile, save download/upload, reset.
const accounts = require('../accounts');
const packages = require('../packages');
const shim = require('../shim');
const { reply, readJson, readBody, cors, tokenOf } = require('../http-util');
const { player } = require('../guards');

async function handlePlayer(req, res, url) {
  const p = url.pathname;
  if (!p.startsWith('/api/')) return false;

  if (p === '/api/register' || p === '/api/login') {
    const body = await readJson(req);
    if (!body) return reply(res, 400, { error: '请求格式错误' }, req);
    const out = p === '/api/register' ? accounts.register(body.user, body.pass) : null;
    if (out && out.error) return reply(res, 400, out, req);
    const login = accounts.login(body.user, body.pass);
    if (login.error) return reply(res, 400, login, req);
    return reply(res, 200, login, req);
  }

  if (p === '/api/logout') {
    accounts.logout(tokenOf(req));
    return reply(res, 200, { ok: true }, req);
  }

  // Mounted packages for the player entry page (no admin token needed).
  if (p === '/api/packages' && req.method === 'GET') {
    return reply(res, 200, {
      packages: packages.list().filter((x) => x.mounted)
        .map((x) => ({ id: x.id, name: x.name, uploaded: x.uploaded })),
    }, req);
  }

  if (p === '/api/me') {
    const user = player(req, res); if (!user) return true;
    return reply(res, 200, { ...accounts.publicUser(user), save: shim.stats(user) }, req);
  }

  if (p === '/api/save') {
    const user = player(req, res); if (!user) return true;
    if (req.method === 'GET') {
      cors(res, req);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="dt2-save-' + user + '.json"',
        'Cache-Control': 'no-store',
      });
      res.end(shim.readSave(user) || '{}');
      return true;
    }
    const raw = (await readBody(req, 32 * 1024 * 1024)).toString('utf8');
    try { JSON.parse(raw); } catch (e) { return reply(res, 400, { error: '存档不是合法 JSON' }, req); }
    shim.writeSave(user, raw);
    return reply(res, 200, { ok: true, save: shim.stats(user) }, req);
  }

  if (p === '/api/reset') {
    const user = player(req, res); if (!user) return true;
    shim.resetSave(user);
    return reply(res, 200, { ok: true }, req);
  }

  return false;
}

module.exports = { handlePlayer };
