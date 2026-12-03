'use strict';
// Game bridge: the WebGL client posts {url, host, method, json}; the sandbox answers.
const fs = require('fs');
const path = require('path');
const shim = require('../shim');
const { DATA } = require('../store');
const { reply, readJson } = require('../http-util');
const { player } = require('../guards');

async function handleGame(req, res, url) {
  const p = url.pathname;

  if (p === '/api/route') {
    const user = player(req, res); if (!user) return true;
    const body = await readJson(req);
    if (!body) return reply(res, 400, { status: 400, body: '{"httpResult":{"code":400}}' }, req);
    const out = shim.route(user, body);
    if (shim.trace()) {
      const cmd = body.json && body.json.cmd;
      console.log('[route] ' + user + ' ' + (cmd || body.url) + ' -> ' + out.status);
    }
    return reply(res, 200, out, req);
  }

  // 战斗状态：触屏操控和设置面板要靠它判断"关卡内/关卡外"
  if (p === '/api/game/state' && req.method === 'GET') {
    const user = player(req, res); if (!user) return true;
    return reply(res, 200, { inMission: shim.inMission(user) }, req);
  }

  // Client-side diagnostics: the browser posts console errors here (see client/gate.js).
  if (p === '/api/client-log' && req.method === 'POST') {
    const body = await readJson(req);
    fs.appendFileSync(path.join(DATA, 'client.log'),
      new Date().toISOString() + ' ' + ((body && body.level) || '?') + ' ' +
      String((body && body.msg) || '').slice(0, 800) + '\n');
    return reply(res, 200, { ok: true }, req);
  }

  return false;
}

module.exports = { handleGame };
