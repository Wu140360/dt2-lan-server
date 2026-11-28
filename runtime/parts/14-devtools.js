  // ---- Hook used by the settings panel (game/cheats.js) ----
  // Credits gold to the signed-in player and returns the new balance, or null when nobody
  // has signed in yet. The client picks the change up on its next synchronise.
  window.DT2Cheat = {
    inMission: function () { return inMission; },
    gold: function (amount) {
      var u = lastUser;
      if (!u) {
        var pks = Object.keys(db.users);
        u = pks.length ? db.users[pks[pks.length - 1]] : null;
      }
      if (!u) return null;
      var d = u.user.Data = u.user.Data || {};
      var add = Math.max(0, Math.floor(Number(amount) || 0));
      d.Gold = (d.Gold || 0) + add;
      try { evaluateQuests(u); } catch (e) {}
      save();
      return d.Gold;
    }
  };