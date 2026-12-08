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