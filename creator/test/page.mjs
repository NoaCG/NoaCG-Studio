#!/usr/bin/env node
// The check without noacg.studio finds what the check with it finds: the same graphics are checked with the
// page from the site and with a kept copy of that page, and the answers and the files are compared.
//   node test/page.mjs [--all] [--part 1/4] [--network-off]
// Without --all it takes a sample of the designs. The broken graphics are always in it, in the first part.
// --network-off (Linux) switches the network off for the copy, in place of an address where nobody answers.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { noacgUrl } from '@noacg/cli/dist/config.js';
import { agentEnv, noacgEntry } from '../src/agents.mjs';
import { noacg } from '../src/check.mjs';
import { getPage } from '../src/page.mjs';

const SAMPLE = 12;
const flag = (name) => process.argv.includes(name);
const [part, parts] = (process.argv[process.argv.indexOf('--part') + 1 || Infinity] ?? '1/1').split('/').map(Number);
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator-page-')));
const { NOACG_KEPT_PAGE: _, ...env } = agentEnv().env;
const off = flag('--network-off');
// Nobody listens there.
const nowhere = 'http://127.0.0.1:47';

/** The copy, for the address that the command is told. */
async function keep() {
  const folder = path.join(root, `page-${randomUUID()}`);
  // For some seconds after a new version comes out, the site answers with files of both, which `getPage`
  // refuses. Then the page is taken again as a whole. A page that stays mixed still fails.
  const page = (left) => getPage({ fetch, to: folder }).catch(async (error) => {
    if (!left || !/ is not the file in the list$| was answered with 404$/.test(error.message)) throw error;
    console.log(`The site is between two versions: ${error.message}`);
    await wait(10_000);
    return page(left - 1);
  });
  const { commit } = await page(3);
  const file = path.join(folder, commit, 'kept.json');
  if (!off) fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), from: nowhere }));
  return { commit, env: { ...env, NOACG_KEPT_PAGE: folder, ...(!off && { NOACG_URL: nowhere }) } };
}

/** One command, with the page that it says it worked with. */
const run = (args, { env: own, alone }) => new Promise((resolve) => {
  const all = [process.execPath, noacgEntry(), ...args];
  const [file, ...rest] = alone ? ['unshare', '-rn', ...all] : all;
  execFile(file, rest, { env: own, timeout: 240_000, maxBuffer: 32e6 }, (error, stdout, stderr) => resolve({ stdout, stderr, page: /^Page: (\w+), commit (\w+)/m.exec(stderr)?.slice(1) ?? [] }));
});

const files = (folder) => Object.fromEntries(fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => path.join(one.parentPath, one.name)).sort().map((file) => [path.relative(folder, file).split(path.sep).join('/'), fs.readFileSync(file, 'base64')]));

