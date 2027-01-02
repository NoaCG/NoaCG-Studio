// `noacg mcp` - the CLI as an MCP server over stdio, for Claude Code, Codex, Cursor or any MCP
// client. ONE tool, `noacg`, with the terminal's own grammar: `command` is the verb, the other
// arguments are the verb's flags. One warm browser + bridge page for the life of the process;
// screenshots come back as image content so the agent SEES the frame it is judging.
//
// Why one tool and not seven. An MCP client puts every tool's schema into the model's context in
// EVERY session where the server is configured, whether or not that session is about NoaCG. Seven
// tools with teaching descriptions measured about 1,160 tokens of system prompt; one tool with
// dispatch-only descriptions measured about 590, and about 750 once its verbs grew
// (docs/AGENT_CLI.md "What a session pays"); a new verb costs one enum entry rather than a
// schema. The teaching lives in the noacg-graphic skill and its references (`docs`), which load
// only when a graphic is being made. Keep the descriptions here short and about DISPATCH - which
// verb, which argument - never about how to design.
//
// Which verb reads which argument is ONE table, READS. It writes the argument descriptions, and it
// refuses an argument the verb does not read - a flat schema accepts every key for every verb, and
// an argument that is silently dropped (a `houseContract` that validate honoured and save ignored)
// is the drift a per-tool schema used to prevent by construction.

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import { z } from 'zod';
import { resolveKey } from './auth.js';
import { BridgeClient, COMPONENT_EDITED } from './bridgeClient.js';
import { closeBrowser } from './browser.js';
import { cliVersion, keptPageFolder, noacgUrl } from './config.js';
import { describeInspection } from './commands/inspect.js';
import { docTopics, readDoc } from './commands/docs.js';
import { describeMapping, fieldListNotes, refuseIgnoredAs, scaffoldRequestFrom } from './commands/scaffold.js';
import { describePack, isPackFile, makePack, shareProblem } from './commands/pack.js';
import { addGoogleFont, describeAdded, facesTable } from './commands/fonts.js';
import { addPicture, describePicture } from './commands/picture.js';
import { refuseSaveOnly, rundownInput } from './rundown.js';
import { describeReports, describeSave, notLoggedIn, saveArgsProblem, savePackages } from './commands/save.js';
import { findType } from './commands/types.js';
import { describeNormalize, describeValidation, mustBePackageFolder, notRegenerated, regenerateInPlace, sourcesOf } from './commands/validate.js';
import { motionHint } from './motionHint.js';
import { insideRoot, picturesFrom, stayInside } from './folderGuard.js';
import { convertPsd, describePsd, describeStructure, listPsd, PSD_PATIENCE_MS } from './commands/psd.js';
import { ografBench } from './ografBench.js';
import { EXIT_OK, flagBool, flagList, parseArgs, refuseBareFlags, refuseStrayArgs, UsageError, type Out, type ParsedArgs } from './output.js';
import { compareWith, describeAgainst, readPicture } from './against.js';
import { describePresses, describeSequence, describeShotFailure, describeUnpressed, describeUnreached, isImageFile, mimeTypeOf, missingPictures, parseDuration, resolveBackground, shoot, shootDesigns, shootEvents, shootPresses, shootValidateFrames, stillData, type ArgNames, type PressedShots, type Thumbnail, type ValidateFrames } from './screenshot.js';
import { isEmptyDir, packageEntries, readPackageInput, unzipTo } from './workspace.js';

/** The verbs the tool speaks - the authoring verbs of the terminal, in the order the loop uses
 *  them. `caspar` and `bridge` are deliberately absent: they drive live playout hardware, which is an operator's
 *  decision and not an authoring agent's (pinned by cli/test/mcp.test.mjs). */
export const MCP_COMMANDS = ['types', 'scaffold', 'psd', 'picture', 'fonts', 'validate', 'inspect', 'screenshot', 'docs', 'save', 'pack'] as const;
export type McpCommand = (typeof MCP_COMMANDS)[number];

/** Text by name. Not `z.record`, whose JSON Schema also says that a key is a string, 37 characters
 *  that tell the model nothing. */
const texts = () => z.object({}).catchall(z.string());

const arg = <S extends z.ZodTypeAny>(schema: S, about = '') => ({ schema, about });

/** Every argument a verb can read, with the one line the schema says about it. The verbs that
 *  read it are prefixed from READS, never typed here. */
