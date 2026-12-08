  // ---- Gameplay ----
  // The client waits for a "User" block in the reply before it lets the mission start.
  H.missionStart = function (r) {
    var u = needSession(r);
    inMission = true;
    u.currentMission = { id: r.param, info: parseJson(r.param2, {}), started: now() };
    save();
    return ok({ Mission: { Seed: u.currentMission.seed = Math.floor(Math.random() * 2147483647) },
      User: { Equip: { Items: equippedItems(u), Blueprints: [] } } });
  };
  // The mission end report lists the equipment as the mission left it: gadget counts (used up
  // ones are missing), per-item kill and use counters.
  function syncEquipment(u, items) {
    if (!Array.isArray(items) || !items.length) return; // weapons are always equipped: empty = not reported
    var byId = {};
    items.forEach(function (it) { if (it && it.ItemID) byId[it.ItemID] = it; });
    var mine = storageItems(u);
    for (var i = mine.length - 1; i >= 0; i--) {
      var it = mine[i], rep = byId[it.ItemID];
      if (rep) {
        if (/^Blueprint\./.test(it.ItemID) && typeof rep.Count === 'number' && rep.Count !== it.Count) {
          console.log('[loot] ' + u.username + ' ' + it.ItemID + ' ' + it.Count + ' -> ' + rep.Count);
        }
        // 战场上捡齐碎片也算"集齐"，同样要把制作等级钉成当时的工位等级
        if (/^Blueprint\./.test(it.ItemID) && typeof rep.Count === 'number') {
          var cfgBp = econ && econ.blueprints[baseId(it.ItemID)];
          var wasDone = Boolean(cfgBp && (it.Count || 0) >= (cfgBp.parts || 1));
          var nowDone = Boolean(cfgBp && rep.Count >= (cfgBp.parts || 1));
          if (cfgBp && nowDone && !wasDone) stampCraftLevel(u, it, cfgBp);
        }
        ['Count', 'Kills', 'UseCount'].forEach(function (k) { if (typeof rep[k] === 'number') it[k] = rep[k]; });
        if (it.Count <= 0 && /^(Gadget|Booster)\./.test(it.ItemID)) mine.splice(i, 1);
      } else if (/^Equip\.(Gadgets|Boosters)\./.test(it.Location)) {
        mine.splice(i, 1); // used up during the mission
      }
    }
  }
  H.missionEnd = function (r) {
    var u = needSession(r), report = parseJson(r.param2, {}), changes = [];
    inMission = false;
    u.lastMission = { id: r.param, result: report.Result, ended: now() };
    // The client shows (and adds locally) the money and XP it computed; keep the profile in step.
    var stats = report.Statistics || {}, d = u.user.Data = u.user.Data || {}, ud = d.UserData = d.UserData || {};
    d.Money = (d.Money || 0) + Math.max(0, Math.round(stats.TotalMoney || 0));
    ud.PlayerExperience = (ud.PlayerExperience || 0) + Math.max(0, Math.round(stats.TotalXp || 0));
    // 每局结算后按经验值刷新等级（客户端不主动上报，只能我们按采样表估算）
    try {
      var lv = estimatedLevel(u);
      if (lv) { u.fields = u.fields || {}; u.fields.PlayerRank = lv; }
    } catch (e) {}
    var success = /SUCCESS/i.test(String(report.Result));
    addCareer(u, report, success);
    syncEquipment(u, report.Items);
    if (success) {
      (u.missionsDone = u.missionsDone || {})[r.param] = true;
      if (report.QuestName && questNodes[report.QuestName]) questState(u).finished[report.QuestName] = true;
      u.missionCount = (u.missionCount || 0) + 1;
      Object.keys(u.storyEvents || {}).forEach(function (loc) { if (u.storyEvents[loc].id === r.param) delete u.storyEvents[loc]; });
    }
    changes = evaluateQuests(u);
    delete u.currentMission;
    save();
    return ok({ User: profileDelta(u, changes) });
  };

  // Versioned data: an empty value makes the game use its own built-in copy. The bundle
  // manifest is replaced by one that lists no bundles, so every level and asset is loaded
  // from the local data files.
  var EMPTY_MANIFEST = JSON.stringify({
    BuildVersion: 100000, BuildRevision: 'offline', PlatformName: 'WebGL',
    PathsToStorage: { url: '', sa: '' }, PathsToStorageDev: { url: '', sa: '' }, Bundles: []
  });
  // The world map keeps no built-in copy of its data: it only uses what the server sent, and
  // without locations it never starts (every region drawn hatched). Serve the shipped files.
  var WORLD_FILES = { WorldLocations: 'world_worldlocations', GlobalEvents: 'world_globalevents', LevelSets: 'world_levelsets' };
  var worldTexts = {};
  Object.keys(WORLD_FILES).forEach(function (id) {
    fetch('data/cloud/' + WORLD_FILES[id] + '.json').then(function (r) { return r.text(); })
      .then(function (t) { worldTexts[id] = t.replace(/^\uFEFF/, ''); })
      .catch(function (e) { console.error('[server] world file missing', id, e); });
  });
  H.versionedDataDownload = function (r) {
    if (/^AssetBundlesManifest\./.test(r.param)) return versioned({ value: EMPTY_MANIFEST, CRC: 1 });
    if (worldTexts[r.param]) return versioned({ value: worldTexts[r.param], CRC: 1 });
    if (/^Ad(vertisement|Rewards)Settings$/.test(r.param)) return versioned({ value: '{}', CRC: 1 });
    return versioned({ value: '', CRC: 0 });
  };

  var TRACE = /[?&]trace\b/.test(location.search);

  // Commands only the hideout UI sends: seeing one means the player is back in the hideout,
  // so a mission flag that never got cleared cannot disable the panel forever.
  var HIDEOUT_CMDS = {
    playerSynchro: 1, questUpdate: 1, questClaimRewards: 1,
    productionNewOrder: 1, productionUpgrade: 1, productionUpdate: 1, productionFinish: 1,
    productionHideoutUpgrade: 1, productionHideoutFinish: 1,
    transBuyItem: 1, transCompleteBlueprint: 1, transExchange: 1,
    storageMoveItems: 1, storageSeenItem: 1
  };

  function handle(r) {
    var h = H[r.cmd];
    if (!h && /code|voucher|redeem|promo/i.test(String(r.cmd || ''))) h = redeemCommand;
    if (HIDEOUT_CMDS[r.cmd]) inMission = false;
    try {
      if (h) {
        var res = h(r);
        if (TRACE && /^quest|^mission|^production|^trans|^storage|^world/.test(r.cmd)) {
          console.log('[server] ' + r.cmd + ' param=' + String(r.param).slice(0, 300) + ' param2=' + String(r.param2 || '').slice(0, 200) +
            ' -> ' + JSON.stringify(res.data === undefined ? res : res.data).slice(0, 1500));
        }
        return res;
      }
    } catch (e) {
      if (e && e.code) return e;
      console.error('[server]', r.cmd, e);
      return fail(500, 'internal error');
    }
    console.warn('[server] unhandled command ' + r.cmd + ' ' + JSON.stringify(r).slice(0, 600));
    return ok({});
  }

  H.batchCommand = function (r) {
    var subs = parseJson(r.param, []) || [];
    var out = subs.map(function (s) {
      var res = handle(s);
      return { response: encode(res), responseCode: res.code };
    });
    return { code: 200, raw: JSON.stringify(out) };
  };