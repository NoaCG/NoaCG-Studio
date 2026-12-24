// SETTING UP AN OGRAF SERVER, AND WHERE A GRAPHIC PLAYS ON IT (docs/work-specs/bridge-ograf-cues/spec.md,
// "The settings", "Adding a graphic" and "The cue"): what an address typed in Settings means, which
// renderer new cues use, and which of its places a graphic is given or offered. Plain functions over
// what the server lists, run in Node (scripts/ograf-cues.test.mjs); ./playoutLink.ts asks the server.

import type { PlayoutItem } from '../model/shows';
import type { PlayoutRenderer } from './playoutProtocol';
import { completePlace, isOgrafItem, ografPlaceOf, type OgrafPlace } from '../model/ografItem.ts';
import { describeOgraf, type TypedNode } from '../model/ografTyped.ts';
import { typedLabel } from './ografForm.ts';
import { slotAddress } from './playoutSlots.ts';

/** The address as typed, read as a URL: `192.168.1.20:8080` is `http://192.168.1.20:8080`. Null when it
 *  is not one. */
export function ografAddress(typed: string): string | null {
  const text = typed.trim();
  if (!text) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash) return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

/** The addresses Connect asks, in turn: the one typed and, where SuperFly.tv's server keeps its API, the
 *  same with `/api`. */
export function ografAddresses(address: string): string[] {
  return /\/(api|ograf\/v1)$/.test(address) ? [address] : [address, `${address}/api`];
}

/** The renderer new cues play on: the one chosen before on this same server even when it is not listed
 *  now, else the only one there is. */
export function ografRendererFor(chosen: string | undefined, sameServer: boolean, renderers: readonly PlayoutRenderer[] | undefined): string | undefined {
  if (chosen && (sameServer || renderers?.some((r) => r.id === chosen))) return chosen;
  return renderers?.length === 1 ? renderers[0].id : undefined;
}

type RenderTarget = OgrafPlace['renderTarget'];
type Offered = NonNullable<PlayoutRenderer['targets']>[number];

/** How a renderer's places are chosen: from a list, or by filling in the few values its schema asks
 *  for. Null when it says neither. A server reports only the places in use now, so under a schema that
 *  is not one list, or cannot be read, they are never offered as the ones to choose from. */
export type OgrafTargets = { kind: 'list'; targets: readonly Offered[]; label: string } | { kind: 'form'; node: TypedNode } | null;

const described = new WeakMap<object, OgrafTargets>();

export function ografTargets(renderer: PlayoutRenderer | undefined): OgrafTargets {
  if (!renderer) return null;
  let read = described.get(renderer);
  if (read === undefined) described.set(renderer, (read = readTargets(renderer)));
  return read;
}

function readTargets({ renderTargetSchema, targets }: PlayoutRenderer): OgrafTargets {
  const node = renderTargetSchema ? describeOgraf({ schema: renderTargetSchema }).fields : null;
  const properties = node?.properties ?? [];
  const [only] = properties;
  // Every value is asked for, whatever the schema requires: a clear names the place by them, and one with a
  // value left out could reach more places than this one.
  if (properties.length > 1 || (only && !only.node.enum)) return { kind: 'form', node: { ...node!, properties: properties.map((p) => ({ ...p, required: true })) } };
  if (!only || !targets?.length) return null;
  const label = typedLabel(only.node, only.key);
  return { kind: 'list', targets, label: label && label !== only.key ? label : 'Layer' };
}

/** A whole place on a renderer, with the names the rundown shows. */
export function ografPlaceOn(renderer: PlayoutRenderer, renderTarget: RenderTarget): OgrafPlace {
  const how = ografTargets(renderer);
  const named = how?.kind === 'list' ? how.targets.find((t) => sameTarget(renderer.id, t.renderTarget, renderTarget))?.name : undefined;
  return { rendererId: renderer.id, renderTarget, rendererName: renderer.name, targetName: named ?? targetWords(how, renderTarget) };
}

/** `Channel 1, Layer 2`: a place whose values were filled in. */
function targetWords(how: OgrafTargets, renderTarget: RenderTarget): string {
  const properties = how?.kind === 'form' ? how.node.properties ?? [] : [];
  return Object.entries(renderTarget).map(([key, value]) => {
    const node = properties.find((p) => p.key === key)?.node;
    const at = node?.enum ? node.enum.findIndex((v) => v === value) : -1;
    return node?.labels?.[at] ?? `${node ? typedLabel(node, key) : key} ${String(value)}`;
  }).join(', ');
}

const sameTarget = (rendererId: string, a: RenderTarget, b: RenderTarget) =>
  slotAddress({ adapter: 'ograf', rendererId, renderTarget: a }) === slotAddress({ adapter: 'ograf', rendererId, renderTarget: b });

/** Where a graphic new on this renderer plays: the first of its places that no other OGraf graphic of
 *  the production has, or the last one when every place has one. Null when it lists none. `self` is the
 *  item being moved, whose own place counts as free. */
export function firstFreeOgrafPlace(renderer: PlayoutRenderer | undefined, items: readonly PlayoutItem[], self?: string): OgrafPlace | null {
  const how = ografTargets(renderer);
  if (!renderer || how?.kind !== 'list') return null;
  const used = items.flatMap((item) => {
    const place = isOgrafItem(item) && item.id !== self ? ografPlaceOf(item) : null;
    return place?.rendererId === renderer.id ? [place.renderTarget] : [];
  });
  const offered = how.targets.filter((t) => completePlace({ rendererId: renderer.id, renderTarget: t.renderTarget }));
  const free = offered.find((t) => !used.some((u) => sameTarget(renderer.id, u, t.renderTarget))) ?? offered[offered.length - 1];
  return free ? ografPlaceOn(renderer, free.renderTarget) : null;
}
