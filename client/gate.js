// Login gate for the LAN server build.
//
// The game page still loads normally; this overlay sits on top until the player signs in.
// After a successful sign-in the page reloads so the game starts with a valid token, and
// every cloud request goes through /api/route from then on.
(function () {
  'use strict';


  // Surface client-side errors on the server log (needs ?netlog) - the game swallows a lot
  // of failures, and this is the only window we get into its console.
  function report(kind, text) {
    if (!/[?&]netlog\b/.test(location.search)) return;
    try {
      fetch('/api/debug/log', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cmd: kind + ': ' + String(text).slice(0, 300), status: 0, len: 0 }) }).catch(function () {});
    } catch (e) {}
  }
  window.addEventListener('error', function (e) { report('JS-ERROR', e.message); });
  window.addEventListener('unhandledrejection', function (e) { report('PROMISE', (e.reason && e.reason.message) || e.reason); });

  var TOKEN_KEY = 'dt2_token';
  // Forward client-side console errors to the server so chat/production problems can be
  // diagnosed without asking the player to open devtools.
  if (!window.__clientLogHooked) {
    window.__clientLogHooked = true;
    try {
      fetch('/api/client-log', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ level: 'boot', msg: 'gate.js v' + (window.__gateVersion || '?') + ' ready' }) });
    } catch (e) {}
    var push = function (level) {
      return function () {
        try {
          var parts = [].slice.call(arguments).map(function (a) {
            if (a instanceof Error) return a.message + ' @ ' + (a.stack || '').split('\n')[1];
            try { return typeof a === 'object' ? JSON.stringify(a).slice(0, 300) : String(a); } catch (e) { return String(a); }
          });
          fetch('/api/client-log', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ level: level, msg: parts.join(' ') }) });
        } catch (e) {}
      };
    };
    var ce = console.error, cw = console.warn;
    console.error = function () { push('error').apply(null, arguments); ce.apply(console, arguments); };
    console.warn = function () { push('warn').apply(console, arguments); cw.apply(console, arguments); };
    window.addEventListener('error', function (e) { push('uncaught')(e.message + ' @ ' + (e.filename || '') + ':' + e.lineno); });
  }

  // 支持 ?token=xxx 直接进入（token 本身仍要有效，只是省去手输账号）
  try {
    var urlToken = new URLSearchParams(location.search).get('token');
    if (urlToken) localStorage.setItem(TOKEN_KEY, urlToken);
  } catch (e) {}
  var box = null;

  function token() {
    try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; }
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  }

  function build() {
    var style = el('style');
    style.textContent = [
      '#dt2-gate{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;',
      'background:radial-gradient(circle at 50% 35%,#1b1d1f,#07080a 70%);font:14px/1.5 "Microsoft YaHei",sans-serif;color:#e7e2d3}',
      '#dt2-gate .card{width:320px;padding:26px 26px 22px;background:linear-gradient(180deg,rgba(24,26,28,.98),rgba(10,11,12,.98));',
      'border:1px solid rgba(214,178,92,.45);border-radius:6px;box-shadow:0 24px 60px rgba(0,0,0,.7)}',
      '#dt2-gate h1{margin:0 0 4px;font-size:20px;letter-spacing:2px;color:#e6c97e}',
      '#dt2-gate .sub{color:#8d949a;font-size:12px;margin-bottom:18px}',
      '#dt2-gate input{width:100%;box-sizing:border-box;margin-bottom:10px;padding:9px 11px;border-radius:3px;',
      'border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.05);color:#eee;font:14px/1.4 inherit;outline:none}',
      '#dt2-gate input:focus{border-color:#c8a24a}',
      '#dt2-gate button{width:100%;padding:10px;border:0;border-radius:3px;cursor:pointer;',
      'background:linear-gradient(180deg,#e8c76a,#c8a24a);color:#241a06;font:600 14px/1.2 inherit}',
      '#dt2-gate button:hover{filter:brightness(1.07)}',
      '#dt2-gate .switch{margin-top:12px;text-align:center;font-size:12px;color:#98a0a6}',
      '#dt2-gate .switch a{color:#c8a24a;cursor:pointer;text-decoration:none}',
      '#dt2-gate .err{min-height:18px;margin:6px 0 2px;font-size:12px;color:#e2746b}',
      '#dt2-gate .foot{margin-top:14px;font-size:11px;color:#6f767c;text-align:center}'
    ].join('');
    document.head.appendChild(style);

    box = el('div');
    box.id = 'dt2-gate';
    box.innerHTML =
      '<div class="card">' +
      '<h1>死 亡 扳 机 2</h1>' +
      '<div class="sub">本地服务器 · 需要账号登录</div>' +
      '<input id="dt2-gate-user" placeholder="用户名（3-20 位）" autocomplete="username">' +
      '<input id="dt2-gate-pass" type="password" placeholder="密码（至少 4 位）" autocomplete="current-password">' +
      '<div class="err" id="dt2-gate-err"></div>' +
      '<button id="dt2-gate-go">登录</button>' +
      '<div class="switch">还没有账号？<a id="dt2-gate-toggle">注册一个</a></div>' +
      '<div class="foot" id="dt2-gate-foot">登录后进入游戏</div>' +
      '</div>';
    document.body.appendChild(box);

    var register = false;
    var user = box.querySelector('#dt2-gate-user');
    var pass = box.querySelector('#dt2-gate-pass');
    var err = box.querySelector('#dt2-gate-err');
    var go = box.querySelector('#dt2-gate-go');
    var toggle = box.querySelector('#dt2-gate-toggle');
    var foot = box.querySelector('#dt2-gate-foot');

    toggle.onclick = function () {
      register = !register;
      go.textContent = register ? '注册并登录' : '登录';
      toggle.textContent = register ? '算了，我已有账号' : '注册一个';
      foot.textContent = register ? '注册后自动登录' : '登录后进入游戏';
      err.textContent = '';
      user.focus();
    };

    function submit() {
      var u = user.value.trim(), p = pass.value;
      if (!u || !p) { err.textContent = '请填写用户名和密码'; return; }
      go.disabled = true;
      err.textContent = '';
      var base = (window.DT2_API || '').replace(/\/+$/, '');
      fetch(base + '/api/' + (register ? 'register' : 'login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user: u, pass: p })
      }).then(function (r) { return r.json(); }).then(function (res) {
        if (res.error) { err.textContent = res.error; go.disabled = false; return; }
        try { localStorage.setItem(TOKEN_KEY, res.token); } catch (e) {}
        location.reload();
      }).catch(function () {
        err.textContent = '无法连接服务器';
        go.disabled = false;
      });
    }

    go.onclick = submit;
    pass.onkeydown = function (e) { if (e.key === 'Enter') submit(); };
    user.focus();
  }

  function check() {
    var t = token();
    if (!t) { build(); return; }
    var base = (window.DT2_API || '').replace(/\/+$/, '');
    fetch(base + '/api/me', { headers: { 'X-DT2-Token': t } }).then(function (r) {
      if (r.ok) return;                   // already signed in: let the game run
      try { localStorage.removeItem(TOKEN_KEY); } catch (e) {}
      build();
    }).catch(function () { build(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', check);
  else check();
})();
