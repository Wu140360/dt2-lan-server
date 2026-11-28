#!/usr/bin/env node
// Concatenates runtime/parts/*.js into runtime/server.js (one file, one scope: the parts see
// each other exactly like the old monolith did).
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'runtime', 'parts');
const out = path.join(__dirname, '..', 'runtime', 'server.js');

const files = fs.readdirSync(dir).filter(f => f.endsWith('.js')).sort();
if (!files.length) throw new Error('no parts in ' + dir);

const body = files.map(f => {
  const text = fs.readFileSync(path.join(dir, f), 'utf8');
  return text.endsWith('\n') ? text : text + '\n';
}).join('');

fs.writeFileSync(out, body);
console.log('runtime/server.js <- ' + files.length + ' parts (' + body.length + ' bytes)');
