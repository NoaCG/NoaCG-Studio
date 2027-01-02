// `noacg save` - put graphics in the user's NoaCG LIBRARY (docs/AGENT_SAVE.md).
//
// Validate first, then save: each package is read by the bridge, normalized, and run through the
// static gate + the runtime bench exactly as `noacg validate` does; a graphic with an ERROR is
// refused here (exit 1) before a byte reaches the server - the server never executes the code,
// so the CLI is where it is judged. Then the bridge builds each LIBRARY RECORD (the same shape
// the studio saves - fields parsed in the bridge's own browser, never on the server).
//
// ONE DELIVERY, HOWEVER MANY GRAPHICS (docs/AGENT_SAVE.md §10). `noacg save a b c` sends every
// record in one request to /api/me/graphic-sets under an operation id named BEFORE the write and
// kept in the operation journal (operations.ts). The deployment saves all of them or none, and the
// same set sent again - a lost answer, a timeout, the same command after a restart - answers the
// first delivery's links and never saves a second copy. One graphic takes the same path; a
// deployment too old for the set door gets it through the single save door it always had.
//
// A PRODUCTION AS WELL (§11): `--production <name>` (with `--rundown cues.json|guests.csv` and `--layer`) makes
// the same delivery also create a new production of the set - its layers and ordered rundown -
// ready to open, with no Install step. It needs a key consented to make productions (`noacg login`
// asks for it); a graphics-only key is refused before anything is saved and told so.
//
// AN EXISTING PRODUCTION (#3429): when `--production` names one of the account's own productions, by
// its id or its name, the graphics are ADDED to it instead - one cue each, last in the rundown (first
// with `--first`), starting Off. Nothing is taken, published or put on air by the save. It needs the
// key's "add to productions" line (`productions:edit`, which `noacg login` asks for); a name that
// matches no production makes a new one as above.
//
// A NEW VERSION (#3432): `--replace <graphic id>` saves the one graphic given as a new version of that
// library graphic instead of a copy (POST /api/me/graphic-replace). The graphic keeps its id, name,
// entries and folder; the copies of it in the account's own productions take the new design, so their
// cues keep their values, layer and place and show the new version when the production is next
// published. Nothing is published or played by it. It needs the key's "new versions" line
// (`graphics:update`). A deployment without the door refuses it: never saved as a copy instead.
//
// BEFORE IT SAVES, AND SAVING AGAIN (docs/AGENT_SAVE.md §13): `--plan` says what a save with a
// production would do and saves nothing. A graphic an earlier delivery already put in that production
// is never added a second time unasked: the save stops and says so, and the person chooses. `--update`
// brings what is there to this version (the same design is left alone, a new graphic is added), and
// `--again` adds a second copy as new. A double press or a lost answer needs neither: it resumes the
// operation, as before.
//
// Every library record carries its ITEM IDENTITY (`origin.item`, the graphic's source digest), the
// same one `noacg pack` writes on the graphic's package entry, so installing a package of a graphic
// a save already delivered pools that record instead of saving it twice.
//
// Vocabulary: SAVE = the library, and with `--production` a production (a new one, or new cues in an
// existing one). It never publishes or airs anything.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { BridgeClient, type BridgeValidation } from '../bridgeClient.js';
import { durationProblem } from '../cueDuration.js';
import { leftToDo, showRowsProblem } from '../showRows.js';
import { cliVersion, noacgUrl } from '../config.js';
import { EXIT_FINDINGS, EXIT_OK, flagBool, flagList, flagString, refuseBareFlags, UsageError, type Out, type ParsedArgs } from '../output.js';
import { explainFailure, isRefusal, planDelivery, readDelivery, replaceGraphic, resolveKey, saveGraphic, saveGraphicSet, type DeliveryPlan, type ProductionRequest } from '../auth.js';
import { sourceDigest } from '../digest.js';
import { cuesFromSheet, readDeliveryRundown, type RundownSheet } from '../rundown.js';
import { handoverProblem, pinTarget } from '../handover.js';
import { forgetOperation, knownOperation, operationFor, setFingerprint } from '../operations.js';
import { deliverAndConfirm, deliverSetAndConfirm, describeReceipt, destinationOf, isUuid, type DeliveryReceipt } from '../receipt.js';
import { filesOf, fitsOneRequest, MAX_SET_BYTES, patiently, sendLargeFiles, whatFills } from '../media.js';
import { readPackageInput } from '../workspace.js';
import { describeValidation } from './validate.js';
import { describeOnAir, onAirSteps, parsePlayer, type OnAirSteps, type Player } from './onAir.js';

/** How a graphic that reads its own Sheet says so in its script (src/model/liveDataMark.ts). */
const LIVE_DATA_OPEN = '/* == LIVE DATA (published CSV → update)';

/** At most this many graphics in one delivery - the set door's cap, a pack's own. */
export const MAX_SET_GRAPHICS = 40;

export interface SavedGraphic {
  input: string;
  id: string;
  name: string;
  url: string;
}

export interface SaveOutcome {
  ok: boolean;
  /** Only when a brief was sent with a new delivery: whether the account kept it for review. */
  brief?: 'kept' | 'not kept';
  /** One graphic: its id, link and name, as `save` always answered. */
  id?: string;
  url?: string;
  name?: string;
  /** Every graphic saved, in the order given. */
  graphics?: SavedGraphic[];
  /** The production the same delivery made, when one was asked for - or added to (`added`). */
  production?: { id: string; name: string; url: string; added?: true };
  /** What the user still does in the new production: test or allow device cues, choose files. */
  leftToDo?: string[];
  /** With a production: how the operator takes it to air, for the player when it was named. */
  nextSteps?: OnAirSteps;
  /** The operation the delivery went under; the same command again resumes it. */
  operationId?: string;
  /** The deployment answered this operation's earlier delivery: nothing new was saved. */
  replayed?: boolean;
  /** One graphic's validation report, warnings included. */
  validation?: BridgeValidation;
  /** Several graphics: each one's report, warnings included - in the order given. */
  validations?: Array<{ input: string; validation: BridgeValidation }>;
  /** Several graphics: the ones that failed, when that refused the set. */
  failures?: Array<{ input: string; validation: BridgeValidation }>;
  error?: string;
  /** For an agent reading `--json`: which of the documented refusals this was. `unverified`: no
   *  answer came and a readback did not find it - run the same command again, it resumes. */
  reason?: 'not-logged-in' | 'invalid' | 'bad-rundown' | 'refused' | 'not-a-noacg-package' | 'unverified' | 'too-large' | 'conflict' | 'deleted' | 'no-production' | 'no-replace' | 'no-plan' | 'already-there';
  /** With `--plan`, or when the save stopped because of what is there already: what it would do. */
  plan?: DeliveryPlan;
  /** With `--update`: the graphics already in the production that got this version, and the ones that
   *  were this version and were left as they are. `graphics` are then the added ones. */
  updated?: Array<SavedGraphic & { dropped: string[]; alsoIn: string[] }>;
  kept?: Array<SavedGraphic & { edited?: true }>;
  /** With `--update`: what was asked for and not done, because the graphics were there already. */
  leftOut?: string[];
  /** With `--replace`: the graphic got a new version (`id` is the graphic's own), and these are the
   *  account's productions whose copies now hold it. */
  replaced?: { productions: Array<{ id: string; name: string; url: string }>; dropped: string[] };
  /** The delivery receipt (docs/AGENT_SAVE.md §9): account, deployment, state, and whether a
   *  readback confirmed it. */
  receipt?: DeliveryReceipt;
}

