'use strict';
// Player API: register / login / logout / profile / save download & upload / reset.
const accounts = require('../accounts');
const shim = require('../shim');
const { json, readJson, readBody, cors, tokenOf } = require('../http-util');
const { player } = require('../guards');

async function handlePlayer(req, res, url) {
  const p = url.pathname;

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

  if (p === '/api/logout') {
    accounts.logout(tokenOf(req));
    return json(res, 200, { ok: true }, req);
  }

  // Mounted game packages, for the player entry page (no admin token needed).
  if (p === '/api/packages' && req.method === 'GET') {
    const packages = require('../packages');
    return json(res, 200, { packages: packages.list().filter((x) => x.mounted).map((x) => ({ id: x.id, name: x.name, uploaded: x.uploaded })) }, req);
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

  return false;
}

module.exports = { handlePlayer };
