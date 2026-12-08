'use strict';
// Game bridge: the WebGL client posts {url, host, method, json}; the sandbox answers.
const fs = require('fs');
const path = require('path');
const shim = require('../shim');
const { DATA } = require('../store');
const { reply, readJson } = require('../http-util');
const { player } = require('../guards');

// ---- 竞技场成绩 ----
// 客户端结算（missionEnd）里带统计；竞技场按分数/时间/击杀排行。
// 原始结算同时写一份 missions.log，便于以后核对字段。
function arenaFile() { return path.join(DATA, 'arena.json'); }

function readArena() {
  try { return JSON.parse(fs.readFileSync(arenaFile(), 'utf8')) || []; } catch (e) { return []; }
}

function recordMission(user, json) {
  try {
    fs.appendFileSync(path.join(DATA, 'raw-missions.log'),
      new Date().toISOString() + ' ' + user + ' ' + String(json.cmd || '') + ' ' +
      JSON.stringify(json).slice(0, 20000) + '\n');
  } catch (e) {}

  // 结算可能直接发 missionEnd，也可能包在 batchCommand 的 param 数组里
  const subs = [];
  if (Array.isArray(json.param)) json.param.forEach((x) => subs.push(x));
  else if (typeof json.param === 'string' && json.param.trim().startsWith('[')) {
    try { JSON.parse(json.param).forEach((x) => subs.push(x)); } catch (e) {}
  } else subs.push(json);

  subs.forEach((sub) => {
    if (!sub || !/missionend/i.test(String(sub.cmd || ''))) return;
    let report = sub.param2;
    if (typeof report === 'string') { try { report = JSON.parse(report); } catch (e) { report = null; } }
    const id = String(sub.param || '');
    const st = (report && report.Statistics) || {};
    if (!/arena/i.test(id)) return;                     // 只记竞技场
    const rows = readArena();
    rows.push({
      user, mission: id, at: Date.now(),
      result: (report && report.Result) || '',
      score: Number(st.TotalScore || st.Score || st.ArenaScore || 0) || 0,
      kills: Number(st.Kills || 0) || 0,
      waves: Number(st.Arena_Waves || st.Waves || 0) || 0,
      time: Number(st.Mission_Time || st.TotalTime || st.Time || 0) || 0,
      raw: Object.keys(st).length ? undefined : undefined,
      stats: st,
    });
    try { fs.writeFileSync(arenaFile(), JSON.stringify(rows.slice(-500))); } catch (e) {}
  });
}

