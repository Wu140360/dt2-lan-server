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
    var d = new Date(ms + TZ_OFFSET * 3600 * 1000);
    function p2(n) { return (n < 10 ? '0' : '') + n; }
    return d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate()) + ' ' +
      p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()) + ':' + p2(d.getUTCSeconds());
  }
  // "YYYY-MM-DD HH:MM:SS" 是玩家本地时间（= UTC + TZ_OFFSET 小时）
  function parseEndTime(t) {
    var m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(String(t || ''));
    if (!m) return 0;
    return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) - TZ_OFFSET * 3600 * 1000;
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
        var prev = (Date.parse(String(same.EndTime || '').replace(/-/g, '/') + ' GMT' +
          (TZ_OFFSET >= 0 ? '+' : '-') + Math.abs(TZ_OFFSET)) || 0) - TZ_OFFSET * 3600 * 1000;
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