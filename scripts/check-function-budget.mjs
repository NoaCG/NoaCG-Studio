#!/usr/bin/env node
// gate: build
// guards: api/**, vercel.json
//
// Enforce the repository's serverless function budget. See docs/DEPLOYMENT.md for its rationale.
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { measured } from './measured.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const apiDir = path.join(repoRoot, 'api');

// Sound preparation has its own output capability, separate from data-ingress credentials.
export const FUNCTION_CAP = 13;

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

  // Required rather than optional even though this is a ceiling and zero is trivially under it:
  // the way zero would appear is RUNTIME_EXTENSIONS no longer matching the tree, which is this
  // gate breaking rather than api/ shrinking.
  measured(functions.length, 'serverless functions under api/');

  if (functions.length > FUNCTION_CAP) {
    console.error(
      `api/ would create ${functions.length} serverless functions, exceeding the repository budget of ${FUNCTION_CAP}.`,
    );
    console.error('Use the area catch-all or explain why this route needs its own function (docs/DEPLOYMENT.md).');
    for (const name of functions) console.error(`  api/${name}`);
    process.exit(1);
  }

  const headroom = FUNCTION_CAP - functions.length;
  console.log(
    `api/ routes ${functions.length} serverless functions, ${headroom} under the repository budget of ${FUNCTION_CAP}.`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
