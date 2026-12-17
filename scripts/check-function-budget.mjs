#!/usr/bin/env node
// gate: build
// guards: api/**, vercel.json
//
// Report the number of routed serverless functions under api/.
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { measured } from './measured.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const apiDir = path.join(repoRoot, 'api');

const RUNTIME_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.jsx']);

/** Every file under `dir` that Vercel would turn into a serverless function, repo-relative. */
export function routedFunctions(dir = apiDir) {
  const found = [];
  walk(dir, '');
  return found.sort();

  function walk(absolute, relative) {
    for (const entry of readdirSync(absolute, { withFileTypes: true })) {
      // A leading underscore takes a file or a whole directory out of routing. This is the one
      // rule the api/ layout is built on.
      if (entry.name.startsWith('_')) continue;
      const childAbsolute = path.join(absolute, entry.name);
      const childRelative = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(childAbsolute, childRelative);
        continue;
      }
      if (entry.name.endsWith('.d.ts')) continue;
      if (!RUNTIME_EXTENSIONS.has(path.extname(entry.name))) continue;
      found.push(childRelative);
    }
  }
}

function main() {
  let functions;
  try {
    functions = routedFunctions();
  } catch (error) {
    console.error(`Cannot read ${apiDir}: ${error.message}`);
    process.exit(1);
  }

  // An empty result indicates a discovery problem for this app.
  measured(functions.length, 'serverless functions under api/');
  console.log(`api/ routes ${functions.length} serverless functions.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
