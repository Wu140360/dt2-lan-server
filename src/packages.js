'use strict';
// Game client packages: an admin uploads a .zip (config.json + game_files/), we unpack it
// under data/packages/<id>/ and serve it at /play/<id>/ once it is mounted.
const fs = require('fs');
const path = require('path');
const { DATA, readJson, writeJson } = require('./store');
const zip = require('./zip');

const DIR = path.join(DATA, 'packages');
const INDEX = path.join(DIR, 'index.json');

function ensure() { fs.mkdirSync(DIR, { recursive: true }); }
function load() { ensure(); return readJson(INDEX, { packages: [] }); }
function save(db) { writeJson(INDEX, db); }

function slug(text) {
  const base = String(text || 'package').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24);
  return (base || 'package') + '-' + Date.now().toString(36);
}

function list() {
  return load().packages.sort((a, b) => b.uploaded - a.uploaded);
}

function get(id) {
  return list().find((p) => p.id === id) || null;
}

// Wrap the extraction so a half-finished upload never shows up as a usable package.
async function install(id, name, zipPath) {
  const root = path.join(DIR, id);
  fs.rmSync(root, { recursive: true, force: true });
  await zip.extract(zipPath, root);

  // Accept both "config.json + game_files/" and "folder/config.json + folder/game_files/".
  let base = root;
  const entries = fs.readdirSync(root);
  if (!entries.includes('game_files') && entries.length === 1) {
    const only = path.join(root, entries[0]);
    if (fs.statSync(only).isDirectory() && fs.existsSync(path.join(only, 'game_files'))) base = only;
  }
  const webRoot = fs.existsSync(path.join(base, 'game_files'))
    ? path.join(base, 'game_files')
    : base;
  if (!fs.existsSync(path.join(webRoot, 'index.html'))) {
    fs.rmSync(root, { recursive: true, force: true });
    throw new Error('包里没有 index.html（需要 H5 包结构：config.json + game_files/）');
  }

  const db = load();
  const pkg = {
    id, name: name || id,
    uploaded: Date.now(),
    bytes: fs.statSync(zipPath).size,
    root: path.relative(root, webRoot) || '.',
    mounted: true,
  };
  db.packages = db.packages.filter((p) => p.id !== id).concat(pkg);
  save(db);
  return pkg;
}

function remove(id) {
  const db = load();
  db.packages = db.packages.filter((p) => p.id !== id);
  save(db);
  fs.rmSync(path.join(DIR, id), { recursive: true, force: true });
}

function setMounted(id, mounted) {
  const db = load();
  const pkg = db.packages.find((p) => p.id === id);
  if (!pkg) return null;
  pkg.mounted = !!mounted;
  save(db);
  return pkg;
}

// /play/<id>/<rest> -> absolute path, or null when the package is missing / not mounted.
function resolve(id, rest) {
  const pkg = get(id);
  if (!pkg || !pkg.mounted) return null;
  const base = path.join(DIR, id, pkg.root || '.');
  const target = path.join(base, decodeURIComponent(rest || 'index.html').replace(/^\/+/, ''));
  if (!target.startsWith(path.resolve(base))) return null;
  return target;
}

function webRoot(id) {
  const pkg = get(id);
  if (!pkg) return null;
  return path.join(DIR, id, pkg.root || '.');
}

module.exports = { list, get, install, remove, setMounted, resolve, webRoot, slug, DIR };
