'use strict';
// Accounts and session tokens. Passwords are hashed with scrypt + per-user salt;
// tokens are random 32-byte hex strings kept in data/sessions.json with an expiry.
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

function hash(password, salt) {
  return crypto.scryptSync(password, salt, 32).toString('hex');
}

function publicUser(name) {
  const u = accounts.users[name];
  if (!u) return null;
  return { user: name, created: u.created, lastLogin: u.lastLogin || null };
}

function register(rawName, password) {
  const name = normalize(rawName);
  if (!validName(name)) return { error: '用户名需 3-20 位，只能包含字母、数字、下划线、短横线' };
  if (!validPass(password)) return { error: '密码至少 4 位' };
  if (accounts.users[name]) return { error: '用户名已存在' };
  const salt = crypto.randomBytes(16).toString('hex');
  accounts.users[name] = {
    salt,
    hash: hash(password, salt),
    created: new Date().toISOString(),
    lastLogin: null,
  };
  persistAccounts();
  return { user: name };
}

function login(rawName, password) {
  const name = normalize(rawName);
  const u = accounts.users[name];
  if (!u) return { error: '用户名或密码错误' };
  const test = hash(password || '', u.salt);
  const a = Buffer.from(test, 'hex');
  const b = Buffer.from(u.hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { error: '用户名或密码错误' };
  u.lastLogin = new Date().toISOString();
  persistAccounts();
  const token = crypto.randomBytes(32).toString('hex');
  sessions[token] = {
    user: name,
    created: Date.now(),
    expires: Date.now() + SESSION_DAYS * 86400000,
  };
  persistSessions();
  return { token, user: name };
}

function verify(token) {
  const s = token && sessions[token];
  if (!s) return null;
  if (s.expires < Date.now()) {
    delete sessions[token];
    persistSessions();
    return null;
  }
  if (!accounts.users[s.user]) return null;
  return s.user;
}

function logout(token) {
  if (sessions[token]) {
    delete sessions[token];
    persistSessions();
  }
}

module.exports = { register, login, verify, logout, publicUser, normalize };
