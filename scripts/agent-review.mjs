// THE REVIEW COMMAND - what an agent made for a user who allowed NoaCG to look, and what became of
// it (#3436, docs/work-specs/consent-and-review/spec.md). Run from a trusted machine, like
// scripts/admin.mjs; there is no web page (O6).
//
//   npm --prefix cli run build                                  (once: the graphics are packaged with it)
//   node scripts/agent-review.mjs list --as <reviewer's email> [--type <graphic type>] [--before <time>]
//   node scripts/agent-review.mjs sample --as <email>
//   node scripts/agent-review.mjs show <item id> --as <email> [--out <folder>]
//   node scripts/agent-review.mjs judge <item id> --as <email> --look <verdict> --use <verdict> [--note-file <file>]
//   node scripts/agent-review.mjs answer <feedback id> --as <email> --change <pull request, issue or commit URL>
//
// `list` is newest first and shows no content. `sample` lists what the monthly draw picked and nobody
// has judged yet (migration 0177). A verdict is good, fixable or poor. The look is how it
// looks; the use is the layout, how the graphics combine and what the operator had to do. The note
// comes from a file, so a user's words never pass through a shell. `answer` links feedback to the
// public change it led to; that change describes the need in general terms, never the note (D7).
//
// A graphic its owner shared on purpose (migration 0178) is an item too: its brief is the owner's note,
// and what became of the graphic is not followed.
//
// `show` writes the item into a folder outside this checkout: the brief, what became of each
// graphic, and for each graphic still in the library its package, its frames on air and with long
// text, and its buttons as `noacg inspect` reads them.
//
// WHO MAY. `--as` names an account in `admin_users` (docs/ADMIN.md §3). The database checks it and
// logs the read (migration 0175, D8). This script holds the service key but never reads the tables
// itself. It fetches only files stored under the item's own account.
//
// WHAT NEVER HAPPENS. Nothing of an item is printed but its outcome, and none of it may be written
// into this checkout: the repository is public (D7). A folder made here is the reviewer's to delete.
//
// Environment: SUPABASE_URL and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY). NOACG_URL picks
// the studio that draws the frames, as for the CLI; the graphic runs in the CLI's contained browser.

import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'cli', 'dist', 'index.js');
const STORAGE_SENTINEL = 'spx-storage:'; // src/backend/assets.ts
const ASSET_BUCKET = 'user-assets';
const VERDICTS = ['good', 'fixable', 'poor'];
const CHANGE = /^https:\/\/github\.com\/NoaCG\/NoaCG-Studio\/(pull|issues|commit)\/[0-9a-f]+$/;
const FLAGS = { list: ['type', 'before'], show: ['out'], judge: ['look', 'use', 'note-file'], answer: ['change'] };
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * What became of one graphic, each fact with its time (AC-4, D5):
 *   kept       in the account's library; `at` is when it was deleted, for one that is not
 *   edited     the library record changed after the delivery that made it, by its owner or by a new
 *              version from an agent; null once it is deleted, because the record is what says so
 *   installed  the delivery's receipt names a production
 *   aired      the first Take in NoaCG. The item remembers it (0175), so it outlives the command log.
 *              0175's header says when this can be wrong
 */
export function outcomeOf(graphic) {
  const { record, outcome, delivery } = graphic;
  const removedAt = outcome?.removedAt ?? null;
  const airedAt = outcome?.firstAiredAt ?? null;
  const edited = record ? Date.parse(record.updatedAt) > Date.parse(record.createdAt) : null;
  const installed = Boolean(delivery && (delivery.state === 'installed' || delivery.productionId));
  return {
    kept: { yes: !removedAt, at: removedAt },
    edited: { yes: edited, at: edited ? record.updatedAt : null },
    installed: { yes: installed, at: installed ? delivery.at : null },
    aired: { yes: Boolean(airedAt), at: airedAt },
  };
}

