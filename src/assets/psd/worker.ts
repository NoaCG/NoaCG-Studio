// Reads one Photoshop file beside the page, so that a heavy one does not stop it (index.ts ends it).

import { PsdRefusal } from './limits';
import { openStructure, readLayers } from './read';

const scope = self as unknown as { onmessage: ((e: MessageEvent<{ file: File; artboard?: string; list?: boolean }>) => void) | null; postMessage(value: unknown): void };
scope.onmessage = async ({ data: { file, artboard, list } }) => {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    scope.postMessage({ ok: list ? openStructure(bytes).structure : await readLayers(bytes, artboard) });
  } catch (e) {
    scope.postMessage({ refused: e instanceof PsdRefusal ? e.message : 'This Photoshop file could not be read. Open it in Photoshop, save it again and retry.', cause: String(e) });
  }
};
