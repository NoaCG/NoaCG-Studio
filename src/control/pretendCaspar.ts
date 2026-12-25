// A PRETEND CASPARCG (docs/work-specs/practice-run/spec.md Q13, Q14): it takes the AMCP lines the Bridge's own
// adapter writes and answers as the server would, over layers and clip lengths kept in memory. The Bridge's
// code above it (cli/src/playout, "The files a practice page runs" in docs/BRIDGE.md) is the real one, so what a
// press sends, what is refused and how a sequence follows on come from there and not from here.
//
// What the server does with a line is measured and written at the head of cli/test/_fakeCasparServer.mjs, which
// models it for the Bridge's tests. scripts/pretend-studio.test.mjs runs one table of requests on both.
//
// A fade is not drawn as one: the layer reads as the incoming clip from its first frame.

import type { AmcpSend } from '../../cli/src/playout/amcpText.ts';

/** A media file the show names. `seconds` is absent when the show does not know the length. */
export interface PretendFile {
  name: string;
  kind: 'movie' | 'still' | 'audio';
  seconds?: number;
}

/** How long a file of unknown length plays (Q14). */
export const UNKNOWN_LENGTH_S = 10;

export interface PretendServer {
  /** The media the show names now. A name it does not list plays all the same: practice cannot know. */
  files: () => readonly PretendFile[];
  templates: () => readonly string[];
  /** Milliseconds. */
  now: () => number;
  /** Told each line as it arrives. */
  heard?: (line: string) => void;
}

/** Every channel is 1080p50. */
const RATE = 50;
/** The rate the media list states for a file. */
const FILE_RATE = 25;
/** A clip played from part way in reads as starting, and a file queued behind it goes at once. */
const STARTING_MS = 80;

interface Clip {
  kind: 'movie' | 'audio' | 'still' | 'colour' | 'page';
  name: string;
  /** The part that plays, and the whole file, in seconds. A still, a colour and a page never end. */
  start: number;
  length: number;
  whole: number;
  loop: boolean;
  /** Frames of the mix it comes in with. */
  mix?: number;
}
interface Playing extends Clip {
  since: number;
  pausedAt?: number;
  /** Until then it has not reached the part that plays. */
  startingUntil?: number;
}
interface Queued extends Clip {
  at: number;
  auto: boolean;
}
interface Layer {
  on?: Playing;
  next?: Queued;
}

/** One word of a line. Quotes keep spaces; `\\`, `\"` and `\n` are the escapes. */
function words(line: string): { text: string; quoted: boolean }[] {
  return [...line.matchAll(/"((?:[^"\\]|\\.)*)"|(\S+)/g)].map((m) =>
    m[2] === undefined ? { text: m[1].replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c)), quoted: true } : { text: m[2], quoted: false });
}

const escaped = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const tag = (name: string, value: string | number | boolean): string => `<${name}>${typeof value === 'string' ? escaped(value) : value}</${name}>`;

