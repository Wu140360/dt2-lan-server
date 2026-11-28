  // ---- Replies ----
  function ok(data) { return { code: 200, data: data === undefined ? {} : data }; }
  function fail(code, desc) { return { code: code, desc: desc || '' }; }
  function raw(text) { return { code: 200, raw: text }; }
  function versioned(data, ver) { return { code: 200, versioned: true, ver: ver || 1, data: data }; }

  function encode(res) {
    if (res.raw !== undefined) return res.raw;
    if (res.versioned) return JSON.stringify({ ver: res.ver, data: res.data, code: res.code, time: now() });
    var body = { httpResult: { code: res.code, desc: res.desc || (res.code < 400 ? 'ok' : 'error'), time: now() } };
    if (res.data !== undefined) body.data = res.data;
    return JSON.stringify(body);
  }