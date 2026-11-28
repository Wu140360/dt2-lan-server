'use strict';
// Route guards: resolve the caller from the token and answer 401/403 when it does not match.
const accounts = require('./accounts');
const { json, tokenOf } = require('./http-util');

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

module.exports = { player, admin };
