'use strict';
// Page routes: player entry (/), account page, admin console and the mounted game packages.
const path = require('path');
const packages = require('../packages');
const { html, json, serveFile } = require('../http-util');

const ROOT = path.join(__dirname, '..', '..');
const PUBLIC = path.join(ROOT, 'public');

const LANDING = (pkgs) => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>Dead Trigger 2 · 玩家入口</title>
<style>
:root{color-scheme:dark}
body{margin:0;min-height:100vh;background:radial-gradient(circle at 50% 22%,#1b1d1f,#07080a 70%);
  color:#e7e2d3;font:14px/1.7 "Microsoft YaHei",system-ui,sans-serif;display:flex;align-items:center;justify-content:center;padding:40px}
.card{width:min(620px,100%);background:linear-gradient(180deg,rgba(24,26,28,.98),rgba(10,11,12,.98));
  border:1px solid rgba(214,178,92,.45);border-radius:6px;padding:30px 32px}
h1{margin:0 0 6px;font-size:22px;letter-spacing:3px;color:#e6c97e}
.sub{color:#8d949a;font-size:12px;margin-bottom:22px}
a.game{display:flex;justify-content:space-between;align-items:center;padding:14px 16px;margin-bottom:10px;
  border-radius:4px;border:1px solid rgba(255,255,255,.12);background:rgba(255,255,255,.04);
  color:#e9dfc6;text-decoration:none;transition:.15s}
a.game:hover{background:rgba(214,178,92,.16);border-color:rgba(214,178,92,.5)}
.meta{color:#8d949a;font-size:12px}
.foot{margin-top:20px;font-size:12px;color:#6f767c;display:flex;gap:16px}
.foot a{color:#c8a24a;text-decoration:none}.foot a:hover{text-decoration:underline}
.empty{padding:16px;border:1px dashed rgba(255,255,255,.15);border-radius:4px;color:#8d949a;font-size:13px}
</style></head><body><div class="card">
<h1>DEAD TRIGGER 2</h1>
<div class="sub">本地服务器 · 选择游戏包进入</div>
${pkgs.length
    ? pkgs.map((p) => `<a class="game" href="/play/${p.id}/"><span>${p.name}</span>
<span class="meta">${new Date(p.uploaded).toLocaleString()}</span></a>`).join('')
    : '<div class="empty">还没有挂载游戏包。挂载后这里会出现入口。</div>'}
<div class="foot"><a href="/account">账号与存档</a><span>·</span><a href="/admin">管理后台</a></div>
</div></body></html>`;

function handlePages(req, res, url) {
  const p = url.pathname;

  if (p === '/admin' || p === '/admin/') {
    return serveFile(req, res, path.join(PUBLIC, 'admin.html')) || json(res, 404, { error: 'admin ui missing' }, req);
  }
  if (p === '/account' || p === '/account/') {
    return serveFile(req, res, path.join(PUBLIC, 'account.html')) || json(res, 404, { error: 'account ui missing' }, req);
  }
  if (p === '/' || p === '/index.html') {
    // 玩家入口页：未登录显示登录/注册，登录后列出可进入的游戏包
    return serveFile(req, res, path.join(PUBLIC, 'play.html'))
      || html(res, LANDING(packages.list().filter((x) => x.mounted)));
  }
  if (p.startsWith('/play/')) {
    const [, , id, ...rest] = p.split('/');
    const file = packages.resolve(id, rest.join('/') || 'index.html');
    if (!file) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('package not mounted'); return true; }
    if (serveFile(req, res, file)) return true;
    res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found');
    return true;
  }
  return false;
}

module.exports = { handlePages };