export interface SaveOptions {
  /** One graphic's library name; a set keeps each graphic's own. */
  name?: string;
  folder?: string;
  bench?: boolean;
  houseContract?: boolean;
  /** Also add the set to an existing production of the account's, or make a new one (§11). */
  production?: ProductionRequest;
  /** The production's rundown as a spreadsheet for the one graphic given: a cue per row. */
  sheet?: RundownSheet;
  /** The player the production goes to air in, for the next steps; every route when absent. */
  player?: Player;
  /** Save the one graphic as a new version of this library graphic, instead of a new copy. */
  replace?: string;
  /** Say what the save would do to the production, and save nothing. */
  plan?: boolean;
  /** For graphics an earlier delivery put in the production: 'update' brings them to this version,
   *  'add' saves them again as new. Unsaid, a save that meets one stops and says so. */
  repeat?: 'update' | 'add';
  /** What the user asked the agent for, sent with a new delivery only (#3436). The deployment keeps
   *  it for review when the account allows it and drops it otherwise; a new version keeps none. */
  brief?: string;
}

/** The refusal every entrance gives before it starts a browser. */
export function notLoggedIn(origin: string): string {
  return `Not logged in to ${origin} - run \`noacg login\` first (or set NOACG_AGENT_KEY). No account? \`noacg pack <packages> --name "<show>" --out <new folder>\` writes a folder that goes on air in OBS or vMix without one.`;
}

/** The usage problem with these arguments, or null - checked before any browser starts. */
export function saveArgsProblem(
  inputs: string[],
  opts: Pick<SaveOptions, 'name' | 'production' | 'replace' | 'folder' | 'brief' | 'plan' | 'repeat'>,
  names = { name: '--name', production: '--production', layer: '--layer', replace: '--replace', folder: '--folder', brief: '--brief-file', plan: '--plan', update: '--update', again: '--again' },
): string | null {
  if (!inputs.length) return 'save needs a package directory or .zip.';
  if (opts.replace !== undefined) {
    const replace = names.replace;
    if (!isUuid(opts.replace.trim())) return `${replace} needs the id of the library graphic to save a new version of (the id an earlier save printed).`;
    if (inputs.length > 1) return `${replace} saves one graphic as a new version; give one package.`;
    if (opts.production) return `${replace} updates the productions that already use the graphic; it does not take ${names.production}.`;
    if (opts.name || opts.folder) return `${replace} keeps the graphic's name and folder in the library; leave out ${names.name} and ${names.folder}.`;
    if (opts.brief) return `${replace} saves a new version, which keeps no brief; leave out ${names.brief}.`;
    if (opts.repeat || opts.plan) return `${replace} updates one graphic by its id; leave out ${opts.plan ? names.plan : opts.repeat === 'update' ? names.update : names.again}.`;
  }
  if (!opts.production && opts.plan) return `${names.plan} says what a save would do to a production: add ${names.production}.`;
  if (!opts.production && opts.repeat === 'update') return `${names.update} updates the graphics already in a production: add ${names.production}. To update one graphic in the library, use ${names.replace}.`;
  if (inputs.length > MAX_SET_GRAPHICS) return `save takes at most ${MAX_SET_GRAPHICS} graphics in one delivery; save the rest in another.`;
  if (opts.name && inputs.length > 1) return `${names.name} names one graphic; with several, each keeps the name its definition gives it.`;
  const production = opts.production;
  if (production) {
    if (!production.name.trim()) return `${names.production} needs the production's name or id.`;
    if ((production.layers?.length ?? 0) > inputs.length || production.layers?.some((l) => !Number.isInteger(l) || l < 1 || l > 100)) {
      return `${names.layer} gives each graphic's layer, a whole number from 1 to 100, in the order the packages are given.`;
    }
    // `first` places cues in an existing production, and an existing one keeps its own set-up.
    if (production.first && (production.folders?.length || production.pins?.length || production.data || production.bindings)) return 'Folders and pins come with a new production, as shared data does, and --first adds to an existing one.';
  }
  return null;
}

