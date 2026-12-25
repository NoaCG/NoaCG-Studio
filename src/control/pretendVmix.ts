// A PRETEND VMIX (docs/work-specs/practice-run/spec.md Q13, Q14): it takes the function lines the Bridge's own vMix
// adapter sends and shows their effect in its state, over the two clip players in memory. The adapter above it
// (cli/src/playout, "The files a practice page runs" in docs/BRIDGE.md) is the real one, so what a press sends, what is
// refused, and every out point, fade and Play next come from there and not from here.
//
// How vMix treats each function is written at the head of cli/test/_fakeVmix.mjs, which models it for the
// Bridge's tests, with what is only assumed. cli/test/practice.test.mjs runs one table of requests on both.

import { vmixMediaKind, type ListItem } from '../../cli/src/playout/protocol.ts';
import { addingMarked, levelKept, playerKept, vmixMediaName, VmixMediaError, type VmixPortSetup } from '../../cli/src/playout/vmixMediaRules.ts';
import type { VmixLine, VmixOutputParts, VmixXml } from '../../cli/src/playout/vmixState.ts';
import type { VmixParts } from '../../cli/src/playout/adapters/vmixLogic.ts';

/** A file the show names in the media folder. */
export interface PretendVmixFile {
  name: string;
  /** Milliseconds; a still has none. */
  lengthMs: number;
  /** The show knows that length. */
  known: boolean;
  frames?: number;
  fps?: number;
}

/** One Video List. */
interface List {
  key: string;
  title: string;
  items: string[];
  selected: number;
  state: 'Completed' | 'Paused' | 'Running';
  positionMs: number;
  durationMs: number;
  loop: boolean;
  muted: boolean;
  /** When its position was last brought up to the present. */
  at: number;
}

