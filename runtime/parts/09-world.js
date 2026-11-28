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