const ARGUMENTS = {
  path: arg(z.string(), 'package dir or .zip'),
  file: arg(z.string()),
  paths: arg(z.array(z.string()), 'dirs or .zips, in order'),
  out: arg(z.string(), 'new dir; pack: OBS dir, or .json'),
  type: arg(z.string()),
  design: arg(z.string(), 'design id or neutral'),
  fields: arg(z.string(), 'typeless: "Label:kind[=value],..."; kinds text|lines|number|color|select|toggle|image|hidden; Label:select=a|b|c; comma in a value: \\,'),
  svg: arg(z.string(), 'artwork .svg to import'),
  artboard: arg(z.string()),
  as: arg(z.string(), "with svg: what it is, e.g. quiz|score|vote|none"),
  fill: arg(z.boolean(), 'with svg: fill empty boxes from layer positions'),
  name: arg(z.string()),
  values: arg(texts()),
  palette: arg(z.string()),
  font: arg(z.string()),
  zone: arg(z.string()),
  resolution: arg(z.string(), 'as 1080x1920'),
  bench: arg(z.boolean(), 'default true'),
  houseContract: arg(z.boolean(), 'editability'),
  screenshots: arg(z.boolean(), 'designs | stills + states | per event'),
  state: arg(z.enum(['off', 'onair', 'stress']), 'default onair'),
  data: arg(texts()),
  events: arg(z.array(z.string()), 'after Take: event|next|out|field=value|wait:2s'),
  at: arg(z.string(), 'since last op, as 4s'),
  background: arg(z.string(), 'transparent|checker|video|colour|image file'),
  against: arg(z.string(), 'picture to compare with'),
  topic: arg(z.string(), 'skill, or its topic'),
  folder: arg(z.string()),
  // A list of cues, or { cues, folders?, pins? } as the --rundown file takes (show-control-surfaces
  // AC-6): typed as a list or an object, and checked in full by `rundownInput`.
  rundown: arg(z.array(z.unknown()).or(z.looseObject({})), '[{graphic,label,values}] | {cues,…}'),
  production: arg(z.string(), 'name or id'),
  // Graphics an earlier delivery already put in the production: `noacg save --plan`, --update, --again.
  repeat: arg(z.enum(['plan', 'update', 'again']), 'if already in it'),
  replace: arg(z.string(), 'graphic id'),
  // Sharing to Community packs is opt-in and never offered (docs/AGENT_SAVE.md §8): the schema
  // says only where the instructions live, so a session that never shares pays one line for it.
  share: arg(z.object({ license: z.string(), shownAs: z.string(), description: z.string() }), 'references/share.md'),
};
type ArgName = keyof typeof ARGUMENTS;

/** Which verb reads which argument - the one source for the descriptions and the refusals. */
const READS: Record<McpCommand, readonly ArgName[]> = {
  types: ['type', 'screenshots'],
  scaffold: ['out', 'type', 'design', 'fields', 'svg', 'as', 'fill', 'name', 'values', 'palette', 'font', 'zone', 'resolution'],
  psd: ['file', 'out', 'artboard'],
  picture: ['file', 'path'],
  fonts: ['font', 'path'],
  validate: ['path', 'bench', 'houseContract', 'screenshots', 'background'],
  inspect: ['path'],
  screenshot: ['path', 'state', 'data', 'events', 'screenshots', 'at', 'background', 'against'],
  docs: ['topic'],
  save: ['path', 'paths', 'name', 'folder', 'production', 'rundown', 'bench', 'houseContract', 'replace', 'repeat'],
  pack: ['paths', 'name', 'rundown', 'out', 'bench', 'houseContract', 'share'],
};

const VERB_ABOUT: Record<McpCommand, string> = {
  types: 'graphic types',
  scaffold: 'write a package',
  psd: 'Photoshop file to a layered SVG; without "out" its artboards',
  picture: 'file into images/',
  fonts: 'list, or add Google family "font" to "path"',
  validate: 'check, regenerate',
  inspect: 'operator surface',
  screenshot: 'one frame',
  docs: 'reference',
  save: 'deliver to library (+production)',
  pack: 'graphics + rundown to Home',
};

/** Read a file the agent names into a graphic, so only a server held to a folder (`--root`) offers
 *  them; the schema other sessions pay for stays as it was. */
const HELD_ONLY: readonly ArgName[] = ['svg', 'as', 'fill', 'against'];
/** Likewise: such a server's agent may have no terminal to run `noacg fonts` or `noacg psd` in. */
const HELD_ONLY_VERBS: readonly McpCommand[] = ['psd', 'fonts'];

/** What one server offers: all of it, less what needs `--root` when there is none, and less what
 *  sends to the user's account with `--no-save`. */
interface Offer {
  verbs: readonly McpCommand[];
  reads: Record<McpCommand, readonly ArgName[]>;
  about: Record<McpCommand, string>;
}
const offerOf = (saves: boolean, held: boolean): Offer => {
  const reads = held ? READS : { ...READS, scaffold: READS.scaffold.filter((a) => !HELD_ONLY.includes(a)), screenshot: READS.screenshot.filter((a) => !HELD_ONLY.includes(a)) };
  const verbs = held ? MCP_COMMANDS : MCP_COMMANDS.filter((v) => !HELD_ONLY_VERBS.includes(v));
  return saves
    ? { verbs, reads, about: VERB_ABOUT }
    : {
        verbs: verbs.filter((v) => v !== 'save'),
        reads: { ...reads, pack: reads.pack.filter((a) => a !== 'share') },
        about: { ...VERB_ABOUT, pack: 'graphics + rundown to "out"' },
      };
};

