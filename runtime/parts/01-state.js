  // ---- Persistent state ----
  function emptyDb() { return { users: {}, usernames: {}, links: {}, sessions: {} }; }
  var db;
  try { db = JSON.parse(localStorage.getItem(STORE_KEY)) || emptyDb(); } catch (e) { db = emptyDb(); }
  var saveTimer = null;
  function save() {
    if (saveTimer) return;
    saveTimer = setTimeout(function () {
      saveTimer = null;
      try { localStorage.setItem(STORE_KEY, JSON.stringify(db)); } catch (e) { console.error('[server] could not save state', e); }
    }, 200);
  }
  window.addEventListener('beforeunload', function () {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(db)); } catch (e) {}
  });

  function randomHex(n) {
    var b = new Uint8Array(n);
    (window.__RealGetRandomValues || crypto.getRandomValues.bind(crypto))(b);
    return Array.prototype.map.call(b, function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
  }
  function now() { return new Date().toISOString().replace('T', ' ').slice(0, 19); }
  function parseJson(s, fallback) {
    if (typeof s !== 'string') return s == null ? fallback : s;
    try { return JSON.parse(s); } catch (e) { return fallback; }
  }