async function handleGame(req, res, url) {
  const p = url.pathname;

  if (p === '/api/route') {
    const user = player(req, res); if (!user) return true;
    const body = await readJson(req);
    if (!body) return reply(res, 400, { status: 400, body: '{"httpResult":{"code":400}}' }, req);
    // 请求里命令可能出现在 cmd / url / path 任一位置，拼一起判断
    const hay = [String((body.json && body.json.cmd) || ''), String(body.url || ''),
                 String(body.path || ''), String(body.query || '')].join(' ');
    const cmd = String((body.json && body.json.cmd) || '') || String(body.url || body.path || '').split('/').pop();
    // 样本抓取：前 200 条记录请求结构，便于确认客户端到底发了什么
    try {
      const dbg = path.join(DATA, 'raw-route.log');
      let n = 0; try { n = fs.readFileSync(dbg, 'utf8').split('\n').length; } catch (e) { n = 0; }
      if (n < 200) {
        fs.appendFileSync(dbg, JSON.stringify({ t: new Date().toISOString(), user, cmd,
          url: String(body.url || '').slice(0, 120), path: String(body.path || ''),
          keys: body.json ? Object.keys(body.json) : [], param: String(body.json && body.json.param || '').slice(0, 80) }) + '\n');
      }
    } catch (e) {}
    if (/missionend/i.test(hay)) { try { recordMission(user, body.json || {}); } catch (e) {} }
    // 资料类请求常开记录（等级/昵称可能就藏在这些里）
    if (/setUsrDataList|setUsrPerProductData|playerSynchro|updateUser|setNick/i.test(hay)) {
      try {
        fs.appendFileSync(path.join(DATA, 'profile.log'),
          new Date().toISOString() + ' ' + user + ' ' + cmd + ' ' +
          JSON.stringify(body.json || {}).slice(0, 600) + '\n');
      } catch (e) {}
    }
    const out = shim.route(user, body);
    // 未实现的云命令记一份，便于逆向"客户端想要什么"
    if (out && (out.status === 404 || /unknown api/i.test(String(out.body || '')))) {
      try {
        fs.appendFileSync(path.join(DATA, 'unknown.log'), new Date().toISOString() + ' ' + user + ' ' +
          cmd + ' ' + String(body.host || '') + String(new URL(body.url || 'http://x/').pathname) + '\n');
      } catch (e) {}
    }
    if (shim.trace()) {
      const cmd = body.json && body.json.cmd;
      console.log('[route] ' + user + ' ' + (cmd || body.url) + ' -> ' + out.status);
    }
    return reply(res, 200, out, req);
  }

  // 战斗状态：触屏操控和设置面板要靠它判断"关卡内/关卡外"
  if (p === '/api/game/state' && req.method === 'GET') {
    const user = player(req, res); if (!user) return true;
    return reply(res, 200, { inMission: shim.inMission(user) }, req);
  }

  // 竞技场排行榜：按分数降序，同分按用时升序
  if (p === '/api/game/arena' && req.method === 'GET') {
    const user = player(req, res); if (!user) return true;
    // 每个玩家只保留最好的一局（分数优先，同分比用时）
    const bestByUser = new Map();
    readArena().forEach((r) => {
      const cur = bestByUser.get(r.user);
      if (!cur || r.score > cur.score || (r.score === cur.score && r.time < cur.time)) bestByUser.set(r.user, r);
    });
    const rows = Array.from(bestByUser.values()).map((r) => {
      const out = Object.assign({ mine: r.user === user }, r);
      delete out.stats;                       // 明细留在文件里，接口不返回
      return out;
    }).sort((a, b) => (b.score - a.score) || (a.time - b.time)).slice(0, 20);
    return reply(res, 200, { rows }, req);
  }

  // 触屏调试日志（单独一份文件，不和游戏日志混在一起）
  // 客户端 patch/game/touch.js 在关键判定点上报，用于排查暂停检测
  if (p === '/api/touch-log' && req.method === 'POST') {
    const body = await readJson(req);
    fs.appendFileSync(path.join(DATA, 'touch.log'),
      new Date().toISOString() + ' ' + String((body && body.tag) || '-') + ' ' +
      JSON.stringify(body && body.data || {}).slice(0, 600) + '\n');
    return reply(res, 200, { ok: true }, req);
  }

  // 浏览器把控制台错误发到这里（见客户端补丁 patch/game/gate.js）
  if (p === '/api/client-log' && req.method === 'POST') {
    const body = await readJson(req);
    fs.appendFileSync(path.join(DATA, 'client.log'),
      new Date().toISOString() + ' ' + ((body && body.level) || '?') + ' ' +
      String((body && body.msg) || '').slice(0, 800) + '\n');
    return reply(res, 200, { ok: true }, req);
  }

  // 音频/点击采样日志（独立文件，用于离线比对找出点击音效）
  if (p === '/api/audio-log' && req.method === 'POST') {
    const body = await readJson(req);
    const rows = Array.isArray(body && body.rows) ? body.rows : [body];
    const lines = rows.slice(0, 200).map(function (r) {
      return new Date().toISOString() + ' ' + String(r && r.tag || '-') + ' ' +
        JSON.stringify(r && r.data || {}).slice(0, 300);
    }).join('\n');
    if (lines) fs.appendFileSync(path.join(DATA, 'audio.log'), lines + '\n');
    return reply(res, 200, { ok: true }, req);
  }

  return false;
}

module.exports = { handleGame };
