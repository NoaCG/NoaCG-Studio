// `noacg fonts` - the typefaces a graphic can ship.
//
//   noacg fonts                          the faces this deployment bundles (asked of its bridge,
//                                        because the deployment is what ships their bytes)
//   noacg fonts add "<family>" <dir>     one Google Fonts family into the package's fonts/, with
//                                        its licence, or a refusal and nothing written
//                                        (../googleFonts.ts says how)
//
// The MCP tool speaks it only on a server held to a folder (`noacg mcp --root`), whose agent may have
// no terminal; the schema every other session pays for is at its ceiling (../mcp.ts HELD_ONLY_VERBS).

import { promises as fs, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { BridgeClient } from '../bridgeClient.js';
import { mustBeInside } from '../folderGuard.js';
import { declaresFamily, facesUsed, FontRefused, planGoogleFont, type Fetch, type FontPlan } from '../googleFonts.js';
import { EXIT_FINDINGS, EXIT_OK, refuseStray, table, UsageError, type Out, type ParsedArgs } from '../output.js';

/** The package's stylesheet: the contract's `css/template.css` (which reaches fonts/ as
 *  `../fonts/`), or a `template.css` at the root. */
async function stylesheet(dir: string): Promise<{ file: string; css: string; refPrefix: string } | null> {
  for (const [rel, refPrefix] of [['css/template.css', '../'], ['template.css', '']] as const) {
    const css = await fs.readFile(path.join(dir, rel), 'utf8').catch(() => null);
    if (css !== null) return { file: rel, css, refPrefix };
  }
  return null;
}

/** The package's page, where its artwork says which faces it is set in. Nothing where a stylesheet
 *  names the family too: which of its weights that wants is the author's to know. */
async function usedIn(dir: string, css: string, family: string) {
  if (css.replace(/\/\*[\s\S]*?\*\//g, '').toLowerCase().includes(family.trim().toLowerCase())) return [];
  const pages = (await fs.readdir(dir)).filter((name) => /\.html$/i.test(name) && name !== 'controlpanel.html');
  return facesUsed((await Promise.all(pages.map((name) => fs.readFile(path.join(dir, name), 'utf8')))).join('\n'), family);
}

/**
 * Add one Google family to the package at `dir`. Writes the font files and the licence text under
 * `fonts/`, then appends the licence and the @font-face rules to the stylesheet. Refuses, writing
 * nothing, when the folder is not a package or already declares the family.
 */
export async function addGoogleFont(family: string, dir: string, fetchFn: Fetch): Promise<FontPlan & { stylesheet: string }> {
  const sheet = await stylesheet(dir);
  if (!sheet) throw new UsageError(`${dir} has no css/template.css (or template.css), so it is not a graphic package. Scaffold one first, or name the package folder.`);
  const { css, file } = sheet;
  if (declaresFamily(css, family)) throw new FontRefused(`${file} already has an @font-face for "${family}". Nothing was changed.`);
  const plan = await planGoogleFont(family, fetchFn, sheet.refPrefix, await usedIn(dir, css, family));
  if (plan.family !== family && declaresFamily(css, plan.family)) {
    throw new FontRefused(`${file} already has an @font-face for "${plan.family}". Nothing was changed.`);
  }
  for (const file of plan.files) {
    const target = path.join(dir, ...file.path.split('/'));
    await mustBeInside(target);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, file.bytes);
  }
  await mustBeInside(path.join(dir, file));
  // Read again, and written with nothing in between: the downloads took time, and the graphic's author
  // or a second `fonts` call may have changed the stylesheet meanwhile.
  const now = readFileSync(path.join(dir, file), 'utf8');
  if (declaresFamily(now, plan.family)) throw new FontRefused(`${file} got an @font-face for "${plan.family}" meanwhile. It was left as it is.`);
  writeFileSync(path.join(dir, file), `${now.replace(/\s*$/, '')}\n\n${plan.css}\n`);
  return { ...plan, stylesheet: file };
}

type Face = Awaited<ReturnType<BridgeClient['fonts']>>[number];

/** The bundled faces as a table, one line each. */
export const facesTable = (fonts: Face[]): string =>
  table([
    ['id', 'family', 'weights', 'even digits', 'about'],
    ...fonts.map((f) => [
      f.id,
      f.family,
      f.weights[0] === f.weights[1] ? String(f.weights[0]) : `${f.weights[0]}-${f.weights[1]}`,
      f.tabularFigures ? 'yes' : `no (${f.numericFallbackId ?? 'mono'})`,
      f.blurb,
    ]),
  ]);

/** What was added, where, and how to paint with it. */
export const describeAdded = (plan: Awaited<ReturnType<typeof addGoogleFont>>, dir: string): string =>
  [
    `Added ${plan.family} (${plan.licence}) to ${dir}:`,
    ...plan.files.map((f) => `  ${f.path}`),
    `  ${plan.stylesheet}: the licence text and the @font-face rules`,
    '',
    `Paint with it: --font-heading: ${plan.stack};`,
    'Then validate and look at the frames. Name the font and its licence in your report.',
  ].join('\n');

async function listFonts(out: Out): Promise<number> {
  const bridge = await BridgeClient.connect();
  try {
    // The bridge writes the studio's own `fonts/<file>`; a package on disk keeps its stylesheet in
    // css/, so the rules an agent pastes there reach the files as `../fonts/` (as a scaffold's do).
    const fonts = (await bridge.fonts()).map((f) => ({ ...f, css: f.css.replace(/url\((["']?)(?:\.\/)?fonts\//g, 'url($1../fonts/') }));
    out.result({ ok: true, fonts });
    if (out.json) return EXIT_OK;
    out.say(`${fonts.length} bundled faces. Each ships with the graphic, so it plays with no internet.`);
    out.say('');
    out.say(facesTable(fonts));
    out.say('');
    out.say('Use one: `noacg scaffold ... --font <id>`, or by hand set `--font-heading` to the face and keep its');
    out.say('@font-face rules in css/template.css (validate does not add them). `--json` carries both for every face.');
    out.say('"even digits: no" sets live numbers in the face in brackets. Another family: `noacg fonts add "<family>" <dir>`.');
    return EXIT_OK;
  } finally {
    await bridge.close();
  }
}

export async function runFonts(args: ParsedArgs, out: Out, fetchFn: Fetch = fetch): Promise<number> {
  const [, sub, family, dir, ...stray] = args._;
  if (sub === undefined) return listFonts(out);
  if (sub !== 'add') throw new UsageError(`fonts takes no argument, or "add <family> <dir>"; got "${sub}".`);
  if (!family || !dir) throw new UsageError('fonts add needs a Google Fonts family and the package folder: noacg fonts add "Space Mono" ./my-graphic');
  refuseStray('fonts add', stray, 'a family and a package folder', 'noacg fonts add "Space Mono" ./my-graphic');
  try {
    const plan = await addGoogleFont(family, dir, fetchFn);
    const written = plan.files.map((f) => f.path);
    out.result({ ok: true, family: plan.family, licence: plan.licence, copyright: plan.copyright, files: written, stack: plan.stack });
    out.say(describeAdded(plan, dir));
    return EXIT_OK;
  } catch (e) {
    if (!(e instanceof FontRefused)) throw e;
    out.result({ ok: false, refused: e.message });
    out.say(`Not added: ${e.message}`);
    return EXIT_FINDINGS;
  }
}