/** The save as one call, shared by the CLI command and the MCP tool. */
export async function savePackages(inputs: string[], opts: SaveOptions, bridge: BridgeClient, log: (line: string) => void): Promise<SaveOutcome> {
  const origin = noacgUrl();
  const found = await resolveKey(origin);
  if (!found) return { ok: false, reason: 'not-logged-in', error: notLoggedIn(origin) };

  const prepared: Array<Prepared & { type: string; item: string; fields: string[]; ownReader: boolean; sheetFields?: Record<string, string[]>; validation: BridgeValidation }> = [];
  const failures: NonNullable<SaveOutcome['failures']> = [];
  for (const input of inputs) {
    const { bytes, fileName } = await readPackageInput(input);
    const pkg = await bridge.readPackage(bytes, fileName);
    if (!pkg.imported) {
      return { ok: false, reason: 'not-a-noacg-package', error: `${input}: only a NoaCG/SPX package can be saved to the library (a third-party OGraf Graphic has no NoaCG sources yet - docs/AGENT_CLI.md "Future").` };
    }
    const template = (await bridge.normalize(pkg.imported.template)).template;
    const name = (inputs.length === 1 && opts.name?.trim()) || template.name || path.basename(input).replace(/\.zip$/i, '');
    if (opts.sheet && opts.production) {
      const cues = await cuesFromSheet(opts.sheet, name, template, bridge, log);
      if (typeof cues === 'string') return { ok: false, reason: 'bad-rundown', error: `Not saved - ${cues}` };
      opts = { ...opts, production: { ...opts.production, cues } };
    }
    log(`Validating "${template.name}"…`);
    const validation = await bridge.validate(template, { bench: opts.bench ?? true, houseContract: opts.houseContract ?? true });
    if (!validation.ok) {
      failures.push({ input, validation });
      continue;
    }
    const origin = { tool: 'noacg-cli', version: cliVersion(), item: itemIdentity(template) };
    const doc = await bridge.graphicDoc(template, { name, ...(opts.folder ? { folder: opts.folder } : {}), origin });
    prepared.push({ input, name, doc, type: template.type, item: origin.item, fields: template.fields.map((f) => f.field), ownReader: template.js.includes(LIVE_DATA_OPEN), ...(opts.production?.sheets && (await bridge.rundownTakes()).includes('sheets') ? { sheetFields: await bridge.sheetFields(template) } : {}), validation });
  }
  const single = inputs.length === 1 ? failures[0]?.validation : undefined;
  if (failures.length) {
    const error = inputs.length === 1
      ? `Not saved - the graphic has ${failures[0].validation.merged.errors.length} error(s). Fix them (\`noacg validate\`) and save again.`
      : `Nothing saved - ${failures.map((f) => `"${f.input}" (${f.validation.merged.errors.length} error(s))`).join(', ')} failed validation. Fix them (\`noacg validate\`) and save again.`;
    return { ok: false, reason: 'invalid', ...(single ? { validation: single } : { failures }), error };
  }
  // Warnings travel with the outcome, apart from whether it was delivered.
  const reports = inputs.length === 1 ? { validation: prepared[0].validation } : { validations: prepared.map(({ input, validation }) => ({ input, validation })) };
  const docs = prepared.map((p) => p.doc);
  if (opts.replace) return replaceOne(origin, found.key, opts.replace.trim().toLowerCase(), inputs[0], docs[0], reports, log);
  // The rundown names graphics by the names they are saved under: say a stray one before sending.
  const names = prepared.map((p) => p.name);
  if (opts.production) {
    const twice = names.find((n, i) => names.indexOf(n) !== i);
    if (twice) return { ok: false, reason: 'invalid', error: `Not saved - two graphics are both named "${twice}"; a production tells its graphics apart by name. Rename one (its definition's name).`, ...reports };
    const stray = opts.production.cues?.find((c) => c.graphic !== undefined && !names.includes(c.graphic));
    if (stray) return { ok: false, reason: 'invalid', error: `Not saved - the rundown cues "${stray.graphic}", which is not one of: ${names.map((n) => `"${n}"`).join(', ')}.`, ...reports };
    const handover = handoverProblem(opts.production, opts.production.cues, names) ?? (await durationProblem(opts.production.cues, bridge)) ?? (await showRowsProblem(opts.production, bridge));
    if (handover) return { ok: false, reason: 'invalid', error: `Not saved - ${handover}`, ...reports };
  }
  const session: Session = { origin, key: found.key, log };
  if (!opts.production) return deliverSet(session, prepared, opts, reports);
  const planned = prepared.map((p) => ({ name: p.name, type: p.type, item: p.item, ...(opts.production!.bindings ? { fields: p.fields, ...(p.ownReader ? { ownReader: true as const } : {}), ...(p.sheetFields ? { sheetFields: p.sheetFields } : {}) } : {}) }));
  const ask = async (): Promise<DeliveryPlan | SaveOutcome | null> => {
    try {
      return await planDelivery(origin, found.key, planned, opts.production!, opts.repeat, filesOf(docs));
    } catch (e) {
      const why = isRefusal(e) ? explainFailure(e.failure) : `what is in the production could not be read (${e instanceof Error ? e.message : String(e)}). Nothing was saved. Try again.`;
      return { ok: false, reason: 'refused', error: `Not saved: ${why}`, ...reports };
    }
  };
  if (!opts.plan && opts.repeat === 'add') return deliverSet(session, prepared, opts, reports);
  const sentBefore = opts.plan || opts.repeat ? null : await knownOperation(setFingerprint(origin, found.key, docs, opts.production));
  const plan = await ask();
  if (sentBefore) {
    // The same set sent before is resumed. Graphics that are there already are its own only when it
    // landed, and "already saved" would be wrong once the production holds another version of them.
    const there = plan && !('ok' in plan) ? plan.graphics.filter((g) => g.action === 'ask') : [];
    if (!there.length || (there.every((g) => g.same) && (await readDelivery(origin, found.key, sentBefore).catch(() => null)))) return deliverSet(session, prepared, opts, reports);
  }
  if (plan && 'ok' in plan) return plan;
  if (!plan) {
    // A deployment from before the plan: a plain save is what it always was, and nothing else is.
    if (!opts.plan && !opts.repeat) return deliverSet(session, prepared, opts, reports);
    return { ok: false, reason: 'no-plan', error: `The NoaCG at ${origin} cannot ${opts.plan ? 'say what a save would do' : 'update the graphics of a production in a save'} yet. Nothing was saved.`, ...reports };
  }
  const todo = opts.plan && plan.production.isNew ? leftToDo(opts.production) : [];
  if (opts.plan) return { ok: !plan.refused, plan, ...(todo.length ? { leftToDo: todo } : {}), ...(plan.refused ? { reason: plan.graphics.some((g) => g.action === 'ask') ? 'already-there' as const : 'refused' as const, error: plan.refused } : {}), ...reports };
  if (plan.refused) {
    const asking = plan.graphics.some((g) => g.action === 'ask');
    return { ok: false, reason: asking ? 'already-there' : 'refused', error: `Not saved: ${plan.refused}${asking ? ' Run the save again with --update or --again.' : ''}`, plan, ...reports };
  }
  return opts.repeat === 'update' && !plan.production.isNew ? updateSet(session, prepared, opts, plan, reports, ask) : deliverSet(session, prepared, opts, reports);
}

type Reports = Pick<SaveOutcome, 'validation' | 'validations'>;
interface Session {
  origin: string;
  key: string;
  log: (line: string) => void;
}
interface Prepared {
  input: string;
  name: string;
  doc: Record<string, unknown>;
}

/**
 * `--update`: what is new goes in as a set, what is there with another design gets this one, and what
 * is there already is left alone. Each step is its own operation, so a run that stopped half way is
 * finished by the same command: it finds what landed and does the rest.
 */