const minute = (iso) => `${new Date(iso).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/** The outcome as a reviewer reads it, one line a fact. */
export function outcomeLines(graphic) {
  const o = outcomeOf(graphic);
  return [
    o.kept.yes ? 'Kept: yes' : `Kept: no, deleted ${minute(o.kept.at)}`,
    o.edited.yes === null ? 'Edited: not known, the graphic is deleted' : o.edited.yes ? `Edited: yes, last ${minute(o.edited.at)}` : 'Edited: no',
    o.installed.yes ? `In a production: yes, ${minute(o.installed.at)}` : 'In a production: not by the agent',
    o.aired.yes ? `Aired: yes, first ${minute(o.aired.at)}` : 'Aired: not seen in NoaCG',
  ];
}

/** One line an item, without anything of its content. */
export function listLine(item) {
  const facts = Object.values(item.outcomes ?? {});
  const aired = facts.some((f) => f.firstAiredAt) ? ', aired' : '';
  const judged = item.feedback ? `, feedback ${item.feedback}${item.unanswered ? ` (${item.unanswered} without a change)` : ''}` : ', no feedback';
  const what = item.types.join(', ') || 'a graphic';
  return `${item.id}  ${minute(item.createdAt)}  ${what}${item.shared ? ', shared by its owner' : ''}${aired}${judged}`;
}

/** A judgement as the database takes it, or what is wrong with it. */
export function judgement({ look, use }, note = '') {
  for (const [name, verdict] of [['--look', look], ['--use', use]]) {
    if (!VERDICTS.includes(verdict)) throw new Error(`${name} is one of ${VERDICTS.join(', ')}.`);
  }
  const text = note.trim();
  if (Array.from(text).length > 2000) throw new Error('the note is longer than 2000 characters.');
  return { p_look: look, p_use: use, p_note: text };
}

/** Refuse a folder in this checkout, however it is spelled: the repository is public. */
export function outsideCheckout(folder, root = ROOT) {
  let known = resolve(folder);
  const rest = [];
  while (!existsSync(known)) {
    rest.unshift(basename(known));
    known = dirname(known);
  }
  const real = join(realpathSync(known), ...rest);
  const rel = relative(realpathSync(root), real);
  if (rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))) {
    throw new Error('--out is inside this checkout, which is public. Name a private folder.');
  }
  return real;
}

/** The template with its stored files back in place, as the studio opens it. The record is the
 *  user's to write, so a file that is not under their own folder is never fetched. */
export async function withAssets(template, owner, download) {
  const assets = await Promise.all((template.assets ?? []).map(async (asset) => {
    if (typeof asset?.data !== 'string' || !asset.data.startsWith(STORAGE_SENTINEL)) return asset;
    const key = asset.data.slice(STORAGE_SENTINEL.length);
    const data = key.startsWith(`${owner}/`) && !key.includes('..') ? await download(key) : null;
    if (!data) throw new Error('a file of this graphic is not in storage');
    return { ...asset, data };
  }));
  return { ...template, assets };
}

function flags(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    if (!argv[i].startsWith('--')) { out._.push(argv[i]); continue; }
    const value = argv[i + 1];
    if (!['as', ...(FLAGS[argv[0]] ?? [])].includes(argv[i].slice(2)) || !value || value.startsWith('--')) throw new Error(`${argv[i]} is not a flag here, or has no value.`);
    out[argv[i].slice(2)] = value;
    i += 1;
  }
  return out;
}

/** The listed reviewer with this email. Only listed accounts are looked at. */
async function reviewerId(sb, email) {
  const { data, error } = await sb.from('admin_users').select('user_id');
  if (error) throw new Error(`the reviewer list could not be read: ${error.message}`);
  for (const { user_id } of data) {
    const { data: found } = await sb.auth.admin.getUserById(user_id);
    if (found?.user?.email?.toLowerCase() === email.trim().toLowerCase()) return user_id;
  }
  throw new Error('--as names no listed reviewer (node scripts/admin.mjs list).');
}

function noacg(...args) {
  const run = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 120_000, windowsHide: true, env: { ...process.env, SUPABASE_SECRET_KEY: '', SUPABASE_SERVICE_ROLE_KEY: '' } });
  return { ok: run.status === 0, text: `${run.stdout ?? ''}${run.stderr ?? ''}` };
}

/** Ask the database as this reviewer. Every answer passes its reviewer check, and is logged. */
async function ask(sb, as, fn, params) {
  const { data, error } = await sb.rpc(fn, { p_reviewer: await reviewerId(sb, as), ...params });
  if (error) throw new Error(`the database refused: ${error.message}`);
  return data;
}

const GONE = 'It may be gone: its owner turned the setting off or stopped sharing it, or it is over 12 months old.';

const PAGE = 50;

async function list(sb, args) {
  if (args.before && Number.isNaN(Date.parse(args.before))) throw new Error('--before is a time, as the last line of a full page gives it.');
  const items = await ask(sb, args.as, 'agent_review_list', { p_type: args.type ?? null, p_before: args.before ?? null, p_limit: PAGE });
  console.log(items.length ? items.map(listLine).join('\n') : 'No review items.');
  if (items.length === PAGE) console.log(`There may be more: add --before ${items.at(-1).createdAt}`);
  return 0;
}

async function sample(sb, args) {
  const items = await ask(sb, args.as, 'agent_review_sampled', {});
  console.log(items.length ? items.map(listLine).join('\n') : 'No sampled item waits for feedback.');
  return 0;
}

async function judge(sb, args) {
  const body = judgement(args, args['note-file'] ? await readFile(args['note-file'], 'utf8') : '');
  const id = await ask(sb, args.as, 'agent_review_judge', { p_item: args._[1], ...body });
  if (!id) throw new Error(`no such item. ${GONE}`);
  console.log(`Feedback ${id} recorded.`);
  return 0;
}

async function answer(sb, args) {
  if (!CHANGE.test(args.change ?? '')) throw new Error('--change is the URL of a pull request, issue or commit of NoaCG/NoaCG-Studio.');
  if (!await ask(sb, args.as, 'agent_review_answer', { p_feedback: args._[1], p_url: args.change })) throw new Error(`no such feedback. ${GONE}`);
  console.log('Linked.');
  return 0;
}

async function show(sb, args) {
  if (!existsSync(CLI)) throw new Error('the CLI is not built: npm --prefix cli run build');
  const out = args.out ? outsideCheckout(args.out) : null;
  if (out && existsSync(out) && (await readdir(out)).length) throw new Error('--out is not empty. Name a new folder.');

  const item = await ask(sb, args.as, 'agent_review_item', { p_item: args._[1] });
  if (!item) throw new Error(`no such item. ${GONE}`);

  const folder = out ?? await mkdtemp(join(tmpdir(), 'noacg-review-'));
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'brief.txt'), `${item.brief}\n`);
  const { BridgeClient } = await import('../cli/dist/bridgeClient.js');
  const { closeBrowser } = await import('../cli/dist/browser.js');
  const { unzipTo } = await import('../cli/dist/workspace.js');
  const download = async (key) => {
    const { data } = await sb.storage.from(ASSET_BUCKET).download(key);
    return data ? `data:${data.type || 'application/octet-stream'};base64,${Buffer.from(await data.arrayBuffer()).toString('base64')}` : null;
  };

  const summary = [`Review item ${item.id}, kept ${minute(item.createdAt)}`];
  let failed = false;
  let bridge = null;
  try {
    for (const [i, graphic] of item.graphics.entries()) {
      summary.push('', `Graphic ${i + 1}${graphic.record ? ` (${graphic.record.type})` : ''}`, ...(item.shared ? ['  Shared by its owner'] : outcomeLines(graphic).map((line) => `  ${line}`)));
      if (!graphic.record) continue;
      const place = join(folder, `graphic-${i + 1}`);
      const dir = join(place, 'package');
      try {
        bridge ??= await BridgeClient.connect();
        await unzipTo(await bridge.exportPackage(await withAssets(graphic.record.template, item.owner, download)), dir);
      } catch (e) {
        failed = true;
        await mkdir(place, { recursive: true });
        await writeFile(join(place, 'errors.txt'), `${e instanceof Error ? e.message : String(e)}\n`);
        summary.push('  Not packaged: see errors.txt');
        continue;
      }
      const inspected = noacg('inspect', dir);
      await writeFile(join(place, 'buttons.txt'), inspected.text);
      const frames = ['onair', 'stress'].map((state) => noacg('screenshot', dir, '--state', state, '--out', join(place, `${state}.png`)));
      if (!inspected.ok || frames.some((f) => !f.ok)) {
        failed = true;
        await writeFile(join(place, 'errors.txt'), [inspected, ...frames].filter((r) => !r.ok).map((r) => r.text).join('\n'));
        summary.push('  Not everything could be drawn: see errors.txt');
      }
    }
  } finally {
    await bridge?.close();
    await closeBrowser();
  }
  if (item.feedback?.length) {
    await writeFile(join(folder, 'feedback.txt'), item.feedback.map((f) => `${f.id}  ${minute(f.createdAt)}\nLook: ${f.look}. Use: ${f.use}.${f.answeredBy ? ` Answered by ${f.answeredBy}` : ''}\n${f.note}\n`).join('\n'));
    summary.push('', `Feedback: ${item.feedback.length}, in feedback.txt`);
  }
  await writeFile(join(folder, 'outcome.txt'), `${summary.join('\n')}\n`);
  console.log(`${summary.join('\n')}\n\n${folder}\nPrivate: a user's request and graphics. Delete the folder after the review.`);
  return failed ? 1 : 0;
}

async function main(argv) {
  const command = { list, sample, show, judge, answer }[argv[0]];
  if (!command) throw new Error('Usage: node scripts/agent-review.mjs <list | sample | show | judge | answer>, as its header says.');
  const args = flags(argv);
  if (!args.as) throw new Error(`${argv[0]} needs --as <reviewer's email>.`);
  const lists = command === list || command === sample;
  if (args._.length !== (lists ? 1 : 2) || (!lists && !UUID.test(args._[1]))) throw new Error(lists ? `${argv[0]} takes no id.` : `${argv[0]} needs one id.`);
  const url = (process.env.SUPABASE_URL ?? '').trim();
  const key = (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) throw new Error('Set SUPABASE_URL and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY).');
  const { createClient } = await import('@supabase/supabase-js');
  return command(createClient(url, key, { auth: { persistSession: false } }), args);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => {
    console.error(`agent-review: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  });
}
