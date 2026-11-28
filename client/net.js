// Network layer for the offline build.
// - Records bytes from crypto.getRandomValues so the per-session Triple-DES key of the
//   game's cloud requests can be recovered (key = 24 random bytes right before the IV).
// - Replaces XMLHttpRequest: same-origin requests go to the network as usual, everything
//   else is answered by window.DT2Offline.route() and never leaves the browser.
(function () {
  'use strict';

  var DEBUG = /[?&]debug\b/.test(location.search);
  function log() { if (DEBUG) console.log.apply(console, ['[net]'].concat([].slice.call(arguments))); }

  // ---- Random byte recorder ----
  var rngLog = new Uint8Array(1 << 16), rngLen = 0;
  var realGRV = window.__RealGetRandomValues = crypto.getRandomValues.bind(crypto);
  crypto.getRandomValues = function (a) {
    var r = realGRV(a), b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    if (rngLen + b.length > rngLog.length) {
      var keep = rngLog.subarray(Math.max(0, rngLen - 4096), rngLen);
      rngLog = new Uint8Array(Math.max(1 << 16, keep.length + b.length * 2));
      rngLog.set(keep); rngLen = keep.length;
    }
    rngLog.set(b, rngLen); rngLen += b.length;
    return r;
  };

  function b64ToBytes(s) {
    var bin = atob(s), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function bytesToB64(b) {
    var s = '';
    for (var i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return btoa(s);
  }
  var enc = new TextEncoder(), dec = new TextDecoder();

  var keyCache = {};
  function keyForIv(iv, ct) {
    var id = bytesToB64(iv);
    if (keyCache[id]) return keyCache[id];
    for (var i = rngLen - 8; i >= 24; i--) {
      var j = 0;
      while (j < 8 && rngLog[i + j] === iv[j]) j++;
      if (j < 8) continue;
      var key = rngLog.slice(i - 24, i);
      var head = DES3.decryptCBC(key, iv, ct.subarray(0, 8));
      if (head[0] === 0x7b /* { */ || head[0] === 0x5b /* [ */) { keyCache[id] = key; return key; }
    }
    return null;
  }

  // Decodes a cloud request (param/_pw/_iv in query string or form body).
  function decodeCloud(url, body) {
    var u = new URL(url), params = new URLSearchParams(u.search);
    if (body) new URLSearchParams(body).forEach(function (v, k) { params.set(k, v); });
    var req = { url: url, host: u.host, path: u.pathname, query: params, json: null, key: null, iv: null };
    var p = params.get('param'), iv = params.get('_iv');
    if (p && iv && params.get('_pw')) {
      try {
        var ct = b64ToBytes(p), ivb = b64ToBytes(iv), key = keyForIv(ivb, ct);
        if (key) {
          req.key = key; req.iv = ivb;
          req.text = dec.decode(DES3.decryptCBC(key, ivb, ct));
          try { req.json = JSON.parse(req.text); } catch (e) {}
        } else log('no key for request', url);
      } catch (e) { log('decode failed', e); }
    } else if (p) {
      req.text = p;
      try { req.json = JSON.parse(p); } catch (e) {}
    }
    return req;
  }

  // ---- Fake XMLHttpRequest ----
  var RealXHR = window.__RealXMLHttpRequest = window.XMLHttpRequest;
  function isLocal(url) {
    try { return new URL(url, location.href).origin === location.origin; } catch (e) { return true; }
  }

  function FakeXHR() {
    this.readyState = 0; this.status = 0; this.statusText = ''; this.response = null; this.responseText = '';
    this.responseType = ''; this.timeout = 0; this.withCredentials = false; this.upload = {};
    this._headers = {}; this._respHeaders = {}; this._real = null; this._listeners = {};
  }
  FakeXHR.prototype.open = function (method, url, async) {
    this._method = method; this._url = new URL(url, location.href).href;
    if (isLocal(this._url)) {
      var real = this._real = new RealXHR(), self = this;
      real.open(method, url, async !== false);
      ['load', 'error', 'timeout', 'abort', 'progress', 'readystatechange', 'loadend'].forEach(function (ev) {
        real.addEventListener(ev, function (e) {
          self.readyState = real.readyState;
          try { self.status = real.status; self.statusText = real.statusText; } catch (x) {}
          if (real.readyState === 4) {
            try { self.response = real.response; } catch (x) {}
            try { if (real.responseType === '' || real.responseType === 'text') self.responseText = real.responseText; } catch (x) {}
          }
          self._fire(ev, e);
        });
      });
    }
    this.readyState = 1;
  };
  FakeXHR.prototype.setRequestHeader = function (k, v) { if (this._real) this._real.setRequestHeader(k, v); else this._headers[k] = v; };
  FakeXHR.prototype.getAllResponseHeaders = function () {
    if (this._real) return this._real.getAllResponseHeaders();
    var h = this._respHeaders;
    return Object.keys(h).map(function (k) { return k + ': ' + h[k] + '\r\n'; }).join('');
  };
  FakeXHR.prototype.getResponseHeader = function (k) {
    if (this._real) return this._real.getResponseHeader(k);
    var lk = k.toLowerCase(), h = this._respHeaders;
    for (var n in h) if (n.toLowerCase() === lk) return h[n];
    return null;
  };
  FakeXHR.prototype.overrideMimeType = function (m) { if (this._real) this._real.overrideMimeType(m); };
  FakeXHR.prototype.abort = function () { if (this._real) this._real.abort(); };
  FakeXHR.prototype.addEventListener = function (ev, fn) { (this._listeners[ev] = this._listeners[ev] || []).push(fn); };
  FakeXHR.prototype.removeEventListener = function (ev, fn) {
    var l = this._listeners[ev]; if (l) { var i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); }
  };
  FakeXHR.prototype._fire = function (ev, e) {
    e = e || { type: ev, target: this, lengthComputable: false, loaded: 0, total: 0 };
    var h = this['on' + ev];
    if (typeof h === 'function') h.call(this, e);
    (this._listeners[ev] || []).slice().forEach(function (fn) { fn.call(this, e); }, this);
  };
  FakeXHR.prototype.send = function (body) {
    if (this._real) {
      if (this.responseType) this._real.responseType = this.responseType;
      if (this.timeout) this._real.timeout = this.timeout;
      return this._real.send(body);
    }
    var self = this, bodyText = '';
    if (body instanceof Uint8Array || body instanceof ArrayBuffer) bodyText = dec.decode(body);
    else if (typeof body === 'string') bodyText = body;
    var req = decodeCloud(this._url, bodyText);
    req.method = this._method; req.headers = this._headers; req.rawBody = bodyText;
    Promise.resolve().then(function () {
      return window.DT2Server && window.DT2Server.route ? window.DT2Server.route(req) : null;
    }).then(function (res) {
      if (!res) {
        log('unhandled', self._method, self._url, req.text || bodyText);
        self.readyState = 4; self._fire('readystatechange'); self._fire('error'); self._fire('loadend');
        return;
      }
      var data = res.body;
      if (typeof data === 'string') data = enc.encode(data);
      else if (data && !(data instanceof Uint8Array)) data = enc.encode(JSON.stringify(data));
      data = data || new Uint8Array(0);
      if (/mad-talk/.test(self._url)) {
        try {
          fetch('/api/client-log', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ level: 'talk resp', msg: self._url + ' -> ' + String(res.body).slice(0, 400) }) });
        } catch (e) {}
      }
      self.status = res.status || 200; self.statusText = res.statusText || 'OK';
      self._respHeaders = res.headers || { 'Content-Type': 'application/json' };
      self.response = self.responseType === 'arraybuffer' ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : dec.decode(data);
      if (self.responseType !== 'arraybuffer') self.responseText = self.response;
      self.readyState = 4;
      self._fire('readystatechange');
      self._fire('progress', { type: 'progress', lengthComputable: true, loaded: data.length, total: data.length });
      self._fire('load');
      self._fire('loadend');
    }).catch(function (e) {
      console.error('[net] handler error', e);
      self.readyState = 4; self._fire('error'); self._fire('loadend');
    });
  };
  window.XMLHttpRequest = FakeXHR;

  // Images, scripts and other tags pointing at the dead servers: block silently.

  // ---- Remote bridge -------------------------------------------------------
  // Instead of answering requests inside the page, forward the already-decrypted command
  // to the LAN server. It answers with the same JSON the local stand-in used to produce.
  window.DT2Server = {
    route: function (req) {
      var token = '';
      try { token = localStorage.getItem('dt2_token') || ''; } catch (e) {}
      var query = [];
      try { req.query.forEach(function (v, k) { query.push([k, v]); }); } catch (e) {}
      var payload = {
        url: req.url || '',
        host: req.host || '',
        method: req.method || 'POST',
        query: query,
        search: location.search || '',
        json: req.json || null
      };
      var base = (window.DT2_API || '').replace(/\/+$/, '');
      return fetch(base + '/api/route', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-DT2-Token': token },
        body: JSON.stringify(payload)
      }).then(function (r) {
        if (r.status === 401) window.dispatchEvent(new Event('dt2-unauthorized'));
        return r.json();
      }).then(function (res) {
        if (/[?&]netlog\b/.test(location.search)) {
          var cmd = (payload.json && payload.json.cmd) || payload.url;
          fetch('/api/debug/log', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ cmd: cmd, status: res.status, len: (res.body || '').length }) }).catch(function () {});
        }
        return { status: res.status || 200, body: res.body == null ? '' : res.body,
          headers: { 'Content-Type': 'application/json' } };
      }).catch(function (e) {
        console.error('[bridge] request failed', e);
        return { status: 0, body: '', headers: {} };
      });
    }
  };

  window.DT2Net = { b64ToBytes: b64ToBytes, bytesToB64: bytesToB64, encode: function (s) { return enc.encode(s); }, decode: function (b) { return dec.decode(b); }, log: log };
})();