const commandSchema = ({ verbs, about }: Offer) =>
  z.enum(verbs as unknown as typeof MCP_COMMANDS).describe(verbs.map((v) => `${v}: ${about[v]}`).join(' | '));

type InputShape = { command: ReturnType<typeof commandSchema> } & { [K in ArgName]: z.ZodOptional<(typeof ARGUMENTS)[K]['schema']> };
type Input = z.infer<z.ZodObject<InputShape>>;

/** The tool's schema, built when the server starts rather than when the module loads, so a
 *  terminal command that imports this file pays nothing for it. An argument no offered verb reads
 *  is left out. */
function inputShape(offer: Offer): InputShape {
  const shape: Record<string, z.ZodTypeAny> = { command: commandSchema(offer) };
  for (const [name, { schema, about }] of Object.entries(ARGUMENTS)) {
    const verbs = offer.verbs.filter((c) => offer.reads[c].includes(name as ArgName)).join('/');
    if (!verbs) continue;
    shape[name] = schema.optional().describe(about ? `${verbs}: ${about}` : verbs);
  }
  return shape as InputShape;
}

type Content = Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }>;
type Result = { content: Content; isError?: boolean };

/** A page of the session, and the client once it is there. */
interface SessionPage {
  page: Promise<BridgeClient>;
  client?: BridgeClient;
}
/** The one that the next call uses. */
let shared: SessionPage | null = null;
/** Pages that a call may still be using, though the next one opens its own. */
const retired: BridgeClient[] = [];
let running = 0;

/** What one call opened. Calls overlap, so what it says about its page comes from here. */
interface CallPages {
  shared?: SessionPage;
  /** A connection to the site for this call alone. */
  own?: Promise<BridgeClient>;
}
const callPages = new AsyncLocalStorage<CallPages>();

/** The page of the call, which stays the same until its end. */
async function bridge(siteOnly = false): Promise<BridgeClient> {
  const mine = callPages.getStore() ?? {};
  // What goes into somebody's library is checked by the site. While the session may be on a kept page
  // such a call has a connection of its own, so neither waits for the other.
  if (siteOnly && keptPageFolder() && shared?.client?.source?.from !== 'site') return (mine.own ??= BridgeClient.connect({ siteOnly }));
  if (!mine.shared) {
    if (!shared) {
      const opening: SessionPage = { page: BridgeClient.connect() };
      opening.page.then((client) => { opening.client = client; }, () => undefined);
      shared = opening;
    }
    mine.shared = shared;
  }
  return mine.shared.page;
}
const siteBridge = () => bridge(true);

/** Run one call. A session never stays on a kept page or on one that broke off: once no call uses it
 *  any more it is closed, and the next call asks the site first. */
async function withPage(run: () => Promise<Result>): Promise<Result> {
  running += 1;
  const mine: CallPages = {};
  try {
    const result = await callPages.run(mine, run);
    const page = (await mine.shared?.page)?.source;
    return page?.from === 'kept'
      ? { ...result, content: [...result.content, ...text(`${noacgUrl()} could not be reached, so this rests on a kept copy of its page, from ${page.made?.slice(0, 10)}.`)] }
      : result;
  } finally {
    running -= 1;
    const used = mine.shared;
    const client = await used?.page.catch(() => null);
    if (used && used === shared && (!client || client.source?.from === 'kept' || client.site.broke || client.page.isClosed())) {
      shared = null;
      if (client) retired.push(client);
    }
    await mine.own?.then((own) => own.close()).catch(() => undefined);
    if (!running) for (const old of retired.splice(0)) await old.close().catch(() => undefined);
  }
}

const text = (s: string): Content => [{ type: 'text', text: s }];
const image = (bytes: Uint8Array): Content[number] => ({ type: 'image', data: Buffer.from(bytes).toString('base64'), mimeType: mimeTypeOf(bytes) });

/** The arguments as this tool names them, for an error about one (the terminal says `--event`). */
const MCP_ARGS: ArgNames = { event: (op) => `"events" entry "${op}"`, background: '"background"' };