const ROOT = 'C:\\Practice\\';
const pathOf = (name: string) => ROOT + name.replace(/\//g, '\\');
const nameOf = (path: string) => (path.startsWith(ROOT) ? path.slice(ROOT.length).replace(/\\/g, '/') : undefined);

/** `heard` is told each function line as it arrives. */
export function pretendVmix({ files, now, heard }: { files: () => readonly PretendVmixFile[]; now: () => number; heard?: (line: string) => void }): Pick<VmixParts, 'line' | 'readXml' | 'media' | 'clipLength' | 'output'> {
  const lists: List[] = [];
  const fileAt = (path: string) => files().find((f) => f.name === nameOf(path));

  /** Bring a list to the present: a running file ends on its last frame, or goes round with Loop. */
  const settle = (list: List) => {
    const since = now() - list.at;
    list.at = now();
    if (list.state !== 'Running' || !list.durationMs) return;
    const to = list.positionMs + since;
    if (to < list.durationMs) list.positionMs = to;
    else if (list.loop) list.positionMs = to % list.durationMs;
    else Object.assign(list, { positionMs: list.durationMs, state: 'Completed' });
  };
  const select = (list: List, index: number) => {
    const path = list.items[index - 1];
    Object.assign(list, { selected: index, positionMs: 0, durationMs: path ? fileAt(path)?.lengthMs ?? 0 : 0 });
  };

  /** One function. Answers why vMix refuses it, and nothing for one it takes. */
  function apply(name: string, input: string | undefined, value: string): string | undefined {
    if (name === 'AddInput') {
      lists.push({ key: crypto.randomUUID(), title: 'List', items: [], selected: 1, state: 'Completed', positionMs: 0, durationMs: 0, loop: false, muted: true, at: now() });
      return;
    }
    const list = lists.find((l) => l.key === input);
    if (!list) return;
    settle(list);
    switch (name) {
      case 'SetInputName': list.title = value; break;
      case 'AudioOn': list.muted = false; break;
      case 'ListAdd':
        if (!fileAt(value)) return `File Not Found: ${value}`;
        list.items.push(value);
        if (list.items.length === 1) {
          select(list, 1);
          list.state = 'Paused';
        }
        break;
      case 'SelectIndex': select(list, Number(value)); break;
      case 'ListRemove':
        list.items.splice(Number(value) - 1, 1);
        if (Number(value) < list.selected) list.selected -= 1;
        break;
      case 'ListRemoveAll': Object.assign(list, { items: [], selected: 0, state: 'Completed', positionMs: 0, durationMs: 0 }); break;
      case 'Play': list.state = 'Running'; break;
      case 'Pause': list.state = 'Paused'; break;
      // vMix takes Loop on an empty list without changing it.
      case 'LoopOn': case 'LoopOff': if (list.items.length) list.loop = name === 'LoopOn'; break;
      case 'SetPosition':
        list.positionMs = Math.min(Number(value), list.durationMs);
        if (list.state === 'Completed' && list.positionMs < list.durationMs) list.state = 'Paused';
        break;
      // Levels, fades and the automatic settings show in no reading.
    }
  }

  const state = (): VmixXml => ({
    version: '29.0.0.49', edition: 'Practice', blanks: new Set(), overlays: new Map(),
    reportedOverlays: new Set(Array.from({ length: 16 }, (_, i) => i + 1)),
    inputs: lists.map((l, i) => {
      const file = l.items[l.selected - 1];
      return { key: l.key, number: i + 1, type: 'VideoList', title: file ? `${l.title} - ${file.slice(file.lastIndexOf('\\') + 1)}` : l.title };
    }),
    shortTitles: new Map(lists.map((l) => [l.key, l.title])),
    lists: new Map(lists.map((l) => [l.key, {
      items: [...l.items], selected: l.selected, state: l.state, positionMs: Math.round(l.positionMs), durationMs: l.durationMs, loop: l.loop, muted: l.muted,
    }])),
  });

  const line: VmixLine = {
    open: async () => ({ ok: true }),
    command: async (text) => {
      if (text === 'XML') {
        lists.forEach(settle);
        return { ok: true, status: 'OK', line: 'XML', body: '' };
      }
      heard?.(text);
      const [, name = '', query = ''] = /^FUNCTION (\S+)(?: (.*))?$/.exec(text) ?? [];
      const params = Object.fromEntries(query.split('&').map((pair) => pair.split(/=(.*)/s)).map(([key, value = '']) => [key, decodeURIComponent(value)]));
      const problem = apply(name, params.Input, params.Value ?? '');
      return problem ? { ok: true, status: 'ER', line: `FUNCTION ER ${problem}` } : { ok: true, status: 'OK', line: 'FUNCTION OK Completed' };
    },
    close: () => {},
  };

  let setup: VmixPortSetup = { players: {}, adding: {} };
  const change = async (to: (was: VmixPortSetup) => VmixPortSetup) => void (setup = to(setup));
  const media: VmixParts['media'] = {
    samePath: (a, b) => a === b,
    setup: async () => setup,
    folder: async () => ROOT,
    playerSetups: async () => [setup],
    close: () => {},
    markAdding: (_port, player, attempt, adding) => change(addingMarked(player, attempt, adding)),
    keepPlayer: (_port, player, key, ready) => change(playerKept(player, key, ready)),
    keepLevelTouched: (_port, player, touched) => change(levelKept(player, touched)),
    chooseFolder: async () => { throw new VmixMediaError('Practice has no media folder to choose.'); },
    file: async (_port, name) => {
      if (!vmixMediaName(name)) throw new VmixMediaError('Use a path inside the vMix media folder.');
      return pathOf(name);
    },
    relativeFile: async (_port, path) => fileAt(path)?.name,
    playerSourceFile: async (_port, name) => (fileAt(pathOf(name)) ? pathOf(name) : undefined),
    list: async (_port, folder = '') => {
      const items = new Map<string, ListItem>();
      for (const { name, frames, fps } of files()) {
        if (folder && !name.startsWith(`${folder}/`)) continue;
        const rest = folder ? name.slice(folder.length + 1) : name;
        const [label] = rest.split('/');
        const kind = label === rest ? vmixMediaKind(label) : 'folder';
        const path = folder ? `${folder}/${label}` : label;
        if (kind) items.set(path, { name: path, path, label, kind, ...(kind !== 'folder' && frames && fps ? { frames, fps } : {}) });
      }
      return [...items.values()].sort((a, b) => a.label!.localeCompare(b.label!));
    },
  };

  /** Practice puts no production output in vMix (./pretendStudio.ts refuses it). */
  const output: VmixOutputParts = {
    address: () => undefined,
    id: () => undefined,
    newBrowser: () => { throw new Error('Practice opens no vMix Browser.'); },
    redirectRequest: () => undefined,
    store: { read: async () => ({ keys: {} }), redirect: async () => undefined, save: async () => {} },
  };

  return {
    line: () => line,
    readXml: state,
    media,
    output,
    clipLength: async (path, { answered }) => {
      answered();
      const file = fileAt(path);
      return file?.known ? file.lengthMs : undefined;
    },
  };
}
