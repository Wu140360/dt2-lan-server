  // ---- Command handlers: (request json) -> reply ----
  var H = {};

  H.getLinkedUsers = function (r) {
    var map = db.links[r.param] || {}, pk = map[r.data];
    return ok(pk ? { userid: pk, users: [pk] } : { users: [] });
  };
  H.userExists = function (r) { return raw(userByIdent(r.userid) ? 'ok' : 'notfound'); };
  H.createUser = function (r) {
    var name = String(r.userid || '').toLowerCase();
    if (!name) return fail(400, 'missing username');
    if (db.usernames[name]) return fail(409, 'conflict');
    var pk = randomHex(16);
    db.users[pk] = {
      pk: pk, username: name, pw: r.pw || '', nickname: r.nickname || name, acctKind: r.data || 'Normal',
      created: now(), fields: {}, product: {}, user: newUserProfile()
    };
    db.usernames[name] = pk;
    // Debug switch for testing the hideout: ?skiptutorial marks the tutorial missions as done.
    if (/[?&]skiptutorial\b/.test(location.search)) {
      // General data keys are dot paths into nested objects (UserData indexer splits on '.').
      db.users[pk].product._UserGeneralData = JSON.stringify({
        Tutorial: {
          ResetProgress: { '060': true }, Finished: true,
          Mission: { '0': { Finished: true }, '1': { Finished: true }, '2': { Finished: true } }
        }
      });
    }
    save();
    return ok({ primaryKey: pk });
  };
  H.playerAuthenticate = function (r) {
    var u = userByIdent(r.userid);
    if (!u) return fail(404, 'notfound');
    if (u.pw && r.pw !== u.pw) return fail(401, 'unauthorized');
    var sid = randomHex(16);
    db.sessions[sid] = u.pk;
    save();
    return ok({ sid: sid });
  };
  H.playerReAuthenticate = function (r) { needSession(r); return ok({ sid: r.sid }); };
  H.userGetPrimaryKey = function (r) {
    var u = userByIdent(r.userid);
    return u ? ok({ primaryKey: u.pk }) : fail(404, 'notfound');
  };
  H.getPublicUserDataList = function (r) {
    var u = userByIdent(r.userid);
    return u ? ok({ Fields: pickFields(u, r.param) }) : fail(404, 'notfound');
  };
  H.getRegionInfo = function () { return ok({ country: 'US' }); };
  H.getUsrDataList = function (r) { return ok(pickFields(needSession(r), r.param)); };
  H.setUsrDataList = function (r) {
    var u = needSession(r), kv = parseJson(r.param, {}), wrote = {};
    if (Array.isArray(kv)) kv.forEach(function (p) { if (p && p.Key !== undefined) { u.fields[p.Key] = p.Value; wrote[p.Key] = p.Value; } });
    else Object.keys(kv || {}).forEach(function (k) { u.fields[k] = kv[k]; wrote[k] = kv[k]; });
    // 昵称改成账号级的字段，聊天等地方按账号解析昵称时才拿得到最新值
    if (wrote.hasOwnProperty('NickName') && String(wrote.NickName).trim()) {
      u.nickname = String(wrote.NickName).trim();
    }
    if (wrote.hasOwnProperty('PlayerRank')) recordRankSample(u, wrote.PlayerRank);
    save();
    return ok({});
  };
  H.getUsrPerProductDataList = function (r) {
    var u = needSession(r), out = {};
    (parseJson(r.param, []) || []).forEach(function (f) {
      if (f === 'AnalyticsSession' && !u.product[f]) u.product[f] = randomHex(8);
      out[f] = u.product.hasOwnProperty(f) ? u.product[f] : '';
    });
    save();
    return ok(out);
  };
  H.setUsrPerProductData = function (r) { var u = needSession(r); u.product[r.param] = r.data; save(); return ok({}); };
  H.playerSetId = function (r) {
    var u = needSession(r);
    (db.links[r.param2] = db.links[r.param2] || {})[r.param] = u.pk;
    save();
    return ok({});
  };
  H.getUserProducts = function () { return ok({ Products: ['DeadTrigger2'] }); };
  H.warfareRewardsTable = function () { return ok({}); };
  // Full profile. The client saves its general/client data as per-product values
  // (_UserGeneralData, _UserDataClient, _SocialEvents); they come back inside "Data".
  // Unlocked world regions; the map merges this list with its default (NorthAmerica) and fails
  // if it is missing.
  function worldUserData(u) {
    var locs = ['NorthAmerica'];
    Object.keys(u.unlockedLocations || {}).forEach(function (l) { if (locs.indexOf(l) < 0) locs.push(l); });
    return { Locations: locs };
  }
  // Interface unlocks (Reward.Gui: WORLD, Equip, speed-up, ...) live in the game's general data as
  // Gui.<name>.Enabled, which the game uploads only now and then. If the browser closes first,
  // the unlock would be lost while the quest reports it as claimed, so the server re-adds every
  // unlock earned from applied requisites and claimed rewards.
  function ensureGuiFlags(u) {
    if (!questRoots.length) return;
    var qs = questState(u), want = [];
    Object.keys(questNodes).forEach(function (path) {
      var n = questNodes[path];
      if (qs.requisites[path]) (n.Requisites || []).forEach(function (rw) { if (rw._type === 'Reward.Gui' && rw.Enable) want.push(rw.Enable); });
      if (qs.claimed[path]) (n.Rewards || []).forEach(function (rw) { if (rw._type === 'Reward.Gui' && rw.Enable) want.push(rw.Enable); });
    });
    if (!want.length) return;
    var gd = parseJson(u.product._UserGeneralData || '{}', {}) || {}, changed = false;
    gd.Gui = gd.Gui || {};
    want.forEach(function (name) {
      gd.Gui[name] = gd.Gui[name] || {};
      if (!gd.Gui[name].Enabled) { gd.Gui[name].Enabled = 1; changed = true; }
    });
    if (changed) { u.product._UserGeneralData = JSON.stringify(gd); save(); }
  }
  function fullProfile(u, changes) {
    sweepBoosters(u);                        // 下发档案前先收回过期助剂
    var p = JSON.parse(JSON.stringify(u.user));
    var d = p.Data = p.Data || {};
    ensureGuiFlags(u);
    if (u.product._UserGeneralData) d.GeneralData = u.product._UserGeneralData;
    if (u.product._UserDataClient) d.UserDataClient = u.product._UserDataClient;
    if (u.product._SocialEvents) d.SocialEvents = parseJson(u.product._SocialEvents, {});
    d.World = worldUserData(u);
    p.Statistics = { MissionStatistics: JSON.parse(JSON.stringify(career(u))) };
    p.Hideout = hideoutOut(u);
    p.Quests = questsBlock(u, changes);
    return p;
  }
  H.playerSynchro = function (r) {
    var u = needSession(r);
    processTimers(u);
    autoEquipWeapons(u); // also repairs saves where a collected weapon was left in the inventory
    evaluateQuests(u);
    save();
    return ok({ User: fullProfile(u) });
  };
  // The floating settings panel is only shown outside missions.
  var inMission = false;
  H.onlineStatusSet = function (r) {
    var s = parseJson(r.param, {});
    if (s && typeof s.Status === 'string' && /hideout/i.test(s.Status)) inMission = false;
    return ok({});
  };
  H.fingerPrint = function () { return ok({}); };
  H.cloudLog = function () { return ok({}); };
  H.getProductsInfo = function () { return ok({}); };
  H.globalDataUpdate = function () { return versioned({}); };
  H.friendActivityTimes = function () { return ok({}); };
  // Mailboxes (news, world events, personal): nothing is ever posted offline.
  H.fetchInboxMsgs = function (r) { return ok({ messages: [], lastMsgIdx: Math.max(0, parseInt(r.param, 10) || 0) }); };
  H.inboxRemoveMsgs = function () { return ok({}); };