/**
 * What keeps a frame answer inside a client's limits. Measured 2026-10-02 on a warm bridge: the
 * state-timer fixture's five frames over the video plate came back as 6.1 MB of PNG in 16 s, and
 * the hockey scorebug's nine as 11 MB - past the 10 MiB one stdio message may be in the MCP SDK's
 * own client, which drops the connection - after half of Codex's 60 s tool timeout. So:
 *   - a frame over a background is JPEG (`compact`); a transparent frame stays PNG;
 *   - one validate answer carries at most `stateFrames` state frames after off, onair and stress,
 *     and at most `imageBytes` of images, whichever comes first;
 *   - the state walk starts no render after `walkMs`, which leaves the whole call well inside 60 s;
 *   - what is left out is said by name, with the events that reach it.
 * The terminal's `validate --screenshots` writes files and has none of these limits.
 */
export const MCP_LIMITS = { stateFrames: 6, imageBytes: 4_000_000, walkMs: 20_000 };

/** The frames of a validate answer, and what it left out, as the content an MCP client receives. */
export function framesContent(shot: ValidateFrames, limits = MCP_LIMITS): Content {
  const content: Content = [];
  let room = limits.imageBytes;
  for (const f of shot.frames) {
    const label = f.state ? `${f.name}: ${f.state.shows} (screenshot events ${JSON.stringify(f.state.via)})` : `${f.name}:`;
    if (f.image.length > room) {
      content.push({ type: 'text', text: `${label} not returned: this answer is at its ${limits.imageBytes / 1e6} MB of images. Shoot it alone with screenshot.` });
      continue;
    }
    room -= f.image.length;
    content.push({ type: 'text', text: label }, image(f.image));
  }
  const left = shot.unshot.join(', ');
  const elsewhere = 'Shoot one with screenshot "events", or every one with `noacg validate --screenshots <dir>` in a terminal.';
  if (shot.stopped === 'frames') content.push({ type: 'text', text: `This answer carries at most ${limits.stateFrames} state frames. Not shot: ${left}. ${elsewhere}` });
  else if (shot.stopped === 'time') content.push({ type: 'text', text: `The state walk stopped at its ${limits.walkMs / 1000} s limit for one answer. Not shot: ${left}. ${elsewhere}` });
  else if (left && !shot.failure) content.push({ type: 'text', text: describeUnreached(shot.unshot, 'Shoot one with screenshot "events".') });
  if (shot.unpressed?.length) content.push({ type: 'text', text: describeUnpressed(shot.unpressed, 'Press them with screenshot "events" and "screenshots": true.') });
  // The validation report comes before all of this: a walk that failed part way costs its frames, never the report.
  if (shot.failure) content.push({ type: 'text', text: describeShotFailure(shot.failure, shot.unshot) });
  return content;
}

/** The presses of a sequence as an MCP answer: what each did, then the pictures that fit. */
export function pressesContent(shot: PressedShots, limits = MCP_LIMITS): Result {
  const content = text(describePresses(shot, 'Press them in another call; each call starts from a new Take.').join('\n'));
  let room = limits.imageBytes;
  for (const [i, sheet] of shot.sheets.entries()) {
    room -= sheet.length;
    if (room < 0) {
      content.push({ type: 'text', text: `Pictures ${i + 1} to ${shot.sheets.length} not returned: this answer is at its ${limits.imageBytes / 1e6} MB of images. Send fewer events in a call.` });
      break;
    }
    content.push(image(sheet));
  }
  return { content, isError: shot.notRun.length > 0 };
}

/** The save arguments as this tool names them, for a refusal about one. */
const MCP_SAVE_ARGS = { name: '"name"', production: '"production"', layer: '"layer"', replace: '"replace"', folder: '"folder"', brief: 'a brief (the terminal only)', plan: '"repeat": "plan"', update: '"repeat": "update"', again: '"repeat": "again"' };

/** Some clients save an answer's pictures and give the model a file name for each (Antigravity 1.6
 *  writes "[Resource offloaded to file:///...]"). The model has then seen nothing until it opens
 *  them, so an answer with pictures says so, once and last. */
export function openedPictures(result: Result): Result {
  if (!result.content.some((c) => c.type === 'image')) return result;
  return { ...result, content: [...result.content, ...text('If you were given file names instead of the pictures, open each file before you judge the graphic.')] };
}

const refuse = (s: string): Result => ({ content: text(s), isError: true });

/** A string argument the verb cannot do without - the terminal's usage error, in the tool's words. */
function need(input: Input, key: 'path' | 'file' | 'out' | 'topic' | 'font'): string {
  const value = input[key];
  if (typeof value !== 'string' || value === '') throw new UsageError(`noacg ${input.command} needs "${key}".`);
  return value;
}

/** An argument no verb in this call reads is refused, never dropped. */
function refuseUnreadArgs(input: Input): void {
  const stray = (Object.keys(input) as Array<keyof Input>).filter((k) => k !== 'command' && input[k] !== undefined && !READS[input.command].includes(k as ArgName));
  if (stray.length) throw new UsageError(`noacg ${input.command} does not take ${stray.map((k) => `"${k}"`).join(', ')}.`);
}