const find = (folder, end) => path.join(folder, fs.readdirSync(folder).find((name) => name.endsWith(end) && name !== 'controlpanel.html'));
const change = (file, from, to) => {
  const text = fs.readFileSync(file, 'utf8');
  const next = text.replace(from, to);
  assert.notEqual(next, text, `${path.basename(file)} has nothing to break`);
  fs.writeFileSync(file, next);
};
const script = (folder, code) => fs.appendFileSync(path.join(folder, 'js', 'template.js'), `\n${code}\n`);
const style = (folder, code) => fs.appendFileSync(path.join(folder, 'css', 'template.css'), `\n${code}\n`);
/** What can be wrong with a graphic, and what it does to a good one. */
const BROKEN = {
  'asks the network': (folder) => script(folder, "fetch('https://example.com/data.json');"),
  'sends a form': (folder) => script(folder, "const form = document.createElement('form'); form.action = 'https://example.com/'; form.method = 'post'; document.body.append(form); form.submit();"),
  'shows a picture from elsewhere': (folder) => change(find(folder, '.html'), '</body>', '<img src="https://example.com/logo.png" alt=""></body>'),
  'never ends its exit': (folder) => script(folder, 'window.stop = () => {};'),
  'leaves the frame': (folder) => style(folder, '#f0 { position: relative !important; left: 1900px !important; }'),
  'has tiny text': (folder) => style(folder, '#f0 { font-size: 7px !important; }'),
  'throws at once': (folder) => script(folder, "throw new Error('Broken on purpose');"),
  'never comes to an end': (folder) => script(folder, 'for (;;);'),
  'has no readable definition': (folder) => change(find(folder, '.html'), /SPXGCTemplateDefinition\s*=\s*\{/, 'SPXGCTemplateDefinition = {{'),
  'lost its style': (folder) => fs.rmSync(path.join(folder, 'css', 'template.css')),
};

let copy = await keep();
const trouble = [];
const seen = new Set();
/** The designs whose first answers were not the same. */
const unsteady = new Set();

const answer = ({ stdout, stderr }, folder) => {
  try { const { page: _page, ...rest } = JSON.parse(stdout.replaceAll(JSON.stringify(folder).slice(1, -1), 'FOLDER')); return rest; } catch { return { said: `${stdout}${stderr}`.replace(/^Page: .*\n/gm, '').replaceAll(folder, 'FOLDER') }; }
};
/** What is left of an answer without the room for text: whether it passes, and every other finding. */
const withoutRoom = ({ ok, said, error, normalize, validation }) => ({ ok, said, error, normalize, errors: validation?.merged.errors, warnings: validation?.merged.warnings.filter(({ rule }) => rule !== 'text-room') });

/** An answer that the site and the copy both gave. */
const both = ({ site, kept }) => { const same = site.find((said) => kept.some((other) => isDeepStrictEqual(said, other))); return same && [same, same]; };

/** Checks one folder with both pages. A new version of the site in the middle of it starts it over. */
async function compare(name, make) {
  for (let left = 3; left; left -= 1) {
    // Two of these run side by side, and the other may meet a new version first and change `copy`.
    const mine = copy;
    const [site, kept] = ['site', 'kept'].map((one) => path.join(root, one, String(seen.size), name.replace(/\W+/g, '-')));
    seen.add(site);
    await make(site);
    fs.cpSync(site, kept, { recursive: true });
    const [online, without] = await Promise.all([
      run(['validate', site, '--json'], { env: { ...env, NOACG_KEPT_PAGE: path.join(root, 'none') } }),
      run(['validate', kept, '--json'], { env: mine.env, alone: off }),
    ]);
    if (online.page[1] !== mine.commit && left > 1) { if (copy === mine) copy = await keep(); continue; }
    const one = answer(online, site);
    const answers = { site: [one], kept: [answer(without, kept)] };
    // The check looks at some graphics while they still move (#4640, #4656), so a few get another answer now
    // and then, from the site too. Then both are asked again, and an answer that both gave is the same.
    for (let again = 1; again < 5 && !both(answers); again += 1) {
      unsteady.add(name);
      for (const [from, at, own] of [['site', site, { env }], ['kept', kept, { env: mine.env, alone: off }]]) {
        const more = path.join(path.dirname(at), `again-${again}`);
        await make(more);
        answers[from].push(answer(await run(['validate', more, '--json'], own), more));
      }
      if (both(answers)) console.log(`${name}: the same answer after ${again + 1} tries`);
    }
    const steady = answers.site.every((said) => isDeepStrictEqual(said, one));
    const [of, other] = both(answers) ?? (steady ? [one, answers.kept[0]] : [answers.site, answers.kept].map(([said]) => withoutRoom(said)));
    if (!steady && !both(answers)) console.log(`${name}: the site itself says something else each time about the room for text`);
    try {
      assert.deepEqual([online.page, without.page], [['site', mine.commit], ['kept', mine.commit]]);
      assert.deepEqual(other, of);
      assert.deepEqual(files(kept), files(site));
    } catch (error) { trouble.push(name); console.error(`${name}: ${error.message.slice(0, 2000)}`); }
    for (const folder of [site, kept]) fs.rmSync(path.dirname(folder), { recursive: true, force: true, maxRetries: 5 });
    return one;
  }
}

try {
  const { types } = JSON.parse((await run(['types', '--json'], { env })).stdout);
  const every = types.flatMap(({ id, designs, neutral }) => [...designs.map((design) => design.id), ...(neutral ? ['neutral'] : [])].map((design) => [id, design]));
  const step = flag('--all') ? 1 : every.length / SAMPLE;
  const chosen = Array.from({ length: Math.floor(every.length / step) }, (_none, i) => every[Math.floor(i * step)]).filter((_one, i) => i % parts === part - 1);
  const scaffold = (type, design) => async (folder) => {
    const { ok, output } = await noacg(['scaffold', '--type', type, '--design', design, '--name', 'Page', '--out', folder], { env });
    assert.ok(ok, output);
  };
  if (part === 1) {
    const good = await compare('good', scaffold('lower-third', 'lt11'));
    for (const [name, ruin] of Object.entries(BROKEN)) {
      const found = await compare(name, async (folder) => { await scaffold('lower-third', 'lt11')(folder); ruin(folder); });
      const news = JSON.stringify(found.validation?.merged ?? found) !== JSON.stringify(good.validation.merged);
      if (!news) trouble.push(`${name}: the check did not see it`);
      console.log(`${name}: ${found.ok ? 'passes' : 'refused'}, ${(found.validation?.merged.errors ?? []).map(({ rule }) => rule).join(', ') || JSON.stringify(found).slice(0, 160)}`);
    }
  }
  let passed = 0;
  const left = [...chosen];
  const worker = async () => { for (let one = left.shift(); one; one = left.shift()) if ((await compare(one.join(' '), scaffold(...one)))?.ok) passed += 1; };
  await Promise.all([worker(), worker()]);
  console.log(`${chosen.length} designs of ${every.length} compared, ${passed} of them pass. The page is ${copy.commit}, made for ${noacgUrl()}.`);
  console.log(`Not the same at the first try: ${[...unsteady].join('; ') || 'none'}`);
  // A few are the check's own, which looks at a moving picture. More of them would hide a difference.
  const most = Math.max(2, chosen.length * 0.05);
  if (unsteady.size > most) trouble.push(`${unsteady.size} were not the same at the first try, and at most ${most} may be`);
} finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
if (trouble.length) { console.error(`Not the same: ${trouble.join('; ')}`); process.exitCode = 1; }
