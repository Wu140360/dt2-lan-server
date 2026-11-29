  // ---- Hook used by the settings panel (game/display.js) ----
  // Only exposes whether a mission is running, so the panel can hide itself. Gold is handed
  // out from the server admin console now, not from the client.
  window.DT2Cheat = {
    inMission: function () { return inMission; }
  };
