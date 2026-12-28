// A LOCAL FILE READ BY NOACG BRIDGE (docs/work-specs/file-and-excel-sources D6 to D8): the same
// handle the file reader takes from Chrome, over the Bridge's data-file routes. The Bridge keeps the
// path and hands over bytes; this page never learns the folder. The settle rule, the limits and the
// parsing stay the reader's (./fileSource.ts).

import { FILE_GONE, FILE_NOT_HERE, FILE_TOO_LARGE, FileRefusal, GONE_FIX, TIMED_OUT, type FileHandleLike, type FileLike } from './fileSource';
import type { DataFileAnswer } from './playoutLink';

/** Which choice of the Bridge's a source reads. A copied production keeps its source ids. */
export interface BridgeFileRef {
  production: string;
  source: string;
}

export interface BridgeFileHandle extends FileHandleLike {
  bridge: BridgeFileRef;
}

type AskBridge = (route: 'read', ref: BridgeFileRef, extra: Record<string, unknown>) => Promise<DataFileAnswer>;

export function bridgeFileHandle(ref: BridgeFileRef, name: string, ask: AskBridge): BridgeFileHandle {
  /** The file as last sent, so an unchanged one sends no bytes again. */
  let held: FileLike | null = null;
  return {
    name,
    bridge: ref,
    async getFile() {
      const answer = await ask('read', ref, held ? { size: held.size, modified: held.lastModified } : {});
      if ('refused' in answer) throw new FileRefusal(answer.refused);
      const { problem, file, bytes } = answer.body;
      // What comes back may be another file, whatever its size and time say. A slow look says nothing of the file.
      if (problem && problem.code !== 'slow') held = null;
      switch (problem?.code) {
        case undefined:
          break;
        case 'not-chosen':
          throw new FileRefusal({ error: FILE_NOT_HERE, fix: 'Choose the file on this computer to keep reading it.' });
        case 'missing':
          throw new FileRefusal({ error: FILE_GONE, fix: GONE_FIX });
        case 'too-large':
          throw new FileRefusal(FILE_TOO_LARGE);
        case 'slow':
          throw new FileRefusal(TIMED_OUT);
        default:
          // Held by another program, or being written: the next read finds it again.
          throw new Error(problem!.detail);
      }
      if (!file) throw new Error('no file');
      if (bytes === undefined) {
        // "Unchanged" can only mean what this handle already has.
        if (!held || held.size !== file.size || held.lastModified !== file.modified) throw new Error('no bytes');
        return held;
      }
      const content = Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0));
      held = { name: file.name, size: file.size, lastModified: file.modified, arrayBuffer: async () => content.slice().buffer as ArrayBuffer };
      return held;
    },
  };
}