async function types(input: Input): Promise<Result> {
  if (input.type === undefined && input.screenshots) throw new UsageError('noacg types takes "screenshots" only with "type": they show one type\'s designs.');
  const b = await bridge();
  const all = await b.types();
  if (input.type === undefined) return { content: text(JSON.stringify(all, null, 2)) };
  // One type (#3201): the whole list is over 30 KB.
  const type = findType(all, input.type);
  const content = text(JSON.stringify(type, null, 2));
  if (input.screenshots) content.push(image(await shootDesigns(b, type)));
  return { content };
}

async function scaffold(input: Input): Promise<Result> {
  const out = need(input, 'out');
  // `--key=value` in one word: as two, a value that begins with `--` is read as a flag of its own,
  // and `--svg=<file>` in a name would read a file nobody checked.
  const argv: string[] = ['scaffold', `--out=${out}`];
  if (input.type) argv.push(`--type=${input.type}`);
  if (input.design) argv.push(`--design=${input.design}`);
  if (input.fields) argv.push(`--fields=${input.fields}`);
  if (input.svg) argv.push(`--svg=${input.svg}`);
  if (input.as) argv.push(`--as=${input.as}`);
  if (input.fill) argv.push('--fill');
  if (input.name) argv.push(`--name=${input.name}`);
  for (const [k, v] of Object.entries(input.values ?? {})) argv.push(`--set=${k}=${v}`);
  if (input.palette) argv.push(`--palette=${input.palette}`);
  if (input.font) argv.push(`--font=${input.font}`);
  if (input.zone) argv.push(`--zone=${input.zone}`);
  if (input.resolution) argv.push(`--resolution=${input.resolution}`);
  const request = scaffoldRequestFrom(parseArgs(argv));
  if (!(await isEmptyDir(out))) return refuse(`${out} is not empty - scaffold into a new directory.`);
  const b = await bridge();
  const { template, notes: bridgeNotes, mapping } = await b.scaffold(request);
  refuseIgnoredAs(request, mapping);
  const notes = [...(input.fields ? fieldListNotes(input.fields) : []), ...bridgeNotes];
  const files = await unzipTo(await b.exportPackage(template), out);
  const mapped = describeMapping(mapping).map((line) => `${line}\n`).join('');
  return { content: text(`Scaffolded "${template.name}" (${template.type}) into ${path.resolve(out)}\n\n${notes.map((n) => `- ${n}`).join('\n')}\n\n${mapped && `${mapped}\n`}Files:\n${files.map((f) => `  ${f}`).join('\n')}`) };
}

/** On a page of its own, never the session's: a file from anywhere may break it. */
async function psd(input: Input): Promise<Result> {
  const file = need(input, 'file');
  if (input.out === undefined) {
    if (input.artboard !== undefined) throw new UsageError('noacg psd takes "artboard" only with "out".');
    return { content: text(describeStructure(file, await listPsd(file, PSD_PATIENCE_MS.agent))) };
  }
  return { content: text(describePsd(await convertPsd(file, need(input, 'out'), { artboard: input.artboard, patienceMs: PSD_PATIENCE_MS.agent }), 'scaffold with "svg"')) };
}

async function picture(input: Input): Promise<Result> {
  const file = need(input, 'file');
  return { content: text(describePicture(await addPicture(file, need(input, 'path')))) };
}

async function fonts(input: Input): Promise<Result> {
  if (input.font === undefined && input.path === undefined) {
    const faces = await (await bridge()).fonts();
    return { content: text(`${facesTable(faces)}\n\nStart a graphic in one: scaffold with "font": <id>. For a package that exists, or any other Google family: fonts with "font": <family> and "path".`) };
  }
  const family = need(input, 'font');
  const dir = need(input, 'path');
  return { content: text(describeAdded(await addGoogleFont(family, dir, fetch), dir)) };
}

