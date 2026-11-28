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