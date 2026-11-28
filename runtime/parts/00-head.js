// Local stand-in for the Madfinger cloud services used by Dead Trigger 2.
// Requests arrive decoded from net.js; state is kept in localStorage so progress persists.
(function () {
  'use strict';
  var log = window.DT2Net.log;
  var STORE_KEY = 'dt2_offline_server_v1';