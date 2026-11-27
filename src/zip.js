'use strict';
// Minimal ZIP reader (stored + deflate). No dependencies, streams every entry so a 500 MB
// package never sits in memory at once.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { pipeline } = require('stream');

function readAt(fd, length, position) {
  const buf = Buffer.allocUnsafe(length);
  const n = fs.readSync(fd, buf, 0, length, position);
  return n === length ? buf : buf.subarray(0, n);
}

function findEndOfCentralDirectory(fd, size) {
  const tail = Math.min(size, 66000);
  const buf = readAt(fd, tail, size - tail);
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) return { offset: size - tail + i, buf, at: i };
  }
  return null;
}

function listEntries(zipPath) {
  const fd = fs.openSync(zipPath, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const eocd = findEndOfCentralDirectory(fd, size);
    if (!eocd) throw new Error('not a zip file');
    const count = eocd.buf.readUInt16LE(eocd.at + 10);
    const cdSize = eocd.buf.readUInt32LE(eocd.at + 12);
    const cdOffset = eocd.buf.readUInt32LE(eocd.at + 16);
    const cd = readAt(fd, cdSize, cdOffset);
    const entries = [];
    let p = 0;
    for (let i = 0; i < count; i++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) break;
      const method = cd.readUInt16LE(p + 10);
      const compSize = cd.readUInt32LE(p + 20);
      const size_ = cd.readUInt32LE(p + 24);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      const localOffset = cd.readUInt32LE(p + 42);
      const name = cd.toString('utf8', p + 46, p + 46 + nameLen);
      entries.push({ name, method, compSize, size: size_, localOffset });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return { fd, entries, size };
  } catch (e) {
    fs.closeSync(fd);
    throw e;
  }
}

function safeJoin(destDir, name) {
  const clean = name.replace(/\\/g, '/').replace(/^\/+/, '');
  if (clean.split('/').some((part) => part === '..')) return null;
  const full = path.join(destDir, clean);
  return full.startsWith(path.resolve(destDir)) ? full : null;
}

async function extract(zipPath, destDir, onFile) {
  const { fd, entries } = listEntries(zipPath);
  try {
    fs.mkdirSync(destDir, { recursive: true });
    let done = 0;
    for (const e of entries) {
      const target = safeJoin(destDir, e.name);
      if (!target) continue;
      if (e.name.endsWith('/')) { fs.mkdirSync(target, { recursive: true }); continue; }

      // local header -> data offset
      const local = readAt(fd, 30, e.localOffset);
      if (local.readUInt32LE(0) !== 0x04034b50) continue;
      const start = e.localOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
      const end = start + e.compSize - 1;

      fs.mkdirSync(path.dirname(target), { recursive: true });
      await new Promise((resolve, reject) => {
        const src = fs.createReadStream(zipPath, { start, end, highWaterMark: 1 << 20 });
        const out = fs.createWriteStream(target);
        const stream = e.method === 0 ? src : src.pipe(zlib.createInflateRaw());
        pipeline(stream, out, (err) => (err ? reject(err) : resolve()));
      });
      done++;
      if (onFile && done % 50 === 0) onFile(done, entries.length);
    }
    return entries.length;
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = { extract, listEntries };
