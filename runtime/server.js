// Local stand-in for the Madfinger cloud services used by Dead Trigger 2.
// Requests arrive decoded from net.js; state is kept in localStorage so progress persists.
(function () {
  'use strict';
  var log = window.DT2Net.log;
  var STORE_KEY = 'dt2_offline_server_v1';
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
  // ---- Profiles ----
  function item(id, count, location) { return { ItemID: id, Count: count, Rank: 1, Location: location, IsNew: false }; }
  // Same starting inventory the client uses in UserStorage.SetDefault().
  function newUserProfile() {
    return {
      Data: { Money: 500, Gold: 10, UserData: { PlayerExperience: 0, PlayerSpentRealMoney: false } },
      Hideout: {
        Medic: { RankInfo: { Rank: 1 } }, Gunsmith: { RankInfo: { Rank: 1 } },
        Engineer: { RankInfo: { Rank: 1 } }, Smuggler: { RankInfo: { Rank: 1 } },
        Tech: { RankInfo: { Rank: 1 } }
      },
      Storage: {
        Items: [
          item('Weapon.CZ75', 1, 'Equip.Weapons.1'),
          item('Weapon.Wrench', 1, 'Equip.Weapons.2'),
          item('Blueprint.Weapon.CZ75', 4, 'Library'),
          item('Blueprint.Weapon.Wrench', 4, 'Library')
        ]
      }
    };
  }
  function storageItems(u) {
    u.user.Storage = u.user.Storage || { Items: [] };
    return u.user.Storage.Items;
  }
  function equippedItems(u) {
    return storageItems(u).filter(function (it) { return /^Equip\./.test(it.Location); });
  }
  // ---- Users ----
  function userBySession(r) { var pk = db.sessions[r.sid]; return pk ? db.users[pk] : null; }
  function userByIdent(id) {
    if (!id) return null;
    if (db.users[id]) return db.users[id];
    var pk = db.usernames[String(id).toLowerCase()];
    return pk ? db.users[pk] : null;
  }

  // ---- 玩家等级 ----
  // 客户端不主动上报等级（结算只发 _UserDataClient），等级由它按经验值查表算出。
  // 这里记录"客户端亲口告诉我们"的 (xp, level) 采样，用来在结算后估算新等级。
  function xpOf(u) {
    var ud = ((u.user || {}).Data || {}).UserData || {};
    return Math.max(0, Math.round(ud.PlayerExperience || 0));
  }
  function rankSamples(u) {
    u.fields = u.fields || {};
    var raw = u.fields.RankSamples;
    var list = [];
    try { list = typeof raw === 'string' ? JSON.parse(raw) : (raw || []); } catch (e) { list = []; }
    return Array.isArray(list) ? list : [];
  }
  function recordRankSample(u, level) {
    level = parseInt(level, 10) || 0;
    if (!level) return;
    var xp = xpOf(u), list = rankSamples(u).filter(function (p) { return p && p.l !== level; });
    list.push({ xp: xp, l: level });
    list.sort(function (a, b) { return a.l - b.l; });
    u.fields = u.fields || {};
    u.fields.PlayerRank = level;
    u.fields.RankSamples = JSON.stringify(list.slice(-40));
  }
  // 用采样点估算当前等级：落在区间内就插值，超出最高点按最后一段的步长外推
  function estimatedLevel(u) {
    var list = rankSamples(u), xp = xpOf(u);
    if (!list.length) return parseInt((u.fields && u.fields.PlayerRank) || 0, 10) || 0;
    var last = list[list.length - 1];
    if (xp <= last.xp) {
      for (var i = list.length - 1; i >= 0; i--) if (xp >= list[i].xp) return list[i].l;
      return list[0].l;
    }
    if (list.length < 2) return last.l;
    var prev = list[list.length - 2];
    var per = (last.xp - prev.xp) / Math.max(1, last.l - prev.l);
    if (!(per > 0)) return last.l;
    return last.l + Math.floor((xp - last.xp) / per);
  }

  function fieldValue(u, name) {
    if (u.fields.hasOwnProperty(name)) return u.fields[name];
    switch (name) {
      case 'Username': return u.username;
      case 'NickName': return u.nickname;
      case 'AccountKind': return u.acctKind;
      case 'IWantNews': case 'EmailVerified': return 'false';
      default: return '';
    }
  }
  function pickFields(u, list) {
    var out = {};
    (parseJson(list, []) || []).forEach(function (f) { out[f] = fieldValue(u, f); });
    return out;
  }
  var lastUser = null;
  // The gunsmith lists every weapon of the game: ones you have not found yet show up with
  // "0 of N parts". That only works if the save carries an entry for each blueprint, which
  // is what this does once per user.
  // The gunsmith lists a blueprint as soon as the station that owns it is high enough;
  // until then the weapon must not exist in the save at all (that is what "locked" means).
  // Running this on every session also picks up the blueprints a station upgrade unlocked,
  // and drops the ones that are still above the current rank.
  function stationRank(u, worker) {
    var st = ((u.user.Hideout || {})[npcName(worker)] || {}).RankInfo || {};
    return st.Rank || 1;
  }
  // In this game the weapon's MK level follows the craft level of its blueprint - the
  // gunsmith card literally says "升级至制作 N" on the weapon. So upgrading the blueprint
  // must raise every copy of that weapon too, otherwise the inventory keeps showing MK1.
  function syncWeaponRanks(u) {
    var items = storageItems(u), craft = {}, changed = 0;
    items.forEach(function (it) {
      if (/^Blueprint\.(Weapon|Gadget|Booster)\./.test(it.ItemID)) craft[it.ItemID.replace(/^Blueprint\./, '')] = it.Rank || 1;
    });
    items.forEach(function (it) {
      // weapons and consumables both carry the craft level of their blueprint: upgrading
      // the blueprint must show up in the inventory right away, without crafting again.
      if (!/^(Weapon|Gadget|Booster)\./.test(it.ItemID)) return;
      var rank = craft[baseId(it.ItemID)];
      if (rank && (it.Rank || 1) < rank) { it.Rank = rank; it.IsNew = true; changed++; }
    });
    if (changed) console.log('[weapons] ' + u.username + ' rank synced for ' + changed + ' item(s)');
  }

  function syncCatalogue(u) {
    syncWeaponRanks(u);          // independent of the economy table, always safe to run
    if (!econ) return 0;
    var items = storageItems(u), have = {}, added = 0;
    items.forEach(function (it) { have[baseId(it.ItemID)] = true; });
    for (var i = items.length - 1; i >= 0; i--) {
      var it = items[i];
      if (!/^Blueprint\./.test(it.ItemID)) continue;
      var c = econ.blueprints[baseId(it.ItemID)];
      if (!c || (it.Count || 0) > 0) continue;         // owned / found parts stay
      if ((c.minRank || 1) > stationRank(u, c.worker)) items.splice(i, 1);   // still locked
    }
    have = {};
    items.forEach(function (it) { have[baseId(it.ItemID)] = true; });
    Object.keys(econ.blueprints).forEach(function (bp) {
      if (have[bp]) return;
      var c = econ.blueprints[bp];
      if ((c.minRank || 1) > stationRank(u, c.worker)) return;
      items.push({ ItemID: bp, Count: 0, Rank: 1, Location: 'Library', IsNew: true });
      added++;
    });
    if (added) console.log('[catalogue] ' + u.username + ' unlocked ' + added);
    return added;
  }

  function needSession(r) {
    var u = userBySession(r);
    if (!u) throw fail(401, 'invalid session');
    syncCatalogue(u);
    lastUser = u;
    return u;
  }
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
  // ---- Quests ----
  // A small server-side quest engine. The quest files ship with the game; the original server
  // activated quests, evaluated server-side conditions and confirmed the client's proposals.
  // The client marks a quest Active+waiting (or a client quest accomplished) and reports it via
  // questUpdate; the reply carries the authoritative state tree and the changed root sections.
  var QUEST_FILES = ['usa', 'africa', 'china', 'eu', 'southamerica', 'arenas', 'challenges', 'daily',
    'extrafreegold', 'locations', 'warfares'];
  var IDLE = 0, ACTIVE = 1, ACCOMPLISHED = 2, DEACTIVATED = 3;
  var questDefs = {}, questNodes = {}, questRoots = [];
  function indexQuest(node, parentPath) {
    if (!node || !node.Name) return;
    var path = parentPath ? parentPath + '/' + node.Name : node.Name;
    questNodes[path] = node;
    (node.Quests || []).forEach(function (child) { indexQuest(child, path); });
  }
  Promise.all(QUEST_FILES.map(function (n) {
    return fetch('data/cloud/quests_quests.' + n + '.json').then(function (r) { return r.text(); })
      .then(function (t) { return JSON.parse(t.replace(/^﻿/, '')); }).catch(function () { return null; });
  })).then(function (roots) {
    roots.forEach(function (root) {
      if (!root || !root.Name) return;
      questDefs[root.Name] = root;
      questRoots.push(root.Name);
      indexQuest(root, '');
    });
  });

  function questState(u) {
    var qs = u.quests = u.quests || {};
    qs.states = qs.states || {}; qs.claimed = qs.claimed || {}; qs.requisites = qs.requisites || {};
    qs.reported = qs.reported || {}; qs.activatedAt = qs.activatedAt || {};
    qs.accomplishedAt = qs.accomplishedAt || {}; qs.finished = qs.finished || {}; qs.reqSent = qs.reqSent || {};
    qs.goalInit = qs.goalInit || {}; qs.waitEnd = qs.waitEnd || {};
    return qs;
  }
  function stateOf(u, path) { return questState(u).states[path] || IDLE; }
  function enabled(node) { return !node.Desc || node.Desc.Accessibility === undefined || node.Desc.Accessibility === 'Enabled'; }
  function isDone(st) { return st === ACCOMPLISHED || st === DEACTIVATED; }
  function hasItem(u, id, location) {
    return storageItems(u).some(function (it) {
      return baseId(it.ItemID) === id && (!location || it.Location === location || it.Location.indexOf(location + '.') === 0);
    });
  }
  function hideoutRank(u, id) {
    var npc = String(id || '').split('.').pop(), h = (u.user.Hideout || {})[npc];
    return h && h.RankInfo ? (h.RankInfo.Rank || 0) : 0;
  }

  // Evaluates one condition for the quest at `path`. Demands the server cannot check (GUI state,
  // equipment details, ...) count as met: the client proposes an activation only after checking
  // them, and rejecting a proposal makes it retry forever.
  // ---- Career statistics ----
  // Sum of the per-mission statistics the client reports at mission end, in the client's own
  // field names (StatKey names, WeaponCategory_<category>, Mission_<type>). The client reads them
  // back as User.Statistics.MissionStatistics; statistics quest goals count from them.
  function career(u) { return (u.career = u.career || {}); }
  function stat(u, key) { return career(u)[key] || 0; }
  var MISSION_TYPE_KEYS = { DEFEND: 'Mission_Defend', ESCORT: 'Mission_Escort', KILL: 'Mission_Kill',
    OBJECTIVES_CARRY_POWER_NODE: 'Mission_CarryPowerNode', OBJECTIVES_CARRY: 'Mission_Carry',
    OBJECTIVES_DONT_ENTER: 'Mission_DontEnter', OBJECTIVES_FIND_OBJECT: 'Mission_FindObject',
    OBJECTIVES_PROGRESS_ACTION: 'Mission_ProgressAction' };
  function missionTypeCount(u, type) { return type && MISSION_TYPE_KEYS[type] ? stat(u, MISSION_TYPE_KEYS[type]) : 0; }
  function challengeCount(u, challenge) {
    switch (challenge) {
      case 'NoHpLost': return stat(u, 'Mission_HPLostZero');
      case 'OnlyMeleeUsed': return stat(u, 'Mission_MeleeOnly');
      case 'HardDifficultyPlayed': return stat(u, 'Mission_HardDifficulty');
      case 'InteractionMinutes': return Math.floor(stat(u, 'Interaction_Seconds') / 60);
      case 'Headshots': return stat(u, 'Violence_Headshots');
      case 'UseGadgets': return Math.floor(stat(u, 'Gadgets_Used'));
      case 'PigsFound': return stat(u, 'Reward_Pig_Found');
      default: return 0;
    }
  }
  // Running totals behind Condition.Gameplay.* goals; those count from the quest's activation.
  function gameplayValue(u, cond) {
    switch (cond._type) {
      case 'Condition.Gameplay.Kills':
        return stat(u, { All: 'Kills', Headshots: 'Violence_Headshots', Traps: 'Kills_Traps' }[cond.Type] || 'Kills');
      case 'Condition.Gameplay.KillsWithWeaponType': return stat(u, 'WeaponCategory_' + cond.WeaponType);
      case 'Condition.Gameplay.KillsWithGadget':
        return storageItems(u).reduce(function (n, it) { return n + (baseId(it.ItemID) === cond.ItemID ? it.Kills || 0 : 0); }, 0);
      case 'Condition.Gameplay.DestroyedObjects': return stat(u, 'Destructible_Objects_Destroyed');
      case 'Condition.Gameplay.RestoredHPs': return Math.floor(stat(u, 'Player_Hp_Healed') * 50);
      case 'Condition.Gameplay.PigsFound': return stat(u, 'Reward_Pig_Found');
      default: return null;
    }
  }
  function isGameplayGoal(cond) { return /^Condition\.Gameplay\./.test(cond._type); }
  function waitKey(path, isDemand, ci) { return path + (isDemand ? '#d' : '#g') + ci; }
  function waitEnd(u, path, isDemand, ci, cond) {
    var w = questState(u).waitEnd, k = waitKey(path, isDemand, ci);
    if (w[k] === undefined) { w[k] = Date.now() + (cond.Seconds || 0) * 1000; save(); }
    return w[k];
  }
  function fmtIso(ms) { return new Date(ms).toISOString().replace('T', ' ').slice(0, 19); }
  function goalInit(u, path, ci, cond) {
    var qs = questState(u), init = qs.goalInit[path] = qs.goalInit[path] || {};
    if (init[ci] === undefined) init[ci] = gameplayValue(u, cond);
    return init[ci];
  }
  function snapshotGoals(u, node, path) {
    var qs = questState(u);
    delete qs.goalInit[path];
    (node.Goals || []).forEach(function (g, ci) { if (isGameplayGoal(g)) goalInit(u, path, ci, g); });
  }
  function addCareer(u, report, success) {
    var c = career(u), st = report.Statistics || {};
    Object.keys(st).forEach(function (k) { if (typeof st[k] === 'number') c[k] = (c[k] || 0) + st[k]; });
    if (!success) return;
    if (!(st.Player_Hp_Lost > 0)) c.Mission_HPLostZero = (c.Mission_HPLostZero || 0) + 1;
    if (report.Difficulty === 2) c.Mission_HardDifficulty = (c.Mission_HardDifficulty || 0) + 1;
    if (st.Kills > 0 && st.WeaponCategory_Melee === st.Kills) c.Mission_MeleeOnly = (c.Mission_MeleeOnly || 0) + 1;
  }

  function conditionMet(u, cond, path, siblings, index, isDemand, ci) {
    var t = cond._type, qs = questState(u);
    switch (t) {
      case 'Condition.Quest.WaitForPrevious':
        for (var i = index - 1; i >= 0; i--) {
          if (!enabled(siblings[i])) continue;
          return isDone(stateOf(u, path.slice(0, path.lastIndexOf('/') + 1) + siblings[i].Name));
        }
        return true;
      case 'Condition.Quest.WaitForChildren':
        return (questNodes[path].Quests || []).filter(enabled).every(function (c) { return isDone(stateOf(u, path + '/' + c.Name)); });
      case 'Condition.Quest.WaitForOther': return isDone(stateOf(u, cond.ID));
      case 'Condition.WaitForever': case 'Condition.Quest.WaitForever': return false;
      case 'Condition.Mission.Accomplished': return !!(u.missionsDone || {})[cond.ID];
      case 'Condition.Mission.KillsByWeaponType': return stat(u, 'WeaponCategory_' + cond.Category) >= (cond.Kills || 0);
      case 'Condition.Mission.SuccesfullMissions': return stat(u, 'Mission_Success') >= (cond.Count || 0);
      case 'Condition.Mission.CompletedMissionType':
        return missionTypeCount(u, cond.MissionType) + missionTypeCount(u, cond.MissionType2) >= (cond.Count || 0);
      case 'Condition.Mission.MissionChallenges': return challengeCount(u, cond.Challenge) >= (cond.Count || 0);
      case 'Condition.Gameplay.Kills': case 'Condition.Gameplay.KillsWithWeaponType': case 'Condition.Gameplay.KillsWithGadget':
      case 'Condition.Gameplay.DestroyedObjects': case 'Condition.Gameplay.RestoredHPs': case 'Condition.Gameplay.PigsFound':
        if (isDemand) return true;
        return gameplayValue(u, cond) - goalInit(u, path, ci, cond) >= (cond.Count || 0);
      case 'Condition.Storage.Contains':
        return hasItem(u, cond.Check === 'Item' ? String(cond.ID).replace(/^Blueprint\./, '') : cond.ID, cond.Location);
      case 'Condition.Production.Started': return !!(u.productionStarted || {})[cond.ID];
      case 'Condition.Upgrade.HasRank': return hideoutRank(u, cond.ID) >= (cond.Rank || 1);
      case 'Condition.Upgrade.Started': return !!(u.upgradesStarted || {})[cond.ID] || hideoutRank(u, cond.ID) >= 2;
      case 'Condition.Daily.WaitUntilTomorrow': {
        var last = qs.accomplishedAt[path];
        return !last || Date.now() - last >= (parseInt(cond.DayLengthSecs, 10) || 86400) * 1000;
      }
      case 'Condition.Mission.DailyMissionFinished': return !!qs.finished[path];
      case 'Condition.Time.WaitFor':
        // Like the game: the countdown starts the first time the condition is checked, which
        // is once the conditions before it hold (they are checked in order).
        return Date.now() + TIMER_GRACE_MS >= waitEnd(u, path, isDemand, ci, cond);
      case 'Condition.Gui.LocationUnlocked': return !!(u.unlockedLocations || {})[cond.Location] || cond.Location === 'USA';
      case 'Condition.Gui.ViewClosed': case 'Condition.Gui.SceneryActive': case 'Condition.Production.ViewOpen':
      case 'Condition.User.AccountExists':
        return true;
      default:
        return !!isDemand; // statistics goals (kills, scores, ...) are not tracked yet
    }
  }
  function allMet(u, conds, path, siblings, index, isDemand) {
    return (conds || []).every(function (c, ci) { return conditionMet(u, c, path, siblings, index, isDemand, ci); });
  }
  function isDaily(node) {
    return (node.Demands || []).some(function (c) { return c._type === 'Condition.Daily.WaitUntilTomorrow'; });
  }
  // Daily sections start over once their day is up.
  function resetSubtree(u, path) {
    var qs = questState(u);
    ['states', 'requisites', 'claimed', 'reported', 'activatedAt', 'finished', 'reqSent', 'goalInit', 'waitEnd'].forEach(function (k) {
      Object.keys(qs[k]).forEach(function (p) { if (p === path || p.indexOf(path + '/') === 0 || p.indexOf(path + '#') === 0) delete qs[k][p]; });
    });
  }

  // Applies one reward on the server side.
  function applyReward(u, rw) {
    var d = u.user.Data = u.user.Data || {};
    switch (rw._type) {
      case 'Reward.Fund':
        if (/Money/i.test(rw.ID || '')) d.Money = (d.Money || 0) + (rw.Amount || 0);
        else d.Gold = (d.Gold || 0) + (rw.Amount || 0);
        break;
      case 'Reward.Item': addStorageItem(u, rw.ID, rw.Amount || 1, 'Inventory'); break;
      case 'Reward.Blueprint': addStorageItem(u, rw.ID, rw.Type === 'Partial' ? 1 : (rw.Amount || 4), 'Library'); break;
      case 'Reward.Hideout': {
        var npc = String(rw.ID || '').split('.').pop(), h = u.user.Hideout = u.user.Hideout || {};
        h[npc] = h[npc] || {};
        h[npc].RankInfo = h[npc].RankInfo || {};
        if (!h[npc].RankInfo.Rank) h[npc].RankInfo.Rank = 1;
        break;
      }
      case 'Reward.Mission':
        if (/\*/.test(rw.ID + rw.Location)) break; // daily missions: the client picks the level itself
        (u.storyEvents = u.storyEvents || {})[rw.Location] = { id: rw.ID, environment: rw.Environment || '', enemyLimit: rw.EnemyLimit || 0 };
        break;
      case 'Reward.UnlockLocation': (u.unlockedLocations = u.unlockedLocations || {})[rw.ID] = true; break;
      default: break; // Gui, Achievement, ... are applied by the client itself
    }
  }
  function addStorageItem(u, id, count, location) {
    var items = storageItems(u), it = items.filter(function (x) { return x.ItemID === id; })[0];
    if (it) it.Count = (it.Count || 0) + count;
    else items.push(item(id, count, location));
  }

  // Runs the quest state machine until nothing changes. Returns the changed root names.
  function evaluateQuests(u) {
    var qs = questState(u), changed = {};
    questRoots.forEach(function (root) {
      if (!enabled(questDefs[root])) return;
      if (stateOf(u, root) === IDLE) { qs.states[root] = ACTIVE; qs.activatedAt[root] = Date.now(); changed[root] = true; }
    });
    function step(node, path, siblings, index) {
      if (!enabled(node)) return false;
      var st = stateOf(u, path), moved = false;
      if (isDone(st) && isDaily(node) && allMet(u, node.Demands, path, siblings, index, true)) {
        resetSubtree(u, path); st = IDLE; moved = true;
      }
      if (st === IDLE && allMet(u, node.Demands, path, siblings, index, true)) {
        qs.states[path] = st = ACTIVE; qs.activatedAt[path] = Date.now(); moved = true;
        snapshotGoals(u, node, path);
        if (!qs.requisites[path]) { (node.Requisites || []).forEach(function (rw) { applyReward(u, rw); }); qs.requisites[path] = true; }
      }
      if (st === ACTIVE) {
        (node.Quests || []).forEach(function (c, i) { if (step(c, path + '/' + c.Name, node.Quests, i)) moved = true; });
        var clientQuest = node.Desc && node.Desc.Control === 'Client';
        var goalsOk = clientQuest ? !!qs.reported[path] : allMet(u, node.Goals, path, siblings, index, false);
        if (goalsOk && path.indexOf('/') > 0) { qs.states[path] = st = ACCOMPLISHED; qs.accomplishedAt[path] = Date.now(); moved = true; }
      }
      // Like the game (Quest.Update): an accomplished quest is deactivated once it has no rewards
      // left to claim. The world map shows a story mission as finished only for deactivated quests.
      if (st === ACCOMPLISHED && (!(node.Rewards || []).length || qs.claimed[path])) {
        qs.states[path] = DEACTIVATED; moved = true;
      }
      return moved;
    }
    for (var pass = 0; pass < 20; pass++) {
      var any = false;
      questRoots.forEach(function (root) {
        if (step(questDefs[root], root, [questDefs[root]], 0)) { any = true; changed[root] = true; }
      });
      if (!any) break;
    }
    return Object.keys(changed);
  }

  // Saved quest tree in the client's own format (Quest.Save): {State, Requisites, Rewards, Quests}.
  var SERVER_REWARDS = /^Reward\.(Fund|Item|Blueprint|Hideout|Mission|UnlockLocation)$/;
  function questStateTree(u) {
    var qs = questState(u), tree = {}, sent = [];
    // Steps that are not active yet but have a running countdown are included (State 0) so the
    // game shows the same countdown.
    var paths = Object.keys(qs.states);
    Object.keys(qs.waitEnd).forEach(function (k) {
      var p = k.slice(0, k.lastIndexOf('#'));
      if (paths.indexOf(p) < 0) paths.push(p);
    });
    paths.forEach(function (path) {
      var parts = path.split('/'), node = null, holder = tree;
      parts.forEach(function (p, i) {
        if (i > 0) holder = node.Quests = node.Quests || {};
        node = holder[p] = holder[p] || {};
      });
      node.State = qs.states[path] || IDLE;
      var def = questNodes[path];
      // Requisites the server applies are always reported as claimed. Client-side ones (GUI unlocks,
      // radio messages, ...) go out unclaimed once so the client applies them, then as claimed.
      if (def && qs.requisites[path] && def.Requisites) {
        node.Requisites = def.Requisites.map(function (rw) { return { reclaimed: SERVER_REWARDS.test(rw._type) || !!qs.reqSent[path] }; });
        sent.push(path);
      }
      ['Demands', 'Goals'].forEach(function (kind) {
        var conds = def && def[kind];
        if (!conds || !conds.some(function (c, ci) { return c._type === 'Condition.Time.WaitFor' && qs.waitEnd[waitKey(path, kind === 'Demands', ci)] !== undefined; })) return;
        node[kind] = conds.map(function (c, ci) {
          var end = qs.waitEnd[waitKey(path, kind === 'Demands', ci)];
          return c._type === 'Condition.Time.WaitFor' && end !== undefined ? { date: fmtIso(end) } : {};
        });
      });
      if (def && def.Goals && def.Goals.some(isGameplayGoal) && qs.goalInit[path]) {
        node.Goals = def.Goals.map(function (g, ci) {
          var out = { complete: isDone(node.State) };
          if (isGameplayGoal(g) && qs.goalInit[path][ci] !== undefined) out.InitCount = qs.goalInit[path][ci];
          return out;
        });
      }
      if (def && qs.claimed[path] && def.Rewards) node.Rewards = def.Rewards.map(function () { return { reclaimed: true }; });
    });
    sent.forEach(function (path) { qs.reqSent[path] = true; });
    return tree;
  }
  function questsBlock(u, changes) { return { State: questStateTree(u), Changes: changes || [] }; }

  function profileDelta(u, changes) {
    var p = fullProfile(u, changes);
    return { Data: { Money: p.Data.Money, Gold: p.Data.Gold, World: p.Data.World, UserData: p.Data.UserData }, Storage: p.Storage, Hideout: p.Hideout, Statistics: p.Statistics, Quests: p.Quests };
  }

  H.questDownload = function () { return ok({ quests: questDefs }); };
  H.questUpdate = function (r) {
    var u = needSession(r), qs = questState(u);
    (parseJson(r.param, []) || []).forEach(function (path) { if (path.indexOf('/') > 0) qs.reported[path] = true; });
    var changes = evaluateQuests(u);
    (parseJson(r.param, []) || []).forEach(function (path) {
      var root = path.split('/')[0];
      if (changes.indexOf(root) < 0) changes.push(root);
    });
    save();
    return ok({ User: profileDelta(u, changes) });
  };
  H.questClaimRewards = function (r) {
    var u = needSession(r), qs = questState(u), path = r.param, def = questNodes[path];
    if (!qs.claimed[path] && def) {
      (def.Rewards || []).forEach(function (rw) { applyReward(u, rw); });
      qs.claimed[path] = true;
    }
    var changes = evaluateQuests(u), root = String(path).split('/')[0];
    if (changes.indexOf(root) < 0) changes.push(root);
    save();
    return ok({ User: profileDelta(u, changes) });
  };
  // ---- Hideout: production, upgrades, shop, storage ----
  // Prices and times come from the game's own settings (tools/read_settings.py). The client
  // queues an order and waits for the server to start it: it only shows progress for products
  // whose StartTime the server has set. Dates use the client JSON library's invariant format.
  // The host hands the economy table over synchronously: loading it through fetch left a
  // window right after a restart where every purchase/upgrade answered "unknown blueprint".
  var econ = window.__dt2Econ || null;
  if (!econ) {
    fetch('data/cloud/hideout_economy.json').then(function (r) { return r.json(); }).then(function (d) { econ = d; })
      .catch(function (e) { console.error('[server] hideout economy missing', e); });
  }

  var ZERO_DATE = '01/01/0001 00:00:00';
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function fmtDate(ms) {
    var d = new Date(ms);
    return pad2(d.getUTCMonth() + 1) + '/' + pad2(d.getUTCDate()) + '/' + d.getUTCFullYear() + ' ' +
      pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes()) + ':' + pad2(d.getUTCSeconds());
  }
  function fmtSpan(sec) {
    sec = Math.max(0, Math.round(sec));
    var days = Math.floor(sec / 86400), s = sec % 86400;
    var hms = pad2(Math.floor(s / 3600)) + ':' + pad2(Math.floor(s / 60) % 60) + ':' + pad2(s % 60);
    return days ? days + '.' + hms : hms;
  }
  function baseId(id) { return String(id).replace(/\.\d+$/, ''); }
  function findItem(u, name) { return storageItems(u).filter(function (it) { return it.ItemID === name; })[0]; }
  function freeName(u, id) {
    if (!findItem(u, id)) return id;
    for (var i = 1; i < 200; i++) if (!findItem(u, id + '.' + i)) return id + '.' + i;
    return 'too-many-items';
  }
  // Pallet items need a slot index (Pallet.0, Pallet.1, ...) or the hideout does not show them.
  function freePalletPos(u) {
    for (var i = 0; i < 10; i++) {
      var pos = 'Pallet.' + i;
      if (!storageItems(u).some(function (it) { return it.Location === pos; })) return pos;
    }
    return 'Pallet.9';
  }
  function placeAt(u, location) { return location === 'Pallet' ? freePalletPos(u) : location; }
  function removeItem(u, name) {
    var items = storageItems(u), i = items.indexOf(findItem(u, name));
    if (i >= 0) items.splice(i, 1);
  }
  function rankCfg(rank) { return econ.ranks[Math.min(Math.max(rank, 1), Object.keys(econ.ranks).length)]; }
  function npcName(id) { return String(id || '').split('.').pop(); }
  function entity(u, npc) {
    var h = u.user.Hideout = u.user.Hideout || {};
    h[npc] = h[npc] || {};
    h[npc].RankInfo = h[npc].RankInfo || {};
    return h[npc];
  }
  function money(u) { return (u.user.Data = u.user.Data || {}); }
  function pay(u, cash, gold) {
    var d = money(u);
    if ((d.Money || 0) < (cash || 0) || (d.Gold || 0) < (gold || 0)) throw fail(400, 'not enough funds');
    d.Money = (d.Money || 0) - (cash || 0);
    d.Gold = (d.Gold || 0) - (gold || 0);
  }
  // GenericSettings.GoldCostForTime with the built-in exchange rates (1 / 20 / 240 / 1000 gold).
  function goldForTime(sec) {
    function lerp(a, b, t) { return a + (b - a) * Math.min(Math.max(t, 0), 1); }
    sec = Math.round(sec);
    if (sec <= 0) return 0;
    if (sec < 60) return 1;
    if (sec < 3600) return Math.ceil(lerp(1, 20, (sec - 60) / 3540));
    if (sec < 86400) return Math.ceil(lerp(20, 240, (sec - 3600) / 82800));
    if (sec < 604800) return Math.ceil(lerp(240, 1000, (sec - 86400) / 518400));
    return 1000;
  }
  function blueprintItem(u, bpId) {
    var cfg = econ && econ.blueprints[bpId], need = (cfg && cfg.parts) || 1;
    return storageItems(u).filter(function (it) {
      return baseId(it.ItemID) === bpId && /^(Library|Inventory|Scientist)$/.test(it.Location) &&
        (it.Count || 0) >= need;
    })[0];
  }
  function blueprintEntry(u, bpId) {
    return storageItems(u).filter(function (it) { return baseId(it.ItemID) === bpId; })[0];
  }
  // Cash and seconds for building (or upgrading to the next rank) a blueprint at `rank`.
  // Storage.Booster.Save() writes "EndTime" with the literal format yyyy-MM-dd HH:mm:ss
  // (recovered from libil2cpp: literal 0x4245f48). Local time, no timezone suffix.
  var TZ_OFFSET = (function () {
    var v = parseFloat(window.__dt2TzOffset);
    return isNaN(v) ? 8 : v;          // player's timezone, hours east of UTC
  })();
  function fmtEndTime(ms) {
    var d = new Date(ms);          // 客户端按 UTC 解析，这里直接写 UTC 墙上时间
    function p2(n) { return (n < 10 ? '0' : '') + n; }
    return d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate()) + ' ' +
      p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()) + ':' + p2(d.getUTCSeconds());
  }
  // EndTime 统一按 UTC 的 "YYYY-MM-DD HH:MM:SS" 存（客户端就是这么解析的）
  function parseEndTime(t) {
    var m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(String(t || ''));
    if (!m) return 0;
    return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  }

  // 到期助剂：HUD 靠 EndTime 判断是否显示，但加成效果只要还挂在 Equip.Boosters.* 上就会生效，
  // 客户端不会自己摘下来，所以由这里收回。
  function sweepBoosters(u) {
    var now = Date.now(), moved = [];
    storageItems(u).forEach(function (it) {
      if (!/^Equip\.Boosters\./.test(String(it.Location || ''))) return;
      var end = parseEndTime(it.EndTime);
      if (end && end <= now) {
        it.Location = 'Inventory';
        delete it.EndTime;
        if (!(it.Count > 0)) it.Count = 0;
        moved.push(baseId(it.ItemID));
      }
    });
    return moved;
  }

  // 供 tools/booster-test.js 离线验证（浏览器里也保留，便于排查）
  try { window.__dt2SweepBoosters = sweepBoosters; } catch (e) {}

  function boosterSeconds(itemId) {
    if (/-Permanent$/.test(itemId)) return 10 * 365 * 86400;
    var m = /-(\d+)([hd])$/.exec(itemId);
    if (!m) return 3600;
    return m[2] === 'd' ? parseInt(m[1], 10) * 86400 : parseInt(m[1], 10) * 3600;
  }

  function maxRank() {
    var keys = econ && econ.ranks ? Object.keys(econ.ranks) : [];
    var max = 1;
    keys.forEach(function (k) { var n = parseInt(k, 10); if (n > max) max = n; });
    return max;
  }

  function workCost(bpId, rank, upgrade) {
    var cfg = econ.blueprints[bpId], weapon = npcName(cfg.worker) === 'Gunsmith';
    var set = upgrade ? rankCfg(rank + 1)[weapon ? 'weapons' : 'consUpgrade'] : rankCfg(rank)[weapon ? 'weapons' : 'consProduction'];
    return { cash: Math.round(set.cash * cfg.coef), time: Math.round(set.time * cfg.coef) };
  }

  // 蓝图"集齐"的那一刻，把它的制作等级钉成当前工位等级（3 级枪械师买撬棒 → 制作 3）。
  // 之后工位再怎么升，这张图纸都不跟着变，只能靠 productionUpgrade 往上练。
  function stampCraftLevel(u, entry, cfg) {
    if (!entry || !cfg) return;
    var cap = Math.max(1, stationRank(u, cfg.worker));
    if ((entry.Rank || 1) < cap) { entry.Rank = cap; entry.IsNew = true; }
  }

  function queues(u) { return (u.queues = u.queues || {}); }
  function queueOf(u, npc) { return (queues(u)[npc] = queues(u)[npc] || []); }
  function queueEnd(q) {
    var last = q[q.length - 1];
    return last ? Math.max(Date.now(), last.start + last.dur * 1000) : Date.now();
  }
  function restartQueue(q) {
    var t = Date.now();
    q.forEach(function (p, i) {
      if (i === 0 && p.start <= t) { t = p.start + p.dur * 1000; return; }
      p.start = Math.max(t, Date.now()); t = p.start + p.dur * 1000;
    });
  }
  function completeProduct(u, p) {
    var it = findItem(u, p.ItemID);
    if (p.upgrade) {
      // Sending the blueprint to "Library" made it disappear from the tech screen, which is
      // why the upgraded item never showed up and the old one could not be upgraded again.
      if (it) { it.Rank = (it.Rank || 1) + 1; it.Location = p.TargetStorage || 'Scientist'; it.IsNew = true; }
    } else if (it) {
      var cfg = econ.blueprints[p.bp] || {}, counts = cfg.produceCounts || [];
      var add = p.amount || counts[Math.min(it.Rank || 1, counts.length) - 1] || 1;
      if (p.merge) {
        it.Count = (it.Count || 0) + add;          // same stack, just more of them
        it.Rank = Math.max(it.Rank || 1, p.rank || 1);
      } else {
        it.Location = placeAt(u, p.TargetStorage);
        it.Count = add;
        it.Rank = p.rank || it.Rank || 1;
      }
      it.IsNew = true;
    }
  }
  function cancelProduct(u, p) {
    var it = findItem(u, p.ItemID), progress = Math.min(Math.max((Date.now() - p.start) / (p.dur * 1000 || 1), 0), 1);
    money(u).Money = (money(u).Money || 0) + Math.round(p.cost * (1 - progress) / 10) * 10;
    if (p.upgrade) { if (it) it.Location = 'Library'; } else removeItem(u, p.ItemID);
  }
  function completeNpcUpgrade(u, npc) {
    var e = entity(u, npc), up = (u.npcUpgrades || {})[npc];
    if (!up) return;
    e.RankInfo.Rank = (e.RankInfo.Rank || 0) + 1;
    delete u.npcUpgrades[npc];
  }
  // Finishes every timer that has run out.
  // The client asks about a second before a timer runs out and does not ask again, so allow a margin.
  var TIMER_GRACE_MS = 3000;
  function processTimers(u) {
    sweepBoosters(u);
    var now = Date.now() + TIMER_GRACE_MS;
    Object.keys(queues(u)).forEach(function (npc) {
      var q = queueOf(u, npc);
      while (q.length && q[0].start + q[0].dur * 1000 <= now) completeProduct(u, q.shift());
    });
    Object.keys(u.npcUpgrades || {}).forEach(function (npc) {
      var up = u.npcUpgrades[npc];
      if (up.start + up.dur * 1000 <= now) completeNpcUpgrade(u, npc);
    });
  }
  // Hideout block as the client reads it: RankInfo plus the production queue of each worker.
  function hideoutOut(u) {
    var out = {};
    Object.keys(u.user.Hideout || {}).forEach(function (npc) {
      var e = u.user.Hideout[npc], up = (u.npcUpgrades || {})[npc];
      out[npc] = { RankInfo: { Rank: e.RankInfo ? e.RankInfo.Rank || 0 : 0,
        UpgradeStart: up ? fmtDate(up.start) : ZERO_DATE, UpgradeDuration: fmtSpan(up ? up.dur : 0) } };
    });
    Object.keys(queues(u)).forEach(function (npc) {
      if (!out[npc]) return;   // stray queue names (item ids, numbers) never reach the client
      out[npc].Queue = queueOf(u, npc).map(function (p) {
        return { ItemID: p.ItemID, TargetStorage: p.TargetStorage, StartTime: fmtDate(p.start), Duration: fmtSpan(p.dur) };
      });
    });
    return out;
  }
  function hideoutReply(u) {
    syncCatalogue(u);
    var changes = evaluateQuests(u);
    save();
    return ok({ User: profileDelta(u, changes) });
  }

  H.productionNewOrder = function (r) {
    var u = needSession(r), bpId = baseId(r.param), cfg = econ && econ.blueprints[bpId], bp = blueprintItem(u, bpId);
    if (!cfg || !bp) return fail(400, 'unknown blueprint');
    var npc = npcName(cfg.worker), counts = cfg.produceCounts || [];
    // 生产只决定“初始等级”：新武器直接以工位等级出厂（3 级枪械师出 MK3），
    // 之后仍可以继续升级（productionUpgrade 从这一级往上练）。
    // 图纸等级同步到这个出厂等级，否则商店卡片会一直显示“升级至制作 2”。
    // 出厂等级 = 图纸的制作等级（集齐那一刻已经钉好，之后工位升级不影响它）
    var rank = Math.max(1, bp.Rank || 1);
    var cost = workCost(bpId, rank, false);
    var amount = counts[Math.min(rank, counts.length) - 1] || 1;
    pay(u, cost.cash, 0);

    // Weapons are separate instances; consumables are one stack, so producing more of a
    // gadget you already own must top that stack up (and raise it to the new craft level)
    // instead of creating "Grenade.1" that the client merges and shows at the old rank.
    var base = bpId.replace(/^Blueprint\./, ''), merge = false, name;
    var existing = /^Weapon\./.test(base) ? null : findItem(u, base);
    if (existing) {
      name = existing.ItemID;
      merge = true;
      existing.Rank = Math.max(existing.Rank || 1, rank);
      existing.IsNew = true;
    } else {
      name = freeName(u, base);
      storageItems(u).push({ ItemID: name, Count: 1, Rank: rank, Location: 'Factory', IsNew: false });
    }

    var q = queueOf(u, npc);
    q.push({ ItemID: name, TargetStorage: 'Pallet', start: queueEnd(q), dur: cost.time, cost: cost.cash, bp: bpId, merge: merge, amount: amount, rank: rank });
    (u.productionStarted = u.productionStarted || {})[bpId] = true;
    return hideoutReply(u);
  };
  // The client upgrades two different things: a blueprint (tech research, param
  // "Blueprint.Weapon.X") and the equipment itself (param "Weapon.X" / "Gadget.X").
  // Both use the same command, so accept either and work out the recipe from the id.
  H.productionUpgrade = function (r) {
    var u = needSession(r);
    var bare = baseId(String(r.param || ''));
    var cfgId = /^Blueprint\./.test(bare) ? bare : 'Blueprint.' + bare;
    var cfg = econ && econ.blueprints[cfgId];
    if (!cfg && econ && econ.blueprints[bare]) { cfgId = bare; cfg = econ.blueprints[bare]; }
    if (!cfg) return fail(400, 'unknown blueprint');

    var item = findItem(u, bare) || findItem(u, cfgId) || blueprintItem(u, cfgId) || blueprintItem(u, bare);
    if (!item) return fail(400, 'unknown item');
    if ((item.Rank || 1) >= maxRank()) return fail(400, 'max rank');

    // The upgrade belongs to the station that owns the recipe - the same station whose
    // production screen the player clicked (Gui.Production.<Station>.Selected in the
    // client's own data): weapons -> Gunsmith, bandage -> Medic, grenade -> Engineer.
    var worker = npcName(cfg.worker) || 'Tech';
    var q = queueOf(u, worker);
    for (var qi = 0; qi < q.length; qi++) if (q[qi].ItemID === item.ItemID) return hideoutReply(u);

    var cost = workCost(cfgId, item.Rank || 1, true);
    pay(u, cost.cash, 0);
    q.push({ ItemID: item.ItemID, TargetStorage: item.Location, start: Date.now(), dur: cost.time, cost: cost.cash, bp: cfgId, upgrade: true });
    (u.upgradesStarted = u.upgradesStarted || {})[cfgId] = true;
    return hideoutReply(u);
  };
  H.productionUpdate = function (r) { var u = needSession(r); processTimers(u); return hideoutReply(u); };
  // Request fields: worker and item id (param / param2, either order), cancel flag in data.
  H.productionFinish = function (r) {
    var u = needSession(r), cancel = /true/i.test(String(r.data)), q = null, i = -1;
    // The client sends worker and item in either order - and sometimes only the item, so
    // look through every queue for that id instead of trusting the worker argument.
    [[r.param2, r.param], [r.param, r.param2]].some(function (pair) {
      var cand = (u.queues || {})[npcName(pair[1])] || [];
      cand.forEach(function (p, k) { if (p.ItemID === pair[0]) i = k; });
      if (i >= 0) { q = cand; return true; }
      return false;
    });
    if (i < 0) {
      var all = queues(u);
      Object.keys(all).some(function (name) {
        var cand = all[name];
        for (var k = 0; k < cand.length; k++) {
          if (cand[k].ItemID === r.param || cand[k].ItemID === r.param2) { q = cand; i = k; return true; }
        }
        return false;
      });
    }
    if (i < 0) return hideoutReply(u);
    var p = q[i];
    if (cancel) cancelProduct(u, p);
    else {
      pay(u, 0, goldForTime((p.start + p.dur * 1000 - Date.now()) / 1000));
      completeProduct(u, p);
    }
    q.splice(i, 1);
    restartQueue(q);
    return hideoutReply(u);
  };
  H.productionHideoutUpgrade = function (r) {
    var u = needSession(r), npc = npcName(r.param), e = entity(u, npc);
    var coef = (econ.npcs['Hideout.NPC.' + npc] || { coef: 1 }).coef, set = rankCfg((e.RankInfo.Rank || 0) + 1).npc;
    var cost = Math.round(set.cash * coef);
    pay(u, cost, 0);
    (u.npcUpgrades = u.npcUpgrades || {})[npc] = { start: Date.now(), dur: Math.round(set.time * coef), cost: cost };
    (u.upgradesStarted = u.upgradesStarted || {})['Hideout.NPC.' + npc] = true;
    return hideoutReply(u);
  };
  H.productionHideoutFinish = function (r) {
    var u = needSession(r), npc = npcName(r.param), up = (u.npcUpgrades || {})[npc];
    if (up) {
      if (/true/i.test(r.param2)) { money(u).Money = (money(u).Money || 0) + up.cost; delete u.npcUpgrades[npc]; }
      else { pay(u, 0, goldForTime((up.start + up.dur * 1000 - Date.now()) / 1000)); completeNpcUpgrade(u, npc); }
    }
    return hideoutReply(u);
  };

  H.transBuyItem = function (r) {
    var u = needSession(r), bpId = baseId(r.param), cfg = econ && econ.blueprints[bpId];
    if (!cfg) return fail(400, 'unknown blueprint');
    var smuggler = ((u.user.Hideout || {}).Smuggler || {}).RankInfo || {};
    var price = Math.round(cfg.price * (1 - Math.min(Math.max(rankCfg(smuggler.Rank || 1).discount, 0), 1)));
    // Boosters are a timed buff, not an item, and the field the HUD reads is still unknown.
    // Answer with a clear error instead of taking the gold and doing nothing.
    if (/^Blueprint\.Booster\./.test(bpId)) {
      // Boosters are Storage.Booster items: same item fields plus EndTime. The HUD reads
      // IsActive (EndTime vs now) from the equipped slot, so the buy hands over the item
      // already running.
      var itemId = bpId.replace(/^Blueprint\./, '');
      var secs = boosterSeconds(itemId);
      var nowMs = Date.now(), endMs = nowMs + secs * 1000;
      // One slot per effect (Money / Damage / Speed / BaseHealth): buying another duration of
      // the same effect extends the running one instead of adding a second icon.
      var kind = (itemId.split('.')[1] || '').split('-')[0];
      var same = storageItems(u).filter(function (x) {
        return /^Booster\./.test(x.ItemID) && (x.ItemID.split('.')[1] || '').split('-')[0] === kind;
      })[0];
      var slot = null;
      for (var bi = 0; bi < 10 && !slot; bi++) {
        var taken = storageItems(u).some(function (x) { return x.Location === 'Equip.Boosters.' + bi && x !== same; });
        if (!taken) slot = 'Equip.Boosters.' + bi;
      }
      if (same) {
        var prev = parseEndTime(same.EndTime);
        same.EndTime = fmtEndTime(Math.max(prev, nowMs) + secs * 1000);
        same.IsNew = true;
        if (slot) same.Location = slot;
      } else {
        storageItems(u).push({ ItemID: itemId, Count: 1, Rank: 1, Location: slot || 'Inventory',
          EndTime: fmtEndTime(endMs), IsNew: true });
      }
      var bentry = blueprintEntry(u, bpId);
      if (bentry) bentry.Count = Math.max(bentry.Count || 0, cfg.parts || 1);
      return hideoutReply(u);
    }
    pay(u, cfg.priceCurrency === 2 ? 0 : price, cfg.priceCurrency === 2 ? price : 0);

    // A blueprint is bought as "parts": the entry exists from the start with Count 0, buying
    // fills it up. Buying something else still drops the finished item on a pallet.
    if (/^Blueprint\./.test(bpId)) {
      var entry = blueprintEntry(u, bpId);
      if (!entry) {
        entry = { ItemID: bpId, Count: 0, Rank: 1, Location: 'Library', IsNew: true };
        storageItems(u).push(entry);
      }
      var wasComplete = (entry.Count || 0) >= (cfg.parts || 1);
      entry.Count = Math.max(entry.Count || 0, cfg.parts || 1);
      entry.IsNew = true;
      if (!wasComplete) stampCraftLevel(u, entry, cfg);
      if (!/^(Library|Inventory|Scientist)$/.test(entry.Location)) entry.Location = 'Library';
      return hideoutReply(u);
    }
    var counts = cfg.produceCounts || [];
    storageItems(u).push({ ItemID: freeName(u, bpId.replace(/^Blueprint\./, '')), Count: counts[0] || 1, Rank: 1, Location: freePalletPos(u), IsNew: true });
    return hideoutReply(u);
  };
  H.transCompleteBlueprint = function (r) {
    var u = needSession(r), bpId = baseId(r.param), cfg = econ && econ.blueprints[bpId];
    // Buying the missing parts is exactly what you do with an *incomplete* blueprint, so look
    // it up without the "all parts found" requirement that producing/upgrading needs.
    var bp = blueprintEntry(u, bpId) || blueprintItem(u, bpId);
    if (!cfg || !bp) return fail(400, 'unknown blueprint');
    var missing = Math.max(0, (cfg.parts || 1) - (bp.Count || 0)), price = Math.round(cfg.price * missing / (cfg.parts || 1));
    pay(u, cfg.priceCurrency === 2 ? 0 : price, cfg.priceCurrency === 2 ? price : 0);
    if ((bp.Count || 0) < (cfg.parts || 1)) stampCraftLevel(u, bp, cfg);
    bp.Count = cfg.parts || 1;
    return hideoutReply(u);
  };
  H.transExchange = function (r) {
    var u = needSession(r), gold = Math.max(0, parseInt(r.param, 10) || 0);
    pay(u, 0, gold);
    money(u).Money = (money(u).Money || 0) + gold * 300;
    return hideoutReply(u);
  };
  // What the original server did after storage changes (UserStorage.CloudSim_AutoReEquipGadgets):
  // Painkillers go to the first gadget slot, spare copies of equipped gadgets join their slot.
  function autoEquipGadgets(u) {
    var items = storageItems(u);
    function inSlot(i) { return items.filter(function (it) { return it.Location === 'Equip.Gadgets.' + i; })[0]; }
    function merge(it, slot) {
      var cur = inSlot(slot);
      if (!cur) { it.Location = 'Equip.Gadgets.' + slot; return; }
      if (baseId(cur.ItemID) !== baseId(it.ItemID)) return;
      cur.Count = (cur.Count || 0) + (it.Count || 0);
      items.splice(items.indexOf(it), 1);
    }
    items.filter(function (it) { return it.Location === 'Inventory' && baseId(it.ItemID) === 'Gadget.Bandage'; })
      .forEach(function (it) { merge(it, 0); });
    [1, 2].forEach(function (slot) {
      var cur = inSlot(slot);
      if (!cur) return;
      items.filter(function (it) { return it.Location === 'Inventory' && baseId(it.ItemID) === baseId(cur.ItemID); })
        .forEach(function (it) { merge(it, slot); });
    });
  }
  // Collected weapons go to the first free weapon slot (Equip.Weapons.0-2). The client moves them
  // to Inventory and expects the server to equip them; the Gunsmith's CollectWeapon quest waits for
  // the weapon in Equip and keeps the production view open until then.
  function autoEquipWeapons(u) {
    var items = storageItems(u);
    items.filter(function (it) { return it.Location === 'Inventory' && /^Weapon\./.test(it.ItemID); }).forEach(function (it) {
      for (var slot = 0; slot < 3; slot++) {
        var pos = 'Equip.Weapons.' + slot;
        if (!items.some(function (x) { return x.Location === pos; })) { it.Location = pos; return; }
      }
    });
  }
  H.storageMoveItems = function (r) {
    var u = needSession(r);
    (parseJson(r.param, []) || []).forEach(function (m) {
      var it = findItem(u, m.name);
      if (!it) return;
      if (m.count && m.count < it.Count) {
        it.Count -= m.count;
        storageItems(u).push({ ItemID: freeName(u, baseId(it.ItemID)), Count: m.count, Rank: it.Rank, Location: m.to, IsNew: false });
      } else it.Location = m.to;
    });
    autoEquipGadgets(u);
    autoEquipWeapons(u);
    return hideoutReply(u);
  };
  H.storageSeenItem = function (r) {
    var u = needSession(r);
    (parseJson(r.param, []) || []).forEach(function (name) { var it = findItem(u, name); if (it) it.IsNew = false; });
    save();
    return ok({});
  };
  // ---- World map ----
  // Warfare / arena events: definitions ship with the game (GlobalEvents) but without missions;
  // the original server picked levels for them from LevelSets + MissionDescriptor.
  var worldDefs = null;
  Promise.all(['world_globalevents', 'world_levelsets', 'missions_missiondescriptor'].map(function (n) {
    return fetch('data/cloud/' + n + '.json').then(function (r) { return r.text(); }).then(function (t) { return JSON.parse(t.replace(/^﻿/, '')); });
  })).then(function (d) { worldDefs = { events: d[0], levelSets: d[1], missions: d[2] }; })
    .catch(function (e) { console.error('[server] world definitions missing', e); });

  function pick(list) { return list[Math.floor(Math.random() * list.length)]; }
  function generateMission(location) {
    var set = worldDefs.levelSets[location];
    if (!set) return null;
    var levels = Object.keys(set).filter(function (l) { return worldDefs.missions[l]; });
    if (!levels.length) return null;
    var level = pick(levels), allowed = set[level].Gameplays || [];
    var keys = Object.keys(worldDefs.missions[level].Gameplays || {}).filter(function (k) {
      return allowed.some(function (p) { return p.slice(-1) === '*' ? k.indexOf(p.slice(0, -1)) === 0 : k === p; });
    });
    if (!keys.length) return null;
    var envs = (set[level].Environments || []).filter(function (e) { return e !== 'SPECIFIC'; });
    return { id: 'Mission.' + level + '.' + pick(keys), environment: envs.length ? pick(envs) : '', enemyLimit: 0 };
  }

  var WARFARE_ACTIVE = 3, MISSIONS_PER_EVENT = 3;
  function ensureGeneratedEvents(u) {
    if (!worldDefs || (u.generated && u.generated.version === 1)) return;
    var gen = { version: 1, Warfare: {}, Arena: {} };
    Object.keys(worldDefs.events.Warfare || {}).slice(0, WARFARE_ACTIVE).forEach(function (id) {
      var def = JSON.parse(JSON.stringify(worldDefs.events.Warfare[id])), missions = [];
      for (var i = 0; i < MISSIONS_PER_EVENT; i++) { var m = generateMission(def.location); if (m) missions.push(m); }
      def.missions = missions;
      gen.Warfare[id] = def;
    });
    Object.keys(worldDefs.events.Arena || {}).forEach(function (id) {
      var def = JSON.parse(JSON.stringify(worldDefs.events.Arena[id]));
      var m = generateMission(def.location);
      def.missions = m ? [m] : [];
      gen.Arena[id] = def;
    });
    u.generated = gen;
    save();
  }

  function farDate(days) { return new Date(Date.now() + days * 864e5).toISOString().replace('T', ' ').slice(0, 19); }

  function worldEvents(u) {
    var events = { Story: {}, Warfare: {}, Arena: {} };
    ensureGeneratedEvents(u);
    if (u.generated) {
      ['Warfare', 'Arena'].forEach(function (type) {
        Object.keys(u.generated[type]).forEach(function (id) {
          var e = JSON.parse(JSON.stringify(u.generated[type][id]));
          e.status = 'Active'; e.startAt = farDate(-1); e.endAt = farDate(3650);
          events[type][id] = e;
        });
      });
    }
    // Story missions are not sent: the game builds its story pins from the quests itself
    // (Stories.CreateEvents) and shows a mission as finished once its quest is deactivated.
    return events;
  }

  H.worldGet = function (r) {
    var u = needSession(r);
    return ok({ World: JSON.stringify({ locations: {}, events: worldEvents(u), updated: now() }) });
  };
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
  // ---- Other hosts ----
  function facebookGraph(req) {
    var token = req.query.get('access_token') || '';
    var uid = token.replace(/^offline-/, '');
    return {
      body: JSON.stringify({
        id: uid, name: 'Survivor', first_name: 'Survivor', last_name: '', gender: 'male', age_range: { min: 21 }, installed: true,
        currency: { user_currency: 'USD', currency_exchange_inverse: 1, usd_exchange_inverse: 1 },
        picture: { data: { is_silhouette: true, url: '' } }
      })
    };
  }
  // ---- All other official endpoints -------------------------------------
  // The client still asks the real CDN for store pages and friends. Instead of 404ing we
  // answer with something usable, so every screen in the game opens.
  function productPage(url) {
    var m = /\/iap\/products\/([^/?#]+)\.html/.exec(url || '');
    var sku = m ? m[1] : 'product';
    var price = (sku.match(/_(\d{2})(\d{2})USD/) || []);
    var usd = price.length ? '$' + price[1] + '.' + price[2] : '';
    var label = sku.replace(/_\d+USD$/, '').replace(/_/g, ' ');
    var title = /^Gold/i.test(label) ? '金币包' : /^Money/i.test(label) ? '金钱包' : label;
    return { status: 200, body: '<!doctype html><html><head><meta charset="utf-8">' +
      '<style>html,body{margin:0;height:100%;background:#0b0c0d;color:#e8d9ae;' +
      'font:14px/1.6 "Microsoft YaHei",sans-serif;display:flex;align-items:center;justify-content:center}' +
      '.b{text-align:center;padding:18px}.t{font-size:16px;letter-spacing:1px}.p{margin-top:6px;color:#c8a24a;font-size:22px}' +
      '.s{margin-top:4px;color:#8d949a;font-size:12px}</style></head><body><div class="b">' +
      '<div class="t">' + title + '</div><div class="p">' + (usd || '—') + '</div>' +
      '<div class="s">' + sku + '</div></div></body></html>',
      headers: { 'Content-Type': 'text/html; charset=utf-8' } };
  }

  function redeemCommand(r) {
    var u = needSession(r);
    var raw = String(r.param || r.data || r.param2 || '').trim();
    var code = raw.toUpperCase();
    var table = window.__dt2Codes || {};
    var def = table[code];
    if (!code) return fail(400, 'missing code');
    if (!def) return fail(404, 'invalid code');
    var used = (u.redeemed = u.redeemed || {});
    if (def.once !== false && used[code]) return fail(409, 'already redeemed');
    used[code] = now();
    if (def.gold) money(u).Gold = (money(u).Gold || 0) + def.gold;
    if (def.money) money(u).Money = (money(u).Money || 0) + def.money;
    (def.items || []).forEach(function (it) {
      storageItems(u).push({
        ItemID: String(it.id), Count: it.count || 1, Rank: it.rank || 1,
        Location: it.location || freePalletPos(u), IsNew: true
      });
    });
    save();
    return ok({ Gold: money(u).Gold || 0, Money: money(u).Money || 0, Code: code });
  }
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
  // ---- Hook used by the settings panel (game/display.js) ----
  // Only exposes whether a mission is running, so the panel can hide itself. Gold is handed
  // out from the server admin console now, not from the client.
  window.DT2Cheat = {
    inMission: function () { return inMission; }
  };
})();
