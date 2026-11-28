'use strict';
// Bootstrap: HTTP server, route dispatch, shutdown hooks.
//
//   src/http-util.js        helpers (cors/json/body/static)
//   src/guards.js           player / admin token guards
//   src/routes/pages.js     /, /account, /admin, /play/<pkg>/...
//   src/routes/player.js    register, login, me, save, reset
//   src/routes/game.js      /api/route (game bridge), /api/client-log
//   src/routes/admin.js     /api/admin/* incl. debug console endpoints
//   src/shim.js             sandbox instances, saves, chat store, admin helpers
//
// runtime/server.js is generated from runtime/parts/*.js by `npm run build`.
const http = require('http');
const shim = require('./shim');
const { json } = require('./http-util');
const { handlePages } = require('./routes/pages');
const { handlePlayer } = require('./routes/player');
const { handleGame } = require('./routes/game');
const { handleAdmin } = require('./routes/admin');

const PORT = Number(process.argv[2] || process.env.DT2_PORT || 8650);
const HOST = process.env.DT2_HOST || '0.0.0.0';

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  try {
    if (req.method === 'OPTIONS') {
      require('./http-util').cors(res, req);
      res.writeHead(204);
      res.end();
      return;
    }
    if (url.pathname.startsWith('/api/admin/')) {
      if (await handleAdmin(req, res, url)) return;
    } else if (url.pathname.startsWith('/api/')) {
      if (await handleGame(req, res, url)) return;
      if (await handlePlayer(req, res, url)) return;
      return json(res, 404, { error: 'unknown api' }, req);
    }
    if (handlePages(req, res, url)) return;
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
  console.log('  player   : http://' + (HOST === '0.0.0.0' ? '127.0.0.1' : HOST) + ':' + PORT + '/');
  console.log('  admin    : http://' + (HOST === '0.0.0.0' ? '127.0.0.1' : HOST) + ':' + PORT + '/admin');
});

process.on('SIGINT', () => { try { shim.flushAll(); } catch (e) {} process.exit(0); });
process.on('SIGTERM', () => { try { shim.flushAll(); } catch (e) {} process.exit(0); });
