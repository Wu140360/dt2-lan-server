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