async function validate(input: Input): Promise<Result> {
  const target = need(input, 'path');
  const background = await resolveBackground(input.background, MCP_ARGS.background);
  if (background && !input.screenshots) throw new UsageError('noacg validate takes "background" only with "screenshots": true.');
  const b = await bridge();
  const { bytes, fileName, isDirectory } = await readPackageInput(target);
  const pkg = await b.readPackage(bytes, fileName);
  if (!pkg.imported) {
    // A third-party OGraf package: manifest conformance + a host-driven lifecycle check.
    const read = pkg.ograf!;
    const result = await ografBench(b, read, await packageEntries(bytes), { screenshot: !!input.screenshots, background, backgroundArg: MCP_ARGS.background });
    const errors = [...read.errors.map((e) => `ograf-manifest: ${e}`), ...result.errors];
    const content: Content = text(`${errors.length ? 'FAIL' : 'OK'} - third-party OGraf Graphic ${String(read.manifest.id ?? '')}\n${[...errors.map((e) => `- ERROR ${e}`), ...(pkg.componentEdited ? [`- WARN ${COMPONENT_EDITED}`] : [])].join('\n')}\nHost: ${result.steps.map((s) => `${s.action} -> ${s.statusCode}`).join(', ')}\n${describeInspection({ ...read.contract, stateGroups: [] })}`);
    if (result.screenshot) content.push(image(result.screenshot));
    return { content, isError: errors.length > 0 };
  }
  const dir = isDirectory ? path.resolve(target) : null;
  if (dir) await mustBePackageFolder(dir);
  const before = dir ? await sourcesOf(dir, pkg.imported.template) : {};
  const normalized = await b.normalize(pkg.imported.template);
  const template = normalized.template;
  const validation = await b.validate(template, { bench: input.bench ?? true, houseContract: input.houseContract ?? true });
  const content: Content = text([describeValidation(validation), ...describeNormalize(normalized), ...[motionHint(template)].filter(Boolean)].join('\n'));
  let thumbnail: Thumbnail | undefined;
  let shotFailure: string | undefined;
  if (input.screenshots) {
    const shot = await shootValidateFrames(b, template, {
      background,
      backgroundArg: MCP_ARGS.background,
      compact: true,
      maxStateFrames: MCP_LIMITS.stateFrames,
      walkUntil: Date.now() + MCP_LIMITS.walkMs,
    });
    content.push(...framesContent(shot));
    thumbnail = shot.thumbnail;
    shotFailure = shot.failure;
  }
  const kept = dir ? notRegenerated(validation, template) : null;
  if (kept) content.push({ type: 'text', text: kept });
  else if (dir) {
    const { changes } = await regenerateInPlace(b, dir, template, { thumbnail, before, normalized });
    content.push({ type: 'text', text: `Regenerated the package in ${dir}.${changes.map((c) => `\n  changed: ${c}`).join('')}` });
  }
  return { content, isError: !validation.ok || Boolean(shotFailure) };
}

async function inspect(input: Input): Promise<Result> {
  const target = need(input, 'path');
  const b = await bridge();
  const { bytes, fileName } = await readPackageInput(target);
  const pkg = await b.readPackage(bytes, fileName);
  const inspection = pkg.imported ? await b.inspect({ template: pkg.imported.template }) : await b.inspect({ manifest: pkg.ograf?.manifest });
  return { content: text(describeInspection(inspection)) };
}

async function screenshot(input: Input): Promise<Result> {
  const target = need(input, 'path');
  // The checks that need no bridge come first, as the terminal's `screenshot` makes them.
  const events = input.events ?? [];
  const sequence = events.length > 0 || input.at !== undefined;
  if (sequence && input.state === 'off') throw new UsageError('"events" and "at" start from a Take, so they go with state onair or stress (or data), not off.');
  if (input.screenshots && !events.length) throw new UsageError('"screenshots" on screenshot is a frame per press, so it needs "events".');
  if (input.screenshots && input.at !== undefined) throw new UsageError('"at" is for one frame. With "screenshots", put "wait:2s" among the "events".');
  const atMs = input.at !== undefined ? parseDuration(input.at, '"at"') : undefined;
  const background = await resolveBackground(input.background, MCP_ARGS.background);
  if (input.against !== undefined && (sequence || background || input.state === 'off')) throw new UsageError('"against" compares the frame on air with a picture: it goes with "state" and "data" only.');
  const against = input.against !== undefined ? await readPicture(input.against, '"against"') : null;
  const b = await bridge();
  const { bytes, fileName } = await readPackageInput(target);
  const pkg = await b.readPackage(bytes, fileName);
  if (!pkg.imported) throw new UsageError('Screenshots of a third-party OGraf package come from validate with screenshots: true.');
  const t = pkg.imported.template;
  const frame = { background, backgroundArg: MCP_ARGS.background, compact: true };
  // Explicit values win over a state only when there are some; an empty `data` is no request.
  const data = input.data && Object.keys(input.data).length ? input.data : null;
  const pictures = missingPictures(t, data ?? {}, events);
  const said: Content = pictures.length ? text(pictures.join('\n')) : [];
  if (!sequence) {
    const html = await b.compose(t, await stillData(b, t, input.state ?? 'onair', data));
    const size = { width: t.resolution.width, height: t.resolution.height };
    if (against) {
      const { result, image: both } = await compareWith(await shoot(b.bench, b.origin, html, undefined, size), against);
      return { content: [...said, ...text(describeAgainst(result).join('\n')), image(both)] };
    }
    const still = await shoot(b.bench, b.origin, html, undefined, { ...frame, ...size });
    return { content: [...said, image(still)] };
  }
  if (input.screenshots) {
    const shot = await shootPresses(b, t, { ...frame, state: input.state === 'stress' ? 'stress' : 'onair', values: data, events, args: MCP_ARGS, until: Date.now() + MCP_LIMITS.walkMs });
    const pressed = pressesContent(shot);
    return { ...pressed, content: [...said, ...pressed.content] };
  }
  // A sequence: Take with the state's data (and `data` over it), then the events, as an operator.
  const shot = await shootEvents(b, t, { ...frame, state: input.state === 'stress' ? 'stress' : 'onair', values: data, events, atMs, args: MCP_ARGS });
  const lines = [...pictures, `${shot.ran.join(' > ')}, then ${shot.atMs} ms.`, ...describeSequence(shot)];
  return { content: [...text(lines.join('\n')), image(shot.image)] };
}

