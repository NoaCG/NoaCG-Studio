#!/usr/bin/env node
// For the test of updates: the same program once more as two later versions, "next" and "broken". The broken one
// does not start.
//   node scripts/package-later.mjs <folder of package-window.mjs> <folder for the result>
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scripts = path.dirname(fileURLToPath(import.meta.url));
const [from, to] = process.argv.slice(2).map((one) => path.resolve(one));
const app = path.join(from, 'resources', 'app');
const about = path.join(app, 'package.json');
const said = fs.readFileSync(about, 'utf8');
const { version } = JSON.parse(said);
const later = (steps) => version.replace(/\d+$/, (last) => Number(last) + steps);
try {
  for (const [name, steps] of [['next', 1], ['broken', 2]]) {
    fs.writeFileSync(about, JSON.stringify({ ...JSON.parse(said), version: later(steps) }));
    if (name === 'broken') fs.appendFileSync(path.join(app, 'src', 'update.mjs'), "\nimport './is-not-there.mjs';\n");
    execFileSync(process.execPath, [path.join(scripts, 'package-installer.mjs'), from, path.join(to, name), later(steps)], { stdio: 'inherit' });
  }
} finally { fs.writeFileSync(about, said); }
