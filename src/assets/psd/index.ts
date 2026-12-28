// A Photoshop file as a layered SVG (docs/AGENT_CLI.md, `noacg psd`). The page holds the file and the
// result; a worker reads the file, so that one that never ends can be ended.

import { comparePsd, type PsdComparison, type Shot } from './compare';
import { psdToSvg, type PsdTypeface } from './toSvg';
import type { PsdLayerReport, PsdRead, PsdStructure } from './types';

export interface PsdConverted extends Omit<PsdStructure, 'layers'> {
  artboard?: string;
  svg: string;
  layers: PsdLayerReport[];
  typefaces: PsdTypeface[];
  /** The size of the finished picture inside the file, as PNG; 0 without one. */
  pictureBytes: number;
  /** That picture is see-through nowhere. */
  pictureOpaque?: boolean;
}

let input: HTMLInputElement | null = null;
let last: { read: PsdRead; standIns: Set<string> } | null = null;

/** The place to put the file, by its path: `#noacg-psd`. */
export function openInput(): void {
  input?.remove();
  last = null;
  input = Object.assign(document.createElement('input'), { type: 'file', id: 'noacg-psd', hidden: true });
  document.body.append(input);
}

function ask<T>(message: { artboard?: string; list?: boolean }, timeoutMs: number): Promise<T> {
  const file = input?.files?.[0];
  if (!file) throw new Error('No Photoshop file was given.');
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  let timer = 0;
  return new Promise<T>((resolve, reject) => {
    timer = window.setTimeout(() => reject(new Error('This Photoshop file takes too long to read. Merge layers or make it smaller in Photoshop.')), timeoutMs);
    worker.onmessage = ({ data }: MessageEvent<{ ok: T } | { refused: string }>) => ('ok' in data ? resolve(data.ok) : reject(new Error(data.refused)));
    worker.onerror = () => reject(new Error('This Photoshop file could not be read.'));
    worker.postMessage({ file, ...message });
  }).finally(() => {
    clearTimeout(timer);
    worker.terminate();
  });
}

export const structure = (timeoutMs: number): Promise<PsdStructure> => ask({ list: true }, timeoutMs);

export async function convert(artboard: string | undefined, timeoutMs: number): Promise<PsdConverted> {
  const read = await ask<PsdRead>({ artboard }, timeoutMs);
  const { svg, typefaces } = await psdToSvg(read);
  last = { read, standIns: new Set(typefaces.filter((t) => !t.carried).map((t) => t.name)) };
  const { width, height, mode, bits, artboards } = read;
  return { width, height, mode, bits, artboards, ...(read.artboard ? { artboard: read.artboard } : {}), svg, layers: read.report, typefaces, pictureBytes: read.stored?.size ?? 0, ...(read.storedOpaque === undefined ? {} : { pictureOpaque: read.storedOpaque }) };
}

const base64 = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

/** A part of the finished picture, because a page answers with text and a large answer breaks. */
export const picturePart = (from: number, to: number): Promise<string> => (last?.read.stored ? base64(last.read.stored.slice(from, to)) : Promise.resolve(''));

const shotOf = ({ png, box }: { png: string; box: Shot['box'] }): Shot => ({ png: new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], { type: 'image/png' }), box });

export async function compare(shots: Record<'black' | 'white', { png: string; box: Shot['box'] }>): Promise<PsdComparison> {
  if (!last) throw new Error('Nothing was converted.');
  return comparePsd(last.read, last.standIns, { black: shotOf(shots.black), white: shotOf(shots.white) });
}