async function updateSet(session: Session, prepared: Prepared[], opts: SaveOptions, plan: DeliveryPlan, reports: Reports, ask: () => Promise<DeliveryPlan | SaveOutcome | null>): Promise<SaveOutcome> {
  const request = opts.production!;
  const at = (i: number): SavedGraphic => ({ input: prepared[i].input, id: plan.graphics[i].graphicId ?? '', name: plan.graphics[i].poolName, url: plan.graphics[i].url ?? '' });
  const indexes = (action: string) => prepared.flatMap((_, i) => (plan.graphics[i].action === action ? [i] : []));
  const adding = indexes('add');
  const kept = indexes('keep').map((i) => ({ ...at(i), ...(plan.graphics[i].edited ? { edited: true as const } : {}) }));
  const updated: NonNullable<SaveOutcome['updated']> = [];
  const { id = '', url = '', name } = plan.production;
  let outcome: SaveOutcome = { ok: true, graphics: [], production: { id, name, url, added: true }, ...reports };
  if (adding.length) {
    const names = new Set(adding.map((i) => prepared[i].name));
    const cues = request.cues?.filter((c) => c.graphic === undefined || names.has(c.graphic));
    const layers = request.layers?.filter((_, i) => names.has(prepared[i].name));
    const { cues: _cues, layers: _layers, ...rest } = request;
    const adds: ProductionRequest = { ...rest, ...(layers?.length ? { layers } : {}), ...(cues?.length ? { cues } : {}) };
    outcome = await deliverSet(session, adding.map((i) => prepared[i]), { ...opts, production: adds }, reports);
    if (outcome.replayed && outcome.operationId) {
      // An earlier delivery answered, and wrote nothing now: the graphics were taken out of the
      // production since, or that delivery landed after the plan was read. The next look says which.
      await forgetOperation(setFingerprint(session.origin, session.key, adding.map((i) => prepared[i].doc), adds), outcome.operationId);
      const next = await ask();
      if (next && 'ok' in next) return next;
      if (next && !next.refused) return updateSet(session, prepared, opts, next, reports, ask);
    }
    if (!outcome.ok) return outcome;
  }
  for (const i of indexes('update')) {
    const send = () => replaceOne(session.origin, session.key, plan.graphics[i].graphicId!, prepared[i].input, prepared[i].doc, {}, session.log, undefined, true);
    let one = await send();
    // An earlier update to this same version answered, and the production has moved on since: the
    // operation is forgotten by now, so this send writes it.
    if (one.replayed) one = await send();
    if (!one.ok) {
      const done = [...(outcome.graphics ?? []), ...updated].map((g) => `"${g.name}"`);
      return { ...outcome, ok: false, reason: one.reason, updated, kept, error: `"${prepared[i].name}": ${one.error}${done.length ? ` Done before it: ${done.join(', ')}.` : ''} Run the same command again to finish the rest.` };
    }
    updated.push({ ...at(i), dropped: one.replaced?.dropped ?? [], alsoIn: (one.replaced?.productions ?? []).filter((p) => p.id !== id).map((p) => p.name) });
  }
  const leftOut = notDone(plan);
  return { ...outcome, updated, kept, ...(leftOut.length ? { leftOut } : {}) };
}

/** What a save asks for that a graphic already in the production does not take. */
function notDone(plan: DeliveryPlan): string[] {
  const n = plan.cuesLeftOut;
  return [
    ...(n ? [`${n} cue${n === 1 ? '' : 's'} of the rundown left out: their graphics are there already and keep their own cues.`] : []),
    ...plan.graphics.flatMap((g) => (g.askedLayer === undefined ? [] : [`"${g.name}" stays on layer ${g.layer}, not ${g.askedLayer}: a graphic that is there already keeps its layer.`])),
  ];
}

/** The records as one request can carry them: as they are when they fit, else with their large files
 *  sent to the account's storage first - or why not. Nothing of the delivery itself is written yet. */
async function fitted(
  origin: string,
  key: string,
  docs: Array<Record<string, unknown>>,
  body: (docs: Array<Record<string, unknown>>) => unknown,
  log: (line: string) => void,
): Promise<{ docs: Array<Record<string, unknown>> } | SaveOutcome> {
  if (fitsOneRequest(docs, body(docs))) return { docs };
  try {
    const sent = await sendLargeFiles(origin, key, docs, log, body);
    if (sent && fitsOneRequest(sent, body(sent))) return { docs: sent };
    const bytes = Buffer.byteLength(JSON.stringify(body(sent ?? docs)));
    const advice = sent
      ? docs.length === 1 ? 'Make it smaller and save it again.' : 'Save them in smaller groups.'
      : `The NoaCG at ${origin} takes no larger files yet: save in smaller groups, and keep pictures small.`;
    return { ok: false, reason: 'too-large', error: `Not saved: ${docs.length === 1 ? 'the graphic comes' : 'these graphics come'} to ${(bytes / 1e6).toFixed(1)} MB and one delivery holds ${MAX_SET_BYTES / 1e6} MB. ${whatFills(sent ?? docs)} ${advice}` };
  } catch (e) {
    if (isRefusal(e)) return { ok: false, reason: e.failure.status === 413 ? 'too-large' : 'refused', error: `Not saved: ${explainFailure(e.failure)}` };
    return { ok: false, reason: 'refused', error: `Not saved: a file could not be sent (${e instanceof Error ? e.message : String(e)}). Run the same command again: it goes on where it stopped.` };
  }
}

