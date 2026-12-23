// A GRAPHIC ON AN OGRAF SERVER, as the production keeps it (docs/work-specs/bridge-ograf-cues/spec.md,
// "Records and older pages"): the item's place and the manifest its form and its typed values come
// from. The cue over it is `source: 'ograf'`, so a build older than this one reads it as a cue it
// cannot read, keeps it and never sends it.
//
// Pure and importing nothing with a DOM, so Node runs it (scripts/ograf-cues.test.mjs).

import type { JsonValue } from './productionData';
import type { PlayoutItem, Show } from './shows';
import { cueKind } from './controlCue.ts';
import {
  DECLARED_VERSION, isRecord, migrateToTyped, readJson, readOgrafDeclared, typedReadOnly, typedValuesOf, typedWithDefaults,
  type DeclaredRead, type OgrafDeclared, type TypedValues,
} from './ografTyped.ts';

/** Where an OGraf graphic plays: a renderer, and a render target inside it as its own schema names it. */
export interface OgrafPlace {
  rendererId: string;
  renderTarget: Record<string, string | number | boolean>;
  /** What the rundown calls them, also while the server is away. */
  rendererName: string;
  targetName: string;
}

/** `PlayoutItem.ograf`. The place is absent until one is chosen; Take then says so. */
export interface OgrafItemData extends Partial<OgrafPlace> {
  manifest: { [key: string]: JsonValue };
}

type ItemLike = { id?: string; adapter?: string; ograf?: OgrafItemData };

/** `PlayoutItem.layer` on an OGraf item, which plays on no CasparCG layer. A page from before OGraf
 *  cues reads the item as CasparCG's, and its All out stops what it cannot name on a layer the rundown
 *  uses: on 0, a layer CasparCG has, that would be another operator's clip. No server has this one. */
export const OGRAF_NO_LAYER = -1;

/** The largest manifest a production keeps. */
export const OGRAF_MANIFEST_MAX_BYTES = 64 * 1024;

export const isOgrafItem = <T extends ItemLike>(item: T | null | undefined): item is T & { adapter: 'ograf' } => item?.adapter === 'ograf';

/** A cue over a graphic on an OGraf server, whatever became of its item. */
export const isOgrafCue = (cue: { source?: unknown } | null | undefined): boolean => cue?.source === 'ograf';

/** The `source` a cue over this item is saved with. */
export const cueSourceOf = (item: ItemLike): 'ograf' | 'playout' => (isOgrafItem(item) ? 'ograf' : 'playout');

/** A cue and its item name the same kind of server. A record where they do not is neither's: played
 *  as either, an OGraf graphic would be sent to CasparCG. */
export const sourceMatches = (cue: { source?: unknown }, item: ItemLike): boolean =>
  cueKind(cue) === 'server' && isOgrafCue(cue) === isOgrafItem(item);

/** A place whole enough to send to. The standard reads an empty filter as every graphic on the
 *  renderer, so nothing is ever sent without a render target. */
export function ografPlaceOf(item: ItemLike | null | undefined): Pick<OgrafPlace, 'rendererId' | 'renderTarget'> | null {
  const { rendererId, renderTarget } = item?.ograf ?? {};
  return completePlace({ rendererId, renderTarget }) ? { rendererId: rendererId!, renderTarget: renderTarget! } : null;
}

export function completePlace(place: { rendererId?: unknown; renderTarget?: unknown }): boolean {
  if (typeof place.rendererId !== 'string' || !place.rendererId.trim() || !isRecord(place.renderTarget)) return false;
  const values = Object.values(place.renderTarget);
  return values.length > 0 && values.every((v) => (typeof v === 'string' ? v.trim() !== '' : typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))));
}

/** `Studio A · Layer 2`, or '' while no place is chosen. */
export function ografPlaceName(item: ItemLike | null | undefined): string {
  if (!ografPlaceOf(item)) return '';
  const { rendererName, targetName, rendererId } = item!.ograf!;
  return [rendererName?.trim() || rendererId, targetName?.trim()].filter(Boolean).join(' · ');
}

/** The graphic's own declaration, in the shape a pool graphic's is read in. One object per manifest,
 *  because each is described once (`readOgrafDeclared`). */
