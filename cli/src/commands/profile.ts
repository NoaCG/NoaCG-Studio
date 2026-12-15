// `noacg profile` - what the NoaCG account knows about how this person works, for their agent to
// read at the start of a session (docs/work-specs/account-style-profile/spec.md AC-2, D3; #3435):
// the working mode they chose, their brands with the notes they wrote (a brand is a named style),
// the default brand, and the graphics they starred as favourites.
//
// `noacg profile favourite <name>` copies a favourite into a NEW folder, so the agent adapts the
// copy and saves it as a new graphic; the starred original is never touched.
//
// Both read `GET /api/me/profile`, which needs the key's `profile:read` line. A key from before it
// is refused with "run `noacg login` again", and this command says the same.

import path from 'node:path';
import { noacgUrl } from '../config.js';
import { ApiError, explainFailure, getAsAgent, resolveKey } from '../auth.js';
import { BridgeClient } from '../bridgeClient.js';
import type { SpxTemplate } from '../bridgeClient.js';
import { EXIT_FINDINGS, EXIT_OK, flagString, UsageError, type Out, type ParsedArgs } from '../output.js';
import { isEmptyDir, unzipTo } from '../workspace.js';

export interface ProfileBrand {
  id: string;
  name: string;
  notes?: string;
  colors?: { accent?: string; text?: string; panel?: string };
  font?: string;
  logo?: true;
}

export interface ProfileFavourite {
  id: string;
  name: string;
  type: string;
  note?: string;
}

export interface ProfileView {
  mode: string;
  modeChosen: boolean;
  defaultBrand: { id: string; name: string } | null;
  brands: ProfileBrand[];
  favourites: ProfileFavourite[];
}

/** The three ways of working (docs/work-specs/agent-polished-default/spec.md), as the agent reads them. */
const MODE_TEXT: Record<string, string> = {
  'just-do-it': 'just do it: build without asking, ask at most one question when the answer changes the result',
  'a-few-questions': 'ask a few short questions first, then build',
  interview: 'interview: ask one question at a time before each graphic',
};

/** What the printed profile stays under, so it can be read at the start of every session. */
export const PROFILE_TEXT_MAX_BYTES = 4096;

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…` : text);
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** How far notes are shortened, step by step, until the text fits: [brand notes, favourite notes].
 *  A brand's notes are its tone, so they keep more than a favourite's. */
const NOTE_STEPS: Array<[number, number]> = [[400, 200], [200, 120], [160, 80], [120, 50], [90, 30], [60, 0], [0, 0]];

/** The profile as text, at most PROFILE_TEXT_MAX_BYTES. Notes are shortened step by step until it
 *  fits; an account too large even without notes lists its first brands and favourites and says
 *  how many more there are. The last line says what was left out (`--json` has it all). Pure. */
export function profileText(view: ProfileView): string {
  const fits = (text: string) => Buffer.byteLength(text) <= PROFILE_TEXT_MAX_BYTES;
  for (const [brandMax, favouriteMax] of NOTE_STEPS) {
    const text = profileLines(view, brandMax, favouriteMax, Infinity).join('\n');
    if (fits(text)) return text;
  }
  for (let items = Math.max(view.brands.length, view.favourites.length) - 1; items > 0; items--) {
    const text = profileLines(view, 0, 0, items).join('\n');
    if (fits(text)) return text;
  }
  return profileLines(view, 0, 0, 0).join('\n');
}

function profileLines(view: ProfileView, brandMax: number, favouriteMax: number, items: number): string[] {
  const shortened = { any: false };
  const note = (text: string | undefined, max: number) => {
    if (!text) return '';
    const flat = oneLine(text);
    const shown = max > 0 ? cut(flat, max) : '';
    if (shown !== flat) shortened.any = true;
    return shown;
  };
  const lines = [
    `Mode: ${MODE_TEXT[view.mode] ?? view.mode}${view.modeChosen ? '' : ' (the default; the user has not chosen)'}`,
    `Default brand: ${view.defaultBrand ? view.defaultBrand.name : 'none'}`,
  ];
  lines.push(view.brands.length ? `Brands (also called styles), ${view.brands.length}:` : 'Brands: none');
  for (const b of view.brands.slice(0, items)) {
    const colors = b.colors ? Object.entries(b.colors).map(([k, v]) => `${k} ${v}`).join(', ') : '';
    const parts = [colors, b.font ? `font ${b.font}` : '', b.logo ? 'logo' : ''].filter(Boolean).join('; ');
    const said = note(b.notes, brandMax);
    lines.push(`- ${cut(b.name, 60)}${b.id === view.defaultBrand?.id ? ' [default]' : ''}${parts ? `: ${parts}` : ''}${said ? `. Notes: "${said}"` : ''}`);
  }
  if (view.brands.length > items) lines.push(`- and ${view.brands.length - items} more`);
  lines.push(view.favourites.length ? `Favourite graphics, ${view.favourites.length} (copy one with \`noacg profile favourite <name>\`):` : 'Favourite graphics: none');
  for (const f of view.favourites.slice(0, items)) {
    const said = note(f.note, favouriteMax);
    lines.push(`- ${cut(f.name, 60)} (${f.type})${said ? `: "${said}"` : ''}`);
  }
  if (view.favourites.length > items) lines.push(`- and ${view.favourites.length - items} more`);
  if (shortened.any || view.brands.length > items || view.favourites.length > items) {
    lines.push('Some of it is shortened here to stay short; `noacg profile --json` has it all.');
  }
  return lines;
}

