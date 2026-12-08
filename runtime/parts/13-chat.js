  // ---- MadTalk (in-game chat, https://mad-talk.appspot.com) ----
  // Measured on the wire:
  //   auth   {cmd:'auth',   userid, pw, param:<nickname>}            -> { auth: token }
  //   update {cmd:'update', userid:<token>, prodId:<room>, param:<last index>}
  //                                                              -> { new:[msg], last, reset }
  //   post   {cmd:'post',   userid:<token>, prodId:<room>, data:{messageType,text,rank,primaryKey}}
  // Messages look like {message:{messageType,text,rank,primaryKey}, nickname, username, date}.
  // The token carries pk|nickname so no server state is needed to resolve the author.
  var chatSeen = {};        // token -> 已下发的条数，避免每次轮询都全量重绘
  function chatStore() { return window.__dt2Chat || null; }
  function fmtChatDate(ms) {
    var d = new Date(ms);
    function p2(n) { return (n < 10 ? '0' : '') + n; }
    return d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate()) + ' ' +
      p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()) + ':' + p2(d.getUTCSeconds());
  }
  function chatRead(room) {
    var s = chatStore();
    if (s) return s.read(room);
    try { return JSON.parse(localStorage.getItem('dt2.chat.' + room) || '[]'); } catch (e) { return []; }
  }
  function chatAppend(room, msg) {
    var s = chatStore();
    if (s) { s.append(room, msg); return; }
    var list = chatRead(room); list.push(msg);
    try { localStorage.setItem('dt2.chat.' + room, JSON.stringify(list.slice(-200))); } catch (e) {}
  }
  function chatToken(pk, nick) {
    // encodeURIComponent keeps it ASCII-safe and survives non-latin nicknames.
    return 'tk' + encodeURIComponent(String(pk) + '|' + String(nick));
  }
  // 消息只记录账号（pk），昵称与等级在下发时按账号的当前资料解析，
  // 这样玩家改了昵称/升了级，历史记录的显示也会跟着变。
  function chatIdentity(pk) {
    var u = null;
    try { u = userByIdent(pk); } catch (e) { u = null; }
    if (!u) return { nickname: 'Survivor', rank: 0 };
    var nick = (u.fields && u.fields.NickName) || u.nickname || u.username || 'Survivor';
    var rank = parseInt((u.fields && u.fields.PlayerRank) || 0, 10) || 0;
    return { nickname: String(nick), rank: rank };
  }

  function chatWho(token) {
    var t = String(token || '').replace(/^tk/, '');
    try {
      var parts = decodeURIComponent(t).split('|');
      return { pk: parts[0] || '', nick: parts[1] || 'Survivor' };
    } catch (e) { return { pk: t, nick: 'Survivor' }; }
  }
  function madTalk(req) {
    var body = req.json || {}, path = String(req.url || '').replace(/^https?:\/\/[^/]+/, '');
    console.log('[talk] ' + path + ' ' + JSON.stringify(body).slice(0, 300));
    var out = { ok: true };
    if (/\/talk\/auth/.test(path)) {
      // A fresh page load always starts with auth: forget what we had sent that token so the
      // first update brings the history back instead of "nothing new".
      var tk = chatToken(body.userid || 'anon', body.param || 'Survivor');
      delete chatSeen[tk];
      out = { auth: tk };
    } else if (/\/talk\/post/.test(path)) {
      var c = body.data || {}, who = chatWho(body.userid);
      // 消息归属用"登录本服的账号"，而不是游戏给的外部 id
      var au = null;
      try { au = userByIdent(who.pk); } catch (e) {}
      var acct = String(body.__acct || (au && au.username) || who.pk);   // 登录账号优先
      // 等级按账号记住（发消息时客户端最清楚自己的等级）
      try {
        if (au && c.rank) { au.fields = au.fields || {}; au.fields.PlayerRank = c.rank; }
      } catch (e) {}
      chatAppend(body.prodId || 'dt2', {
        message: { messageType: c.messageType || 0, text: String(c.text || ''),
                   primaryKey: c.primaryKey || ('p' + Date.now()) },
        username: acct, pk: who.pk, date: fmtChatDate(Date.now())
      });
    } else if (/\/talk\/update/.test(path)) {
      // The client sends how many messages it already has. After a page reload that counter
      // can still be stale (it kept "1" while the room had 2), so anything the client has not
      // seen is answered with the whole recent history plus reset: that makes it re-render
      // instead of silently appending to an empty room.
      var all = chatRead(body.prodId || 'dt2'), from = parseInt(body.param || '0', 10) || 0;
      // Always hand back the recent history with reset: the view may not be bound yet when
      // the first poll answers, and an "empty" answer would leave the room blank forever.
      // UpdateRoom compares reset with the literal string "true" and parses last through
      // ToDouble(string), so both are sent as strings.
      // MadTalk answers are NOT wrapped in the httpResult envelope: CloudAction.Base would
      // take "data" and re-stringify it (JsonData.ToString() -> "JsonData"), which is what
      // produced "JsonException: Invalid character 'J'". Bare payload only, numbers as
      // strings because OnSuccess compares reset against "true".
      // "Invalid character 'J'" is JsonData.ToString() leaking into the parser: the client
      // re-parses the "message" node from its own string form, so it has to travel as a
      // JSON string (double encoded), not as a nested object.
      var seen = chatSeen[body.userid];
      if (seen === all.length) {
        return { status: 200, body: JSON.stringify({ new: [], last: String(all.length), reset: 'false' }),
                 headers: { 'Content-Type': 'application/json' } };
      }
      chatSeen[body.userid] = all.length;
      var cfg = (window.__dt2Chat && window.__dt2Chat.config) ? window.__dt2Chat.config() : {};
      var pageSize = Math.max(1, parseInt(cfg.pageSize, 10) || 20);
      var wire = all.slice(-pageSize).map(function (m) {
        var c = m.message || {}, id = chatIdentity(m.pk || m.username);
        return { message: JSON.stringify({ messageType: c.messageType || 0, text: c.text || '',
                   rank: id.rank, primaryKey: c.primaryKey || '' }),
                 nickname: id.nickname, username: m.username || '', date: m.date };
      });
      // Empty room: still reset, otherwise a client that already had messages keeps showing
      // them after the history was cleared.
      var payload = all.length
        ? { new: wire, last: String(all.length), reset: 'true' }
        : { new: [], last: '0', reset: 'true' };
      // The cloud layer may hand the action either the whole body or just its "data"
      // part, so publish the same payload in both places (and keep httpResult for
      // whatever reads the standard envelope).
      // UpdateRoom.OnSuccess does JsonData.ToObject(body) and then reads "new"/"last"/"reset"
      // straight off the top level, so the body must be the bare payload.
      out = payload;
    }
    return { status: 200, body: JSON.stringify(out), headers: { 'Content-Type': 'application/json' } };
  }

  function route(req) {
    if (window.__dt2Experiment) {
      var exp = window.__dt2Experiment(req);
      if (exp) return exp;
    }
    if (/madfinger/.test(req.host) && req.json && req.json.cmd) {
      var res = handle(req.json);
      log('CMD', req.json.cmd, '->', res.code);
      return { status: 200, body: encode(res), headers: { 'Content-Type': 'application/json' } };
    }
    if (/^mad-talk\.appspot\.com$/.test(req.host)) return madTalk(req);
    if (req.host === 'graph.facebook.com') return facebookGraph(req);
    if (/cloud\.unity3d\.com$/.test(req.host)) return { status: 200, body: '{}' };
    if (/\/iap\/products\//.test(req.url || '')) return productPage(req.url);
    if (/hwcdn\.net$/.test(req.host)) {
      // Store art, product lists, news images: hand back an empty 200 so the UI keeps going.
      return { status: 200, body: '', headers: { 'Content-Type': 'text/plain' } };
    }
    if (/madfinger/.test(req.host)) return { status: 200, body: '{"httpResult":{"code":200,"desc":"ok"},"data":{}}',
      headers: { 'Content-Type': 'application/json' } };
    log('blocked', req.method, req.url);
    return { status: 200, body: '' };
  }

  window.DT2Offline = { route: route, db: function () { return db; }, reset: function () { db = emptyDb(); save(); } };