/** Send a set, with its production when it has one, as one operation. */
async function deliverSet({ origin, key, log }: Session, prepared: Prepared[], opts: SaveOptions, reports: Reports): Promise<SaveOutcome> {
  const docs = prepared.map((p) => p.doc);
  const names = prepared.map((p) => p.name);
  const inputs = prepared.map((p) => p.input);
  const again = opts.repeat === 'add';
  const sending = await fitted(origin, key, docs, (graphics) => ({ graphics, ...(opts.production ? { production: opts.production } : {}), ...(opts.brief ? { brief: opts.brief } : {}) }), log);
  if ('ok' in sending) return { ...sending, ...reports };

  const fingerprint = setFingerprint(origin, key, docs, opts.production, undefined, again);
  const { operationId, resumed } = await operationFor(fingerprint);
  const what = `${docs.length === 1 ? `"${prepared[0].name}"` : `${docs.length} graphics`}${opts.production ? ` and the production "${opts.production.name}"` : ''}`;
  log(`${resumed ? 'Resuming' : 'Saving'} ${what} under operation ${operationId}…`);
  const sent = await deliverSetAndConfirm(origin, key, operationId, names, () => patiently(() => saveGraphicSet(origin, key, sending.docs, operationId, opts.production, opts.brief), log), undefined, opts.production?.name);
  // The single door saves a graphic, never a production: a deployment without the production
  // destination is told as such, not silently given the library half.
  if (!sent.ok && sent.reason === 'unsupported' && opts.production) {
    return { ok: false, reason: 'no-production', operationId, receipt: sent.receipt, error: `Not saved: the NoaCG at ${origin} cannot make a production, or add to one, in a delivery yet. Save without --production for the library only, or send it with \`noacg pack --save\` to install on Home.`, ...reports };
  }
  if (!sent.ok && sent.reason === 'unsupported' && docs.length === 1) {
    const old = await saveOneTheOldWay(origin, key, operationId, inputs[0], names[0], docs[0], reports);
    if (old.reason === 'deleted') await forgetOperation(fingerprint, operationId);
    return old;
  }
  if (!sent.ok) {
    // A conflict ties this content to an operation that is not its own; let the next run start afresh.
    if (sent.reason === 'conflict') await forgetOperation(fingerprint, operationId);
    const error = sent.reason === 'unverified' || sent.reason === 'conflict' ? sent.error : `Not saved: ${sent.error}`;
    return { ok: false, reason: sent.reason === 'unsupported' ? 'refused' : sent.reason, operationId, receipt: sent.receipt, error, ...reports };
  }
  const graphics = (sent.graphics ?? []).map((g, i) => ({ input: inputs[i], id: g.id, name: g.name || names[i], url: g.url }));
  // A deployment from before the production destination reads only the graphics: the set is in the
  // library, but no production was made - which is not what was asked, so it is not `ok`.
  if (opts.production && !sent.production) {
    // Saved under a library-only hash: the same command after an upgrade must not meet it as a conflict.
    await forgetOperation(fingerprint, operationId);
    return {
      ok: false,
      reason: 'no-production',
      graphics,
      operationId,
      receipt: sent.receipt,
      error: `Saved the graphics to the library, but the NoaCG at ${origin} made no production: it is too old for one. Add them to a production in the studio, or send them with \`noacg pack --save\` to install on Home.`,
      ...reports,
    };
  }
  // An earlier delivery answered again: the user may have done some of it since.
  const todo = sent.replayed ? [] : leftToDo(opts.production ?? {});
  const outcome: SaveOutcome = {
    ok: true,
    ...(graphics.length === 1 ? { id: graphics[0].id, url: graphics[0].url, name: graphics[0].name } : {}),
    graphics,
    ...(sent.production ? { production: sent.production } : {}),
    ...(sent.production && todo.length ? { leftToDo: todo } : {}),
    operationId,
    replayed: Boolean(sent.replayed),
    receipt: sent.receipt,
    ...(sent.brief ? { brief: sent.brief } : {}),
    ...reports,
  };
  // An earlier delivery of this set, answered again, whose graphics were deleted since: they are
  // NOT in the library, and saying "saved" would be the false claim this receipt exists to prevent.
  const deleted = sent.receipt.resources.filter((r) => r.state === 'missing' && r.kind === 'graphic').length;
  const productionGone = sent.receipt.resources.some((r) => r.state === 'missing' && r.kind === 'production');
  if (deleted || productionGone) {
    // Forgotten, so the same save run again is a new delivery that puts the set back.
    await forgetOperation(fingerprint, operationId);
    const gone = [
      ...(deleted ? [`${deleted} of its graphics ${deleted === 1 ? 'was' : 'were'} deleted since`] : []),
      ...(productionGone ? ['its production was deleted since'] : []),
    ].join(' and ');
    const kept = deleted === 0 ? ' Its graphics are still in the library: add them to a production in the studio, or run the same save again for a new delivery, which saves another copy of each.' : ' Run the same save again to deliver the whole set again as a new delivery.';
    const error = `This set was saved earlier under operation ${operationId}, and ${gone}, so it is not all there.${kept}`;
    return { ...outcome, ok: false, reason: 'deleted', error };
  }
  // Added again on purpose, and landed: the same command later means another copy, not this one's replay.
  if (again) await forgetOperation(fingerprint, operationId);
  // All there: a new production comes with the operator's steps to air. One added to is the
  // operator's already, set up the way they run it: its steps only when a player was named.
  return outcome.production && (!outcome.production.added || opts.player) ? { ...outcome, nextSteps: onAirSteps(opts.player) } : outcome;
}

/** How long `replaceOne` waits before sending the same new version again after no answer. */
export const REPLACE_RETRY_MS = [1000, 3000];

/** Send one graphic as a new version of the library graphic `graphicId`, under an operation named
 *  before the write: the same command again after a lost answer is answered, never applied twice. */