/** A folder name for a favourite's copy: its name, safe on every file system. */
export function copyDirName(name: string): string {
  const slug = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return `${slug || 'favourite'}-copy`;
}

function failure(e: unknown): string {
  if (e instanceof ApiError) return e.failure.status === 401 || e.failure.status === 429 ? explainFailure(e.failure) : e.failure.message;
  return e instanceof Error ? e.message : String(e);
}

export async function runProfile(args: ParsedArgs, out: Out): Promise<number> {
  const [, sub, ...rest] = args._;
  if (sub !== undefined && sub !== 'favourite') throw new UsageError(`Unknown profile command "${sub}". Use \`noacg profile\` or \`noacg profile favourite <name>\`.`);
  const origin = noacgUrl();
  const found = await resolveKey(origin);
  if (!found) {
    out.result({ ok: false, url: origin, loggedIn: false });
    out.say(`Not logged in to ${origin} - run \`noacg login\` (or set NOACG_AGENT_KEY).`);
    return EXIT_FINDINGS;
  }
  if (sub === 'favourite') return copyFavourite(rest.join(' ').trim(), args, origin, found.key, out);
  try {
    const view = await getAsAgent<ProfileView>(origin, found.key, 'profile');
    out.result({ ok: true, url: origin, profile: view });
    out.say(profileText(view));
    return EXIT_OK;
  } catch (e) {
    const message = failure(e);
    out.result({ ok: false, url: origin, error: message });
    out.say(message);
    return EXIT_FINDINGS;
  }
}

async function copyFavourite(name: string, args: ParsedArgs, origin: string, key: string, out: Out): Promise<number> {
  if (!name) throw new UsageError('profile favourite needs the favourite\'s name or id: `noacg profile favourite "Winner card"`.');
  let copy: { graphic: ProfileFavourite; template: SpxTemplate };
  try {
    copy = await getAsAgent(origin, key, `profile?favourite=${encodeURIComponent(name)}`);
  } catch (e) {
    const message = failure(e);
    out.result({ ok: false, url: origin, error: message });
    out.say(message);
    return EXIT_FINDINGS;
  }
  if (!copy?.graphic || !copy.template || typeof copy.template !== 'object') {
    out.result({ ok: false, url: origin, error: 'The deployment sent no graphic to copy.' });
    out.say(`${origin} sent no graphic to copy. Update NoaCG, or copy the favourite from the studio's library.`);
    return EXIT_FINDINGS;
  }
  const outDir = flagString(args, 'out') ?? copyDirName(copy.graphic.name);
  if (!(await isEmptyDir(outDir))) {
    throw new UsageError(`${outDir} is not empty. Copy the favourite into a new folder with --out <dir>.`);
  }
  const bridge = await BridgeClient.connect();
  try {
    const files = await unzipTo(await bridge.exportPackage(copy.template), outDir);
    const dir = path.resolve(outDir);
    out.result({ ok: true, dir, favourite: copy.graphic, files });
    out.say(`Copied the favourite "${copy.graphic.name}" into ${dir}${copy.graphic.note ? ` (the user's note: "${copy.graphic.note}")` : ''}.`);
    out.say('Adapt this copy and save it as a NEW graphic with `noacg save` (never --replace): the starred original stays as it is.');
    return EXIT_OK;
  } finally {
    await bridge.close();
  }
}
