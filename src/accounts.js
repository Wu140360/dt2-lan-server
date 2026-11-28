'use strict';
// Accounts and session tokens.
//   role: 'admin'  - can open the web UI (/admin) and manage players/packages
//   role: 'player' - can play and manage their own save
// Passwords: scrypt + per-user salt. Tokens: 32 random bytes, 30 days.
const crypto = require('crypto');
const path = require('path');
const { DATA, readJson, writeJson } = require('./store');

const ACCOUNTS = path.join(DATA, 'accounts.json');
const SESSIONS = path.join(DATA, 'sessions.json');
const SESSION_DAYS = 30;

let accounts = readJson(ACCOUNTS, { users: {} });
let sessions = readJson(SESSIONS, {});

function persistAccounts() { writeJson(ACCOUNTS, accounts); }
function persistSessions() { writeJson(SESSIONS, sessions); }

function normalize(name) { return String(name || '').trim().toLowerCase(); }
function validName(name) { return /^[a-z0-9_-]{3,20}$/.test(name); }
function validPass(pass) { return typeof pass === 'string' && pass.length >= 4 && pass.length <= 64; }
function hash(password, salt) { return crypto.scryptSync(password, salt, 32).toString('hex'); }

function create(name, password, role) {
  const salt = crypto.randomBytes(16).toString('hex');
  accounts.users[name] = {
    salt, hash: hash(password, salt), role,
    created: new Date().toISOString(), lastLogin: null,
  };
  persistAccounts();
}

// Seed the first admin from env, so a fresh install always has a way in.
(function seedAdmin() {
  const user = normalize(process.env.DT2_ADMIN_USER || 'admin');
  const pass = process.env.DT2_ADMIN_PASS || 'admin123';
  const hasAdmin = Object.keys(accounts.users).some((n) => accounts.users[n].role === 'admin');
  if (!hasAdmin && !accounts.users[user] && validPass(pass)) {
    create(user, pass, 'admin');
    console.log('[accounts] created admin "' + user + '" (change the password!)');
  }
})();

function register(rawName, password) {
  const name = normalize(rawName);
  if (!validName(name)) return { error: '用户名需 3-20 位，只能包含字母、数字、下划线、短横线' };
  if (!validPass(password)) return { error: '密码至少 4 位' };
  if (accounts.users[name]) return { error: '用户名已存在' };
  create(name, password, 'player');
  return { user: name };
}

function login(rawName, password, needRole) {
  const name = normalize(rawName);
  const u = accounts.users[name];
  if (!u) return { error: '用户名或密码错误' };
  if (!u.role) u.role = 'player';           // accounts created before roles existed
  const test = Buffer.from(hash(password || '', u.salt), 'hex');
  const real = Buffer.from(u.hash, 'hex');
  if (test.length !== real.length || !crypto.timingSafeEqual(test, real)) return { error: '用户名或密码错误' };
  if (needRole && u.role !== needRole) return { error: '没有权限' };
  u.lastLogin = new Date().toISOString();
  persistAccounts();
  const token = crypto.randomBytes(32).toString('hex');
  sessions[token] = { user: name, role: u.role, created: Date.now(), expires: Date.now() + SESSION_DAYS * 86400000 };
  persistSessions();
  return { token, user: name, role: u.role };
}

// Admin-only: mint a token for an existing account (used by the debug entry).
function issueToken(name) {
  const u = accounts.users[name];
  if (!u) return null;
  const token = crypto.randomBytes(32).toString('hex');
  sessions[token] = { user: name, role: u.role || 'player', created: Date.now(), expires: Date.now() + SESSION_DAYS * 86400000 };
  persistSessions();
  return { token, user: name, role: u.role || 'player' };
}

function session(token) {
  const s = token && sessions[token];
  if (!s) return null;
  if (s.expires < Date.now() || !accounts.users[s.user]) {
    delete sessions[token];
    persistSessions();
    return null;
  }
  return s;
}

function verify(token) { const s = session(token); return s ? s.user : null; }
function verifyAdmin(token) { const s = session(token); return s && s.role === 'admin' ? s.user : null; }

function logout(token) {
  if (sessions[token]) { delete sessions[token]; persistSessions(); }
}

function publicUser(name) {
  const u = accounts.users[name];
  if (!u) return null;
  return { user: name, role: u.role || 'player', created: u.created, lastLogin: u.lastLogin || null };
}

function listPlayers() {
  return Object.keys(accounts.users)
    .map((n) => publicUser(n))
    .filter((u) => u.role === 'player')
    .sort((a, b) => String(b.lastLogin || b.created).localeCompare(String(a.lastLogin || a.created)));
}

module.exports = { issueToken, register, login, verify, verifyAdmin, logout, publicUser, listPlayers, normalize };