export async function replaceOne(
  origin: string,
  key: string,
  graphicId: string,
  input: string,
  doc: Record<string, unknown>,
  reports: Pick<SaveOutcome, 'validation'>,
  log: (line: string) => void,
  delays = REPLACE_RETRY_MS,
  /** Refused when somebody changed the design in the studio since it was delivered. */
  unedited = false,
): Promise<SaveOutcome> {
  const sending = await fitted(origin, key, [doc], ([graphic]) => ({ replace: graphicId, graphic }), log);
  if ('ok' in sending) return { ...sending, ...reports };
  const fingerprint = setFingerprint(origin, key, [doc], undefined, graphicId);
  const { operationId, resumed } = await operationFor(fingerprint);
  log(`${resumed ? 'Resuming' : 'Saving'} a new version of graphic ${graphicId} under operation ${operationId}…`);
  let lost: unknown = null;
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, delays[attempt - 1]));
    try {
      const done = await patiently(() => replaceGraphic(origin, key, graphicId, sending.docs[0], operationId, unedited), log);
      const g = done.graphic;
      // Landed: forgotten, so the same content sent later (an undo to this version) is a new
      // version, not this operation's replay. An answer to this run's own resend is this run's write.
      await forgetOperation(fingerprint, operationId);
      const replayed = done.replayed && attempt === 0;
      return { ok: true, id: g.id, url: g.url, name: g.name, graphics: [{ input, id: g.id, name: g.name, url: g.url }], operationId, replayed, replaced: { productions: done.productions, dropped: done.dropped ?? [] }, ...reports };
    } catch (e) {
      if (isRefusal(e)) {
        const { status, code, message } = e.failure;
        // A rate limit or a credential refusal is checked before the operation's claim, so after an
        // earlier send of it (an answer lost in this run, or a resumed run) it says nothing about
        // whether that send landed: keep the operation, so the same command again is answered.
        if ((lost !== null || resumed) && (status === 429 || status === 401 || status === 403)) {
          return { ok: false, reason: 'unverified', operationId, error: `Unconfirmed: an earlier send of this new version may have landed, and this one was refused: ${explainFailure(e.failure)} Run the same command again: it resumes operation ${operationId} and cannot apply the new version twice.`, ...reports };
        }
        // Any other refusal is final for this content under this operation: the next run starts afresh.
        await forgetOperation(fingerprint, operationId);
        if (status === 404) {
          return { ok: false, reason: 'no-replace', operationId, error: `Not saved: the NoaCG at ${origin} cannot save a new version of a graphic yet. Nothing was saved, and no copy was made.`, ...reports };
        }
        if (status === 409 && code === 'conflict') return { ok: false, reason: 'conflict', operationId, error: message, ...reports };
        return { ok: false, reason: 'refused', operationId, error: `Not saved: ${explainFailure(e.failure)}`, ...reports };
      }
      lost = e;
    }
  }
  const why = lost instanceof Error ? lost.message : String(lost);
  return { ok: false, reason: 'unverified', operationId, error: `Unconfirmed: ${why}. Run the same command again: it resumes operation ${operationId} and cannot apply the new version twice.`, ...reports };
}

/** A graphic's ITEM IDENTITY: the digest of its normalized sources (digest.ts), as hex. `save` writes
 *  it on the library record and `pack` on the package entry, so the two name one graphic alike. */
export function itemIdentity(template: Parameters<typeof sourceDigest>[0]): string {
  return sourceDigest(template).slice('sha256:'.length);
}

/** One graphic to a deployment from before the set door: the single save door it always had, under
 *  the same operation - asked about first, so a rerun after a lost answer never saves it twice. */
export async function saveOneTheOldWay(
  origin: string,
  key: string,
  operationId: string,
  input: string,
  name: string,
  doc: Record<string, unknown>,
  reports: Pick<SaveOutcome, 'validation' | 'validations'>,
): Promise<SaveOutcome> {
  const earlier = await readDelivery(origin, key, operationId).catch(() => null);
  const graphicOf = (receipt: DeliveryReceipt) => receipt.resources.find((r) => r.kind === 'graphic');
  const g = earlier ? graphicOf(earlier) : undefined;
  if (earlier && g) {
    const outcome: SaveOutcome = { ok: true, id: g.id, url: g.link, name, graphics: [{ input, id: g.id, name, url: g.link }], operationId, replayed: true, receipt: earlier, ...reports };
    if (g.state === 'saved') return outcome;
    // Saved earlier and deleted since: not in the library. The caller forgets the operation.
    return { ...outcome, ok: false, reason: 'deleted', error: `"${name}" was saved earlier under operation ${operationId} and deleted since, so it is not in the library. Run the same save again to put it back.` };
  }
  const one = await deliverAndConfirm(origin, key, 'graphic', (op) => saveGraphic(origin, key, doc, op), operationId);
  if (!one.ok) return { ok: false, reason: one.reason, operationId, receipt: one.receipt, error: one.reason === 'unverified' ? one.error : `Not saved: ${one.error}`, ...reports };
  const graphic = { input, id: one.id ?? '', name, url: one.url ?? '' };
  return { ok: true, id: graphic.id, url: graphic.url, name, graphics: [graphic], operationId, receipt: one.receipt, ...reports };
}

/** The validation reports a save carries (warnings included), one per graphic. */
export function describeReports(outcome: SaveOutcome): string[] {
  if (outcome.validation) return [describeValidation(outcome.validation)];
  return (outcome.validations ?? []).map((v) => `${v.input}:\n${describeValidation(v.validation)}`);
}

/** What a finished save says to a person, in the terminal and in the MCP tool. */
export function describeSave(outcome: SaveOutcome): string[] {
  if (outcome.ok && outcome.replaced) return describeReplace(outcome);
  if (outcome.plan) return [...(outcome.ok ? [] : [outcome.error ?? 'Not saved.']), ...describePlan(outcome.plan), ...(outcome.leftToDo ?? []), 'Nothing was saved.'];
  if (outcome.ok && outcome.updated) return describeUpdate(outcome);
  if (!outcome.ok || !outcome.receipt) {
    const lines = (outcome.failures ?? []).map((f) => `${f.input}:\n${describeValidation(f.validation)}`);
    // What did land is named with its link even when the delivery is not what was asked (an older
    // deployment that made no production, graphics deleted since): the person needs every link.
    const states = new Map((outcome.receipt?.resources ?? []).map((r) => [r.id, r.state]));
    const line = (name: string, id: string, url: string) => {
      const state = states.get(id);
      return `- ${name} -> ${url}${state && state !== 'saved' ? ` (${state})` : ''}`;
    };
    const landed = [
      ...(outcome.production ? [line(`production "${outcome.production.name}"`, outcome.production.id, outcome.production.url)] : []),
      ...(outcome.graphics ?? []).map((g) => line(`"${g.name}"`, g.id, g.url)),
    ];
    return [...lines, outcome.error ?? 'Not saved.', ...landed];
  }
  const graphics = outcome.graphics ?? [];
  const lines: string[] = [];
  const production = outcome.production;
  const count = graphics.length === 1 ? '1 graphic' : `${graphics.length} graphics`;
  if (outcome.replayed) lines.push(`Already saved under this operation - nothing new was saved, and these are the same ${production ? 'graphics and production' : 'graphics'}:`);
  if (graphics.length <= 1 && !outcome.replayed && !production) return [`Saved "${outcome.name ?? graphics[0]?.name}".`, ...describeReceipt(outcome.receipt)];
  if (!outcome.replayed) {
    lines.push(
      production?.added
        ? `Saved ${count} to the library and added ${graphics.length === 1 ? 'it' : 'them'} to the production "${production.name}" as new cues, Off:`
        : production
          ? `Saved ${count} and the production "${production.name}" in one delivery:`
          : `Saved ${graphics.length} graphics in one delivery:`,
    );
  }
  if (production) {
    const state = outcome.receipt.resources.find((r) => r.kind === 'production')?.state;
    lines.push(`- production "${production.name}" -> ${production.url}${state && state !== 'saved' ? ` (${state})` : ''}`);
  }
  const states = new Map(outcome.receipt.resources.map((r) => [r.id, r.state]));
  for (const g of graphics) {
    const state = states.get(g.id);
    lines.push(`- "${g.name}" -> ${g.url}${state && state !== 'saved' ? ` (${state})` : ''}`);
  }
  const checked = outcome.receipt.verified ? 'confirmed by reading it back from the account' : 'accepted by the server, not yet read back';
  lines.push(`In ${production ? 'the account' : 'the library'} of ${destinationOf(outcome.receipt)} (${checked}).`);
  if (outcome.receipt.nextAction) lines.push(outcome.receipt.nextAction);
  lines.push(`Operation ${outcome.receipt.operationId}.`);
  if (outcome.brief) lines.push(outcome.brief === 'kept' ? 'The brief was kept for review: this account allows NoaCG to use its data to improve NoaCG.' : 'The brief was not kept for review.');
  lines.push(...(outcome.leftToDo ?? []));
  // The steps are the operator's: the save itself publishes and airs nothing.
  if (outcome.nextSteps) lines.push(...describeOnAir(outcome.nextSteps), 'The production link opens it ready to run; nothing is published or on air until the operator does that.');
  // Said as it is: the save takes nothing to air, but a published production's open page puts a new
  // graphic on its outputs, ready to Take, as it does for one the operator adds by hand.
  if (production?.added) lines.push('Nothing was taken or put on air. If the production is published and open, the new cues are ready on its outputs for the operator to Take.');
  return lines;
}

