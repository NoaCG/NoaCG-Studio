// `noacg fonts` - the typefaces a graphic can ship.
//
//   noacg fonts                          the faces this deployment bundles (asked of its bridge,
//                                        because the deployment is what ships their bytes)
//   noacg fonts add "<family>" <dir>     one Google Fonts family into the package's fonts/, with
//                                        its licence, or a refusal and nothing written
//                                        (../googleFonts.ts says how)
//
// Terminal-only, not an MCP verb: cli/test/mcp.test.mjs TERMINAL_ONLY carries the reason.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { BridgeClient } from '../bridgeClient.js';
import { declaresFamily, FontRefused, planGoogleFont, type Fetch, type FontPlan } from '../googleFonts.js';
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
  const plan = await planGoogleFont(family, fetchFn, sheet.refPrefix);
  if (plan.family !== family && declaresFamily(css, plan.family)) {
    throw new FontRefused(`${file} already has an @font-face for "${plan.family}". Nothing was changed.`);
  }
  for (const file of plan.files) {
    const target = path.join(dir, ...file.path.split('/'));
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, file.bytes);
  }
  await fs.writeFile(path.join(dir, file), `${css.replace(/\s*$/, '')}\n\n${plan.css}\n`);
  return { ...plan, stylesheet: file };
}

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
    out.say(
      table([
        ['id', 'family', 'weights', 'even digits', 'about'],
        ...fonts.map((f) => [
          f.id,
          f.family,
          f.weights[0] === f.weights[1] ? String(f.weights[0]) : `${f.weights[0]}-${f.weights[1]}`,
          f.tabularFigures ? 'yes' : `no (${f.numericFallbackId ?? 'mono'})`,
          f.blurb,
        ]),
      ]),
    );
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
    out.say(`Added ${plan.family} (${plan.licence}) to ${dir}:`);
    for (const file of written) out.say(`  ${file}`);
    out.say(`  ${plan.stylesheet}: the licence text and the @font-face rules`);
    out.say('');
    out.say(`Paint with it: --font-heading: ${plan.stack};`);
    out.say('Then run `noacg validate` and look at the frames. Name the font and its licence in your report.');
    return EXIT_OK;
  } catch (e) {
    if (!(e instanceof FontRefused)) throw e;
    out.result({ ok: false, refused: e.message });
    out.say(`Not added: ${e.message}`);
    return EXIT_FINDINGS;
  }
}
