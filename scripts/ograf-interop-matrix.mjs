// THE OGRAF INTEROP MATRIX, READ AND RECORDED (#3220).
//
// What the two checks that run the matrix through an outside tool share
// (scripts/ograf-devtool-check.mjs, scripts/ograf-server-check.mjs): the matrix, every package it
// lists as files, and what a run does with its answers - compare them with the recorded cells, or
// record them.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { exportFiles } from '../e2e/_ografBuild.ts';
import { appOrigin, flag, has, root, say, startDevServer, stopChild } from './ograf-walk-common.mjs';

export const INTEROP = join(root, 'e2e/fixtures/ograf-library/interop');
const MATRIX_PATH = join(INTEROP, 'matrix.json');
export const matrix = JSON.parse(readFileSync(MATRIX_PATH, 'utf8'));
const rows = [...matrix.packages, ...matrix.exports];

/** The checkout `--<option>` names, which must be `tool` at the commit the matrix pins; exits 2 if not. */
export function pinnedCheckout(option, tool) {
  const pin = matrix.tools[tool];
  const dir = resolve(flag(option) ?? '');
  let head = '';
  try {
    head = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim();
  } catch {
    // Not a checkout: refused below.
  }
  if (head !== pin.commit) {
    console.error(`${option} must be a checkout of ${pin.repo} at ${pin.commit} (got "${head || 'no checkout'}" at ${dir}).`);
    process.exit(2);
  }
  return dir;
}

function folderFiles(dir) {
  const files = new Map();
  const walk = (d) => {
    for (const e of readdirSync(d)) {
      const full = join(d, e);
      if (statSync(full).isDirectory()) walk(full);
      else files.set(relative(dir, full).split('\\').join('/'), readFileSync(full));
    }
  };
  walk(dir);
  return files;
}

/** Every row's package as files: the ones written for the matrix, and NoaCG's own exports built now. `only` keeps the rows it names. */
export async function interopPackages(only) {
  const wanted = ({ name }) => !only || only.includes(name);
  const all = matrix.packages.filter(wanted).map((p) => ({ name: p.name, files: folderFiles(join(INTEROP, p.name, 'package')) }));
  const server = await startDevServer();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(`${appOrigin}/app`);
    for (const e of matrix.exports.filter(wanted)) all.push({ name: e.name, files: await exportFiles(page, e.build) });
  } finally {
    await browser.close();
    stopChild(server);
  }
  return all;
}

/**
 * The matrix in its own layout (2-space indent, short lists of values on one line), so a recorded
 * run changes the cells it records and nothing else.
 */
function matrixJson(value, indent = '', lead = 0) {
  const next = indent + '  ';
  if (Array.isArray(value)) {
    if (!value.length) return '[]';
    const flat = (v) => v === null || typeof v !== 'object' || (Array.isArray(v) && v.every(flat));
    const inline = `[${value.map((v) => (Array.isArray(v) ? matrixJson(v) : JSON.stringify(v))).join(', ')}]`;
    const primitives = value.every((v) => v === null || typeof v !== 'object');
    if ((primitives || (value.length === 1 && value.every(flat))) && lead + inline.length <= 80) return inline;
    return `[\n${value.map((v) => next + matrixJson(v, next, next.length)).join(',\n')}\n${indent}]`;
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value);
    if (!keys.length) return '{}';
    return `{\n${keys.map((k) => { const head = `${next}${JSON.stringify(k)}: `; return head + matrixJson(value[k], next, head.length); }).join(',\n')}\n${indent}}`;
  }
  return JSON.stringify(value);
}

/**
 * Compare `results` (by row name) with every row's `cell`, and set exit code 1 on a difference; or,
 * with `--record`, write them into the matrix.
 */
export function settleCells(cell, results) {
  if (has('--record')) {
    for (const row of rows) row[cell] = results[row.name];
    writeFileSync(MATRIX_PATH, `${matrixJson(matrix)}\n`);
    say(`recorded ${rows.length} ${cell} cells in ${relative(root, MATRIX_PATH)}`);
    return;
  }
  let differ = 0;
  for (const row of rows) {
    const want = JSON.stringify(row[cell]);
    const got = JSON.stringify(results[row.name]);
    if (want !== got) {
      differ++;
      say(`DIFFERS ${row.name}\n  matrix: ${want}\n  now:    ${got}`);
    }
  }
  say(differ ? `${differ} package(s) differ from the matrix` : `all ${rows.length} packages say what the matrix records`);
  process.exitCode = differ ? 1 : 0;
}