/** What a save would do, in the order a person asks it: where, what of it, and is it on air. */
export function describePlan(plan: DeliveryPlan): string[] {
  const { production } = plan;
  const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
  const lines = [
    production.isNew
      ? `A new production, "${production.name}".`
      : `The ${production.team ? 'team ' : ''}production "${production.name}"${production.published ? ', which is published' : ''} -> ${production.url}`,
  ];
  for (const g of plan.graphics) {
    const layer = g.layer === undefined ? '' : ` on layer ${g.layer}`;
    const says = {
      add: `new${layer}${g.poolName === g.name ? '' : `, named "${g.poolName}" there`}`,
      update: `there already${layer}, gets this version; its cues keep their text and place${g.alsoIn?.length ? `. So does its copy in ${g.alsoIn.map((n) => `"${n}"`).join(', ')}` : ''}`,
      keep: `there already${layer} with this design${g.edited ? ', edited in the studio since' : ''}, left as it is`,
      ask: `there already${layer}, ${g.edited ? 'edited in the studio since' : g.same ? 'with this design' : g.graphicId ? 'with another design' : 'and not in your library'}`,
      blocked: `there already${layer}, cannot be updated: ${g.reason ?? ''}`,
    }[g.action];
    lines.push(`- "${g.name}": ${says}`);
  }
  if (plan.cues.length) {
    const place = plan.position ? (plan.position.beside === null ? '' : ` ${plan.position.place === 'last' ? 'after the last cue' : 'before the first cue'} "${plan.position.beside}"`) : '';
    lines.push(`${count(plan.cues.length, 'new cue')}${place}: ${plan.cues.map((c) => `"${c.label}"${c.duration === undefined ? '' : ` (out after ${c.duration} s)`}${c.needs === 'file' ? ' (file to choose)' : c.needs ? ' (locked until the user tests or allows it)' : ''}`).join(', ')}`);
  }
  lines.push(...notDone(plan));
  if (plan.folders.length) lines.push(`${count(plan.folders.length, 'folder')}: ${plan.folders.map((f) => `"${f.name}"`).join(', ')}`);
  if (plan.pins.length) lines.push(`${count(plan.pins.length, 'pin')}: ${plan.pins.map((p) => `"${pinTarget(p)}"`).join(', ')}`);
  if (plan.bound) lines.push(`Shared data fills ${count(plan.bound.fields, 'field')} on ${count(plan.bound.graphics, 'graphic')}.`);
  if (plan.storage) {
    const { used, limit, adds } = plan.storage;
    const mb = (bytes: number) => (bytes / (1024 * 1024)).toFixed(1);
    lines.push(`Storage: ${mb(used)} of ${mb(limit)} MB used, and this adds ${adds ? `at most ${mb(adds)} MB` : 'nothing'}.${used + adds > limit ? ' That does not fit: make the files smaller.' : ''}`);
  }
  if (!plan.refused) lines.push(production.published ? 'A save takes nothing and stops nothing. The outputs show it when the production is next published: Publish changes, or at once when automatic updates are on.' : 'Off air: a save takes nothing, stops nothing and publishes nothing.');
  return lines;
}

/** What `--update` did to each graphic of the production. */
function describeUpdate(outcome: SaveOutcome): string[] {
  const { updated = [], kept = [], graphics = [], production } = outcome;
  const line = (g: SavedGraphic) => `- "${g.name}" -> ${g.url}`;
  const lines = [updated.length + graphics.length ? `Updated the production "${production?.name}" -> ${production?.url}` : `The production "${production?.name}" already has these versions; nothing was saved -> ${production?.url}`];
  if (updated.length) lines.push('New version, every cue with its values, layer and place kept:', ...updated.map(line));
  for (const g of updated) if (g.dropped.length) lines.push(`"${g.name}" no longer has the field ${g.dropped.map((f) => `"${f}"`).join(', ')}: values cues hold for it no longer show.`);
  for (const g of updated) if (g.alsoIn.length) lines.push(`"${g.name}" has the new version in ${g.alsoIn.map((n) => `"${n}"`).join(', ')} too.`);
  if (graphics.length) lines.push('Added as new cues, Off:', ...graphics.map(line));
  if (kept.length) lines.push('Already this version, left as they were:', ...kept.map((g) => `${line(g)}${g.edited ? ' (edited in the studio since)' : ''}`));
  lines.push(...(outcome.leftOut ?? []));
  if (updated.length) lines.push('Nothing on air changed. The outputs show a new version when the production is next published: Publish changes, or at once when automatic updates are on. A graphic already on air keeps its frame until its next Take.');
  return lines;
}