async function docs(input: Input): Promise<Result> {
  return { content: text(await readDoc(need(input, 'topic'))) };
}

/** One graphic (`path`) or several as one delivery (`paths`); the same set sent again answers its
 *  first delivery and saves nothing twice (docs/AGENT_SAVE.md §10). `replace` is the terminal's
 *  `--replace` (#3432): the same checks and the same door, through `savePackages`. `connect` is
 *  there for a test to hand in a bridge. */
export async function save(input: Input, connect: () => Promise<BridgeClient> = siteBridge): Promise<Result> {
  if (input.path !== undefined && input.paths !== undefined) throw new UsageError('noacg save takes "path" or "paths", not both.');
  const inputs = input.paths ?? (input.path ? [input.path] : []);
  if (!inputs.length) throw new UsageError('noacg save needs "path" (one graphic) or "paths" (several).');
  if (input.rundown !== undefined && input.production === undefined) throw new UsageError('"rundown" describes a production: add "production" (its name or id).');
  const production = input.production !== undefined
    ? { name: input.production, ...(input.rundown !== undefined ? rundownInput(input.rundown, 'rundown') : {}) }
    : undefined;
  const repeat = input.repeat === 'plan' ? { plan: true } : input.repeat ? { repeat: input.repeat === 'again' ? 'add' as const : 'update' as const } : {};
  const problem = saveArgsProblem(inputs, { name: input.name, folder: input.folder, production, replace: input.replace, ...repeat }, MCP_SAVE_ARGS);
  if (problem) throw new UsageError(problem);
  // The cheapest refusal first: no key means no save, and that answer needs no browser.
  const origin = noacgUrl();
  if (!(await resolveKey(origin))) return refuse(notLoggedIn(origin));
  const b = await connect();
  const outcome = await savePackages(inputs, { name: input.name, folder: input.folder, bench: input.bench ?? true, houseContract: input.houseContract ?? true, ...repeat, ...(production ? { production } : {}), ...(input.replace !== undefined ? { replace: input.replace } : {}) }, b, () => undefined);
  const lines = [...describeReports(outcome), describeSave(outcome).join('\n')];
  return { content: text(lines.join('\n\n')), isError: !outcome.ok };
}

/** A whole package: sent to the user's Home when this machine holds a key, and/or written to
 *  `out`. With neither a key nor `out` there is nowhere for it to go, which is the refusal.
 *  `connect` is there for a test to hand in a bridge, as for `save`. `saves` false (`--no-save`)
 *  never sends, whatever key the machine holds. */
export async function pack(input: Input, connect: (siteOnly: boolean) => Promise<BridgeClient> = bridge, saves = true): Promise<Result> {
  const paths = input.paths ?? [];
  if (!paths.length) throw new UsageError('noacg pack needs "paths".');
  if (typeof input.name !== 'string' || !input.name.trim()) throw new UsageError('noacg pack needs "name".');
  const origin = noacgUrl();
  if (!saves && !input.out) throw new UsageError('noacg pack needs "out": this server writes the package to disk and does not send it.');
  // A package file is only ever unpacked to a folder here, so it is not sent again.
  const save = saves && !paths.some(isPackFile) && Boolean(await resolveKey(origin));
  if (!save && !input.out) return refuse(notLoggedIn(origin));
  const { cues: rundown, ...handover } = input.rundown !== undefined ? rundownInput(input.rundown, 'rundown') : { cues: undefined };
  refuseSaveOnly(handover, rundown, 'rundown');
  const problem = input.share
    ? shareProblem(input.share, save, input.name, {
        save: 'this machine logged in to NoaCG (`noacg login`)',
        name: '"name"',
        license: '"share.license": "cc-by-4.0"',
        shownAs: '"share.shownAs"',
        description: '"share.description"',
      })
    : null;
  if (problem) return refuse(problem);
  const b = await connect(save);
  const outcome = await makePack(
    paths,
    {
      name: input.name.trim(),
      rundown,
      ...handover,
      save,
      outFile: input.out,
      bench: input.bench ?? true,
      houseContract: input.houseContract ?? true,
      ...(input.share ? { share: input.share, description: input.share.description } : {}),
    },
    b,
    () => undefined,
  );
  return { content: text(describePack(outcome)), isError: !outcome.ok };
}