const declarations = new WeakMap<object, OgrafDeclared>();
export function ografDeclaration(item: ItemLike | null | undefined): OgrafDeclared | undefined {
  const manifest = isOgrafItem(item) ? item.ograf?.manifest : undefined;
  if (!isRecord(manifest)) return undefined;
  let declared = declarations.get(manifest);
  if (!declared) declarations.set(manifest, (declared = { v: DECLARED_VERSION, manifest }));
  return declared;
}

export const ografDeclared = (item: ItemLike | null | undefined): DeclaredRead => readOgrafDeclared(ografDeclaration(item));

/** The manifest's step count: 1 when it names none, -1 when the graphic decides as it plays. */
export function ografStepCount(item: ItemLike | null | undefined): number {
  const n = item?.ograf?.manifest?.stepCount;
  return typeof n === 'number' && Number.isInteger(n) ? n : 1;
}

/** Why this graphic cannot be cued, or null. */
export function ografManifestRefusal(manifest: unknown): string | null {
  if (!isRecord(manifest) || readJson(manifest, 48)) return 'This graphic’s definition cannot be read.';
  if (new TextEncoder().encode(JSON.stringify(manifest)).length > OGRAF_MANIFEST_MAX_BYTES) return `This graphic’s definition is larger than ${OGRAF_MANIFEST_MAX_BYTES / 1024} KB.`;
  if (manifest.supportsRealTime === false) return 'This graphic is made for rendering to a file, not for live use.';
  const read = readOgrafDeclared({ v: DECLARED_VERSION, manifest });
  return read.status === 'ok' ? null : 'This graphic’s definition cannot be read.';
}

/** The typed values a new cue starts with: the manifest's defaults. Null when it takes no data. */
export function ografStartValues(item: ItemLike): TypedValues | null {
  const declared = ografDeclared(item);
  if (declared.status !== 'ok' || !declared.fields) return null;
  return migrateToTyped(declared.description, {}, { defaults: true, draft: true }).envelope ?? null;
}

/** A cue's values carried to a newer definition: each field that still exists keeps its value, a new
 *  one takes its default. Null when the newer one takes no data. */
export function ografCarried(typed: unknown, item: ItemLike): TypedValues | null {
  const fresh = ografStartValues(item);
  const was = typedValuesOf(typed);
  const declared = ografDeclared(item);
  if (!fresh || !was || declared.status !== 'ok' || !declared.fields) return fresh;
  const known = new Set((declared.fields.properties ?? []).map((p) => p.key));
  const kept = Object.fromEntries(Object.entries(was.values).filter(([key]) => known.has(key)));
  return { ...fresh, values: typedWithDefaults(declared.fields, kept).values };
}

/** The cues of an item whose typed values follow a new definition of it. A cue whose values another
 *  version wrote is never changed. */
export function carriedCues(show: Partial<Pick<Show, 'cues'>>, item: PlayoutItem): Map<string, TypedValues | null> {
  const typed = new Map<string, TypedValues | null>();
  for (const cue of show.cues ?? []) {
    if (cue.sourceId !== item.id || cue.typed === undefined || typedReadOnly(cue)) continue;
    const next = ografCarried(cue.typed, item);
    if (JSON.stringify(next ?? null) !== JSON.stringify(cue.typed)) typed.set(cue.id, next);
  }
  return typed;
}

export function landTyped(show: Partial<Pick<Show, 'cues'>>, typed: ReadonlyMap<string, TypedValues | null>): void {
  for (const cue of show.cues ?? []) {
    const next = typed.get(cue.id);
    if (next) cue.typed = next;
    else if (next === null) delete cue.typed;
  }
}

/** A definition and a cue can come from two browsers of a team: each cue made for another definition of
 *  its graphic than the one the record holds is carried to that one, or it could never be taken. */
export function settleOgrafCues(show: Partial<Pick<Show, 'cues' | 'playoutItems'>>): void {
  for (const item of show.playoutItems ?? []) {
    if (!isOgrafItem(item)) continue;
    const declared = ografDeclared(item);
    if (declared.status !== 'ok') continue;
    const other = (show.cues ?? []).filter((c) => sourceMatches(c, item) && typedValuesOf(c.typed) && typedValuesOf(c.typed)?.schema !== declared.description.schema);
    if (other.length) landTyped(show, carriedCues({ cues: other }, item));
  }
}