/** What a new version says: the graphic, the productions that now hold it, and when it reaches air. */
export function describeReplace(outcome: SaveOutcome): string[] {
  const productions = outcome.replaced?.productions ?? [];
  const lines = [
    outcome.replayed
      ? `Already saved under this operation - nothing new was written. This version of "${outcome.name}" was saved by it:`
      : `Saved a new version of "${outcome.name}" - the same graphic, no new copy:`,
    `- "${outcome.name}" -> ${outcome.url}`,
  ];
  if (productions.length) {
    lines.push(`${productions.length === 1 ? 'This production uses it and now holds' : 'These productions use it and now hold'} the new version, every cue with its values, layer and place kept:`);
    for (const p of productions) lines.push(`- production "${p.name}" -> ${p.url}`);
    lines.push(
      'Nothing on air changed. The outputs show the new version when the production is next published: Publish changes, or at once when automatic updates are on. A graphic already on air keeps its frame until its next Take.',
    );
  } else {
    lines.push('None of your own productions uses it yet.');
  }
  const dropped = outcome.replaced?.dropped ?? [];
  if (dropped.length) lines.push(`The new version has no field ${dropped.map((f) => `"${f}"`).join(', ')}: values cues hold for ${dropped.length === 1 ? 'it' : 'them'} no longer show.`);
  lines.push('A team production that uses it offers Update in the studio.', `Operation ${outcome.operationId}.`);
  return lines;
}

/** The longest brief a deployment keeps (its MAX_BRIEF_CHARS): a longer one is cut here, so a long
 *  file can never make the save itself too large. */
export const MAX_BRIEF_CHARS = 2000;

/** A brief as it is sent: one line, at most MAX_BRIEF_CHARS characters (whole characters, never half
 *  an emoji). Empty is no brief. */
export function briefText(value: string): string {
  return Array.from(value.replace(/\s+/g, ' ').trim()).slice(0, MAX_BRIEF_CHARS).join('').trim();
}

/** The brief from a file (`--brief-file`): read from a file rather than the command line, so the
 *  user's words never pass through a shell. */
export async function readBrief(file: string): Promise<string> {
  const text = await fs.readFile(path.resolve(file), 'utf8').catch((e: NodeJS.ErrnoException) => {
    throw new UsageError(e.code === 'ENOENT' ? `save: no brief file at "${file}".` : `save: cannot read the brief file "${file}": ${e.message}`);
  });
  return briefText(text);
}

export async function runSave(args: ParsedArgs, out: Out): Promise<number> {
  const inputs = args._.slice(1);
  // A bare `--production` or `--rundown` would otherwise read as absent and save library-only.
  refuseBareFlags(args, ['production', 'rundown', 'layer', 'player', 'replace', 'brief-file']);
  const update = flagBool(args, 'update', false);
  const again = flagBool(args, 'again', false);
  if (update && again) throw new UsageError('--update brings the graphics that are there to this version, and --again adds them as new: give one.');
  const replace = flagString(args, 'replace');
  const first = flagBool(args, 'first', false);
  const productionName = flagString(args, 'production');
  const rundownFile = flagString(args, 'rundown');
  const playerName = flagString(args, 'player');
  const briefFile = flagString(args, 'brief-file');
  // As `pack` reads it: one number is the first graphic's layer, the rest counting up.
  const listed = flagList(args, 'layer').flatMap((v) => v.split(',')).map((n) => Number(n));
  const layers = listed.length === 1 ? inputs.map((_, i) => listed[0] + i) : listed;
  if ((rundownFile || layers.length || playerName !== undefined || first) && productionName === undefined) throw new UsageError('--rundown, --layer, --player and --first describe a production: add --production "<its name or id>".');
  const given = rundownFile ? await readDeliveryRundown(rundownFile, inputs.length) : undefined;
  const opts: SaveOptions = {
    name: flagString(args, 'name'),
    folder: flagString(args, 'folder'),
    bench: flagBool(args, 'bench', true),
    houseContract: flagBool(args, 'house-contract', true),
    ...(replace !== undefined ? { replace } : {}),
    ...(flagBool(args, 'plan', false) ? { plan: true } : {}),
    ...(update ? { repeat: 'update' as const } : again ? { repeat: 'add' as const } : {}),
    ...(briefFile !== undefined ? { brief: await readBrief(briefFile) } : {}),
    ...(playerName !== undefined ? { player: parsePlayer(playerName) } : {}),
    ...(productionName !== undefined
      ? { production: { name: productionName, ...(layers.length ? { layers } : {}), ...(given && 'rundown' in given ? given.rundown : {}), ...(first ? { first: true as const } : {}) } }
      : {}),
    ...(given && 'sheet' in given ? { sheet: given.sheet } : {}),
  };
  // Every input must exist BEFORE the browser starts. `save` takes several packages, so a stray
  // word cannot be refused by count - an unquoted `--name Football scoreboard` hands it
  // "scoreboard" as a package - and the usual cause is worth naming.
  const missing: string[] = [];
  for (const input of inputs) if (!(await fs.stat(path.resolve(input)).catch(() => null))) missing.push(input);
  if (missing.length) {
    const listed = missing.map((m) => `"${m}"`).join(', ');
    const hint = opts.name ? ` If ${missing.length === 1 ? 'it is' : 'they are'} part of the graphic's name, quote it: --name "${[opts.name, ...missing].join(' ')}".` : '';
    throw new UsageError(`save: no package at ${listed}.${hint}`);
  }
  const problem = saveArgsProblem(inputs, opts);
  if (problem) throw new UsageError(problem);
  // The cheapest refusal first: no key means no save, and that answer needs no browser.
  if (!(await resolveKey(noacgUrl()))) {
    const error = notLoggedIn(noacgUrl());
    out.result({ ok: false, reason: 'not-logged-in', error } satisfies SaveOutcome);
    out.say(error);
    return EXIT_FINDINGS;
  }
  const bridge = await BridgeClient.connect({ siteOnly: true });
  try {
    const outcome = await savePackages(inputs, opts, bridge, (line) => out.log(line));
    out.result(outcome);
    for (const report of describeReports(outcome)) out.say(report);
    for (const line of describeSave(outcome)) out.say(line);
    if (outcome.ok) {
      if (!outcome.production && !outcome.replaced && !outcome.plan) {
        out.say(`${(outcome.graphics?.length ?? 1) > 1 ? 'They are' : 'It is'} in Home → Graphics the next time the studio opens (or at once on the link); add ${(outcome.graphics?.length ?? 1) > 1 ? 'them' : 'it'} to a production from there.`);
      }
      return EXIT_OK;
    }
    return EXIT_FINDINGS;
  } finally {
    await bridge.close();
  }
}