const VERBS: Record<McpCommand, (input: Input) => Promise<Result>> = { types, scaffold, psd, picture, fonts, validate, inspect, screenshot, docs, save, pack };

/** The input with every path in it absolute and inside `--root`, or the refusal. Before the verb
 *  runs, so nothing is read and no browser starts for a path outside. */
async function pathsInsideRoot(input: Input): Promise<Input> {
  const placed = { ...input };
  // `picture` has a rule of its own for "file" (--pictures-from).
  if (input.file && input.command === 'psd') placed.file = await insideRoot(input.file);
  if (input.path) placed.path = await insideRoot(input.path);
  if (input.out) placed.out = await insideRoot(input.out);
  if (input.svg) placed.svg = await insideRoot(input.svg);
  if (input.against) placed.against = await insideRoot(input.against.trim());
  if (input.background && isImageFile(input.background)) placed.background = await insideRoot(input.background.trim());
  if (input.paths) placed.paths = await Promise.all(input.paths.map(insideRoot));
  return placed;
}

/** `--root <dir>`, `--pictures-from <dir>` and `--no-save`, the only flags `noacg mcp` takes. Anything else is refused: a
 *  misspelt `--root` must not start a server that is not held to a folder. */
function serverFlags(args: ParsedArgs): { root?: string; pictures: string[]; saves: boolean } {
  refuseStrayArgs(args, 0, 'noacg mcp --root "./My show"');
  const unknown = Object.keys(args.flags).filter((f) => !['root', 'pictures-from', 'save', 'json'].includes(f));
  if (unknown.length) throw new UsageError(`mcp does not take ${unknown.map((f) => `--${f}`).join(', ')}. It takes --root <dir>, --pictures-from <dir> and --no-save.`);
  const { root } = args.flags;
  if (root !== undefined && (typeof root !== 'string' || !root)) throw new UsageError('--root needs one folder: noacg mcp --root <dir>.');
  refuseBareFlags(args, ['pictures-from']);
  const pictures = flagList(args, 'pictures-from');
  if (pictures.includes('')) throw new UsageError('--pictures-from needs a folder.');
  if (pictures.length && root === undefined) throw new UsageError('--pictures-from goes with --root <dir>: without it the server reads pictures from anywhere.');
  return { root, pictures, saves: flagBool(args, 'save', true) };
}

export async function runMcp(args: ParsedArgs, out: Out): Promise<number> {
  const flags = serverFlags(args);
  const root = flags.root === undefined ? null : await stayInside(flags.root);
  const pictures = await picturesFrom(flags.pictures, (line) => out.log(line));
  const offer = offerOf(flags.saves, root !== null);
  const verbs = { ...VERBS, pack: (input: Input) => pack(input, bridge, flags.saves) };
  const server = new McpServer({ name: 'noacg', version: cliVersion() });

  server.registerTool(
    'noacg',
    {
      title: 'NoaCG broadcast graphics',
      description: 'NoaCG Studio broadcast graphics (lower third, scoreboard, ticker, countdown, any on-air graphic; SPX/CasparCG/OGraf packages): make, check and deliver them. The verbs of the `noacg` CLI; docs "skill" is the procedure, "contract" the rulebook.'
        + (root ? ` Works only inside ${root}, where relative paths start.` : '')
        + (pictures.length ? ` picture also reads from ${pictures.join(', ')}.` : '')
        + (flags.saves ? '' : ' Cannot save to NoaCG: the user does that.'),
      // Strict: a name this tool does not have is refused by name, where a plain object drops it unsaid.
      inputSchema: z.strictObject(inputShape(offer)),
    },
    // A throw - a usage error, an IO error, the bridge refusing - becomes a tool error carrying
    // the message; the SDK does that itself, so nothing is caught here.
    async (input) => {
      refuseUnreadArgs(input);
      const placed = root ? await pathsInsideRoot(input) : input;
      return openedPictures(await withPage(() => verbs[input.command](placed)));
    },
  );

  for (const topic of docTopics()) {
    server.registerResource(`docs-${topic}`, `noacg://docs/${topic}`, { title: `NoaCG ${topic}`, mimeType: 'text/markdown' }, async (uri) => ({
      contents: [{ uri: uri.href, mimeType: 'text/markdown', text: await readDoc(topic) }],
    }));
  }

  const transport = new StdioServerTransport();
  const shutdown = async () => {
    await closeBrowser();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.stdin.on('end', shutdown);
  await server.connect(transport);
  // Keep the process alive until the transport ends.
  await new Promise<void>(() => undefined);
  return EXIT_OK;
}