export function pretendCaspar({ files, templates, now, heard }: PretendServer): AmcpSend {
  const layers = new Map<string, Layer>();
  const same = (a: string, b: string) => a.toUpperCase() === b.toUpperCase();
  const fileOf = (name: string): PretendFile => files().find((f) => same(f.name, name)) ?? { name, kind: 'movie' };

  /** How far into its part a clip is, in seconds. */
  const into = (p: Playing, at: number): number => {
    const ran = Math.max(0, ((p.pausedAt ?? at) - p.since) / 1000);
    return p.loop ? ran % p.length : Math.min(ran, p.length);
  };

  /** When what waits behind the clip takes over by itself, or null. */
  const goesAt = ({ on, next }: Layer): number | null => {
    if (!next?.auto) return null;
    if (!on || (on.startingUntil !== undefined && next.at < on.startingUntil)) return next.at;
    if (on.loop || !Number.isFinite(on.length)) return null;
    const lead = next.mix === undefined ? 0 : Math.max(1, next.mix) / RATE;
    // Paused inside its last frames it still gives way, and paused before them it does not.
    if (on.pausedAt !== undefined) return into(on, on.pausedAt) >= on.length - lead ? Math.max(next.at, on.pausedAt) : null;
    return Math.max(next.at, on.since + (on.length - lead) * 1000);
  };

  const start = ({ at: _at, auto: _auto, ...clip }: Queued, since: number): Playing => ({ ...clip, since });

  /** Bring every layer to the present: a switch counts from when it was due. */
  const settle = () => {
    for (const layer of layers.values()) {
      const at = goesAt(layer);
      if (at === null || at > now()) continue;
      layer.on = start(layer.next!, at);
      layer.next = undefined;
    }
  };

  /** What `PLAY` or `LOADBG` names, from its words. */
  const clipOf = (args: ReturnType<typeof words>): Clip => {
    const [first, ...rest] = args;
    const flags = rest.map((w) => (w.quoted ? '' : w.text.toUpperCase()));
    const count = (word: string) => (flags.includes(word) ? Number(rest[flags.indexOf(word) + 1]?.text) : undefined);
    const mix = count('MIX');
    const endless = { start: 0, length: Infinity, whole: Infinity, loop: false, ...(mix === undefined ? {} : { mix }) };
    if (!first.quoted && first.text === 'EMPTY') return { kind: 'colour', name: 'EMPTY', ...endless };
    if (!first.quoted && first.text === '[HTML]') return { kind: 'page', name: rest[0]?.text ?? '', ...endless };
    // The address of a picture that was loaded to be fitted.
    if (/^file:/i.test(first.text)) return { kind: 'still', name: first.text, ...endless };
    const file = fileOf(first.text);
    if (file.kind === 'still') return { kind: 'still', name: `media\\${file.name}.png`, ...endless };
    const whole = file.seconds ?? UNKNOWN_LENGTH_S;
    // Counted in the channel's frames, whatever the file's own rate.
    const from = Math.min((count('IN') ?? 0) / RATE, whole);
    const to = Math.min((count('OUT') ?? Infinity) / RATE, whole);
    return { ...endless, kind: file.kind, name: file.name, start: from, length: Math.max(0, to - from), whole, loop: flags.includes('LOOP') };
  };

  const onXml = ({ on, next }: Layer): string => {
    if (!on) return tag('producer', 'empty');
    const paused = tag('paused', on.pausedAt !== undefined);
    if (on.kind === 'colour') return tag('color', on.name) + paused + tag('producer', 'color');
    if (on.kind === 'page' || on.kind === 'still') return `<file>${tag('path', on.name)}</file>${paused}${tag('producer', on.kind === 'page' ? 'html' : 'image')}`;
    const at = now();
    const time = on.startingUntil !== undefined && at < on.startingUntil ? 0 : on.start + into(on, at);
    return (
      `<file>${tag('clip', on.start)}${tag('clip', on.length)}${tag('name', on.name)}${tag('time', time)}${tag('time', on.whole)}</file>` +
      (next?.auto ? tag('frames_left', Math.max(0, Math.round((on.length - into(on, at)) * RATE))) : '') +
      tag('loop', on.loop) + paused + tag('producer', 'ffmpeg')
    );
  };
  const nextXml = ({ next }: Layer): string => {
    if (!next) return tag('producer', 'empty');
    const plays = next.kind === 'movie' || next.kind === 'audio';
    const producer = { movie: 'ffmpeg', audio: 'ffmpeg', still: 'image', colour: 'color', page: 'html' }[next.kind];
    return (
      `<file>${plays ? tag('clip', next.start) + tag('clip', 0) + tag('name', next.name) : tag('path', next.name)}</file>${tag('loop', next.loop)}${tag('producer', 'transition')}` +
      `<transition><frame>0</frame>${tag('frame', next.mix ?? 0)}${tag('producer', producer)}${tag('type', next.mix === undefined ? 'cut' : 'mix')}</transition>`
    );
  };

  const channelXml = (channel: string): string => {
    const held = [...layers].filter(([key]) => key.startsWith(`${channel}-`)).map(([key, layer]) => ({ number: Number(key.slice(channel.length + 1)), layer }));
    const rows = held.sort((a, b) => a.number - b.number)
      .map(({ number, layer }) => `<layer_${number}><background>${nextXml(layer)}</background><foreground>${onXml(layer)}</foreground></layer_${number}>`);
    return `<channel><format>1080p5000</format><framerate>${RATE}</framerate><framerate>1</framerate><stage><layer>${rows.join('')}</layer></stage></channel>`;
  };

  const reply = (code: number, status: string, lines: string[] = []) => ({ code, status: `${code} ${status}`, lines });

  function run(line: string): ReturnType<typeof reply> {
    const [verb, target, ...args] = words(line);
    const cmd = verb?.text ?? '';
    const ok = () => reply(202, `${cmd} OK`);
    if (cmd === 'VERSION') return reply(201, 'VERSION OK', ['2.5.0 practice']);
    if (cmd === 'TLS') return reply(200, 'TLS OK', templates().map((name) => JSON.stringify(name)));
    if (cmd === 'CLS') {
      return reply(200, 'CLS OK', files().map(({ name, kind, seconds }) =>
        `${JSON.stringify(name)}  ${kind.toUpperCase()}  0 20260101000000 ${kind === 'still' ? '0 0/1' : `${Math.round((seconds ?? UNKNOWN_LENGTH_S) * FILE_RATE)} 1/${FILE_RATE}`}`));
    }
    if (cmd === 'INFO' && target.text === 'PATHS') return reply(201, 'INFO PATHS OK', ['<paths><initial-path>/practice</initial-path></paths>']);
    if (cmd === 'INFO') return reply(201, 'INFO OK', [channelXml(target.text)]);
    const key = target?.text ?? '';
    // Practice keeps no pictures of the show's files.
    if (!/^\d+-\d+$/.test(key)) return cmd === 'THUMBNAIL' ? reply(404, 'THUMBNAIL FAILED') : reply(400, 'ERROR', [line]);
    let layer = layers.get(key);
    if (!layer) layers.set(key, (layer = {}));
    const { on } = layer;
    switch (cmd) {
      case 'PLAY': {
        const clip = clipOf(args);
        layer.on = { ...clip, since: now(), ...(clip.start > 0 ? { startingUntil: now() + STARTING_MS } : {}) };
        layer.next = undefined;
        return ok();
      }
      case 'LOADBG':
        layer.next = { ...clipOf(args), at: now(), auto: args.some((w) => !w.quoted && w.text === 'AUTO') };
        return ok();
      case 'STOP':
        // What waits behind it stays loaded, and no longer goes by itself.
        layer.on = undefined;
        if (layer.next) layer.next.auto = false;
        return ok();
      case 'CLEAR':
        layers.delete(key);
        return ok();
      case 'PAUSE':
        if (on) on.pausedAt ??= now();
        return ok();
      case 'RESUME':
        if (on?.pausedAt !== undefined) {
          on.since += now() - on.pausedAt;
          on.pausedAt = undefined;
        }
        return ok();
      case 'CALL': {
        if (args[0]?.text !== 'LOOP') break;
        if (on?.kind !== 'movie' && on?.kind !== 'audio') return reply(404, 'CALL FAILED');
        // It goes on from where it is, and ends with the pass it is in.
        on.since = (on.pausedAt ?? now()) - into(on, now()) * 1000;
        on.loop = args[1]?.text === '1';
        return reply(201, 'CALL OK', [args[1]?.text ?? '']);
      }
      case 'CG':
        if (args[0]?.text === 'ADD') layer.on = { kind: 'page', name: args[2]?.text ?? '', start: 0, length: Infinity, whole: Infinity, loop: false, since: now() };
        return ok();
    }
    return reply(400, 'ERROR', [line]);
  }

  return async (_target, line) => {
    heard?.(line);
    settle();
    const answer = run(line);
    // AUTO behind an empty layer, or behind a clip already past its end, goes at once.
    settle();
    return answer;
  };
}
