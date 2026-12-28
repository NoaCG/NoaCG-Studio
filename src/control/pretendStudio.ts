// THE PRETEND STUDIO (docs/work-specs/practice-run/spec.md Q13 to Q15): what NoaCG Bridge's routes answer in a
// practice page, over a pretend CasparCG, vMix, OBS and OGraf server (./pretendCaspar.ts and the files beside it) and
// pretend devices. Reading a request, refusing it,
// what an action does to a slot and how a sequence goes on are the Bridge's own files (docs/BRIDGE.md, "The files a
// practice page runs"), so practice refuses what the Bridge refuses. What would leave the computer is handed to `leaves`.
//
// It claims nothing about the studio it cannot see. A device named by a name counts as found, and the
// buttons of Companion are the ones the show's cues name.

import { actOn } from '../../cli/src/playout/act.ts';
import { readAction } from '../../cli/src/playout/action.ts';
import { casparcgAdapterOver, type PlayoutAdapter } from '../../cli/src/playout/adapters/casparcgLogic.ts';
import { obsAdapterOver } from '../../cli/src/playout/adapters/obsLogic.ts';
import { ografAdapterOver } from '../../cli/src/playout/adapters/ografLogic.ts';
import { vmixAdapterOver } from '../../cli/src/playout/adapters/vmixLogic.ts';
import { CompanionError, companionText, readCompanionLook, readCompanionPage, readCompanionPress, wrongButton } from '../../cli/src/playout/companionRequest.ts';
import { answerHttp, answerMidi, answerOsc } from '../../cli/src/playout/cueAnswers.ts';
import { HttpCueError, HttpCueSending } from '../../cli/src/playout/httpCueMessage.ts';
import { MidiSending } from '../../cli/src/playout/midiSending.ts';
import { ObsSceneSending } from '../../cli/src/playout/obsScene.ts';
import { isIPv4, OscSending, SendBucket, SendGate } from '../../cli/src/playout/oscMessage.ts';
import { graphicOf, listOf, readTarget, stateElsewhere, statusOf } from '../../cli/src/playout/readings.ts';
import { SequenceRunner } from '../../cli/src/playout/runner.ts';
import { SlotMemoryBank } from '../../cli/src/playout/slots.ts';
import { vmixClock, type VmixClock } from '../../cli/src/playout/vmixClipTimer.ts';
import { UsageError } from '../../cli/src/usageError.ts';
import { readControl, type CompanionControlV1 } from '../model/controlCue.ts';
import type { PlayoutItem, ShowCue } from '../model/shows.ts';
import { pretendCaspar, UNKNOWN_LENGTH_S, type PretendFile } from './pretendCaspar.ts';
import { pretendObs } from './pretendObs.ts';
import { pretendOgraf } from './pretendOgraf.ts';
import { pretendVmix } from './pretendVmix.ts';
import { PLAYOUT_V, type AgentError, type BridgeFeature, type BridgeWireReply, type CompanionPlaceWire, type CompanionPressWire, type MediaPlayback, type Target } from './playoutProtocol.ts';

/** Something that would have left this computer. */
export type Leaving =
  | { kind: 'casparcg'; to: string; line: string }
  | { kind: 'vmix'; line: string }
  | { kind: 'obs'; type: string; data: Record<string, unknown> }
  | { kind: 'ograf'; method: string; path: string; body: unknown }
  | { kind: 'osc'; to: string; packet: Uint8Array }
  | { kind: 'http'; to: string; method: string; url: string; body?: string }
  | { kind: 'midi'; to: string; bytes: number[] }
  | { kind: 'companion'; to: string; press: CompanionPressWire };

export interface PretendStudioOptions {
  /** The show as it is now: its files, templates, MIDI outputs and Companion buttons are what it names.
   *  A locked cue comes with its message in the open (./practiceCues.ts), or it names nothing. */
  show: () => { cues?: readonly Pick<ShowCue, 'control'>[]; playoutItems?: readonly PlayoutItem[] } | undefined;
  /** Milliseconds, for clips and readings. */
  now?: () => number;
  /** What a vMix clip's out point and fades wait on. */
  wait?: VmixClock['wait'];
  leaves?: (what: Leaving) => void;
}

/** What the page may ask of this Bridge. Setups, media folders, audio and data files are the real one's. */
const FEATURES: BridgeFeature[] = ['state', 'playback', 'sequence', 'sequence-loop', 'ending', 'image-fit', 'gain-20', 'osc', 'http', 'midi', 'companion', 'vmix-output-key', 'vmix-media', 'vmix-player-out-guard', 'vmix-player-transport-guard', 'vmix-player-timed', 'ograf-types', 'ograf-cues', 'obs-scenes', 'out-guard'];

/** Where the output is a page the system opens. */
const OUTPUT_ELSEWHERE = new Set<Target['adapter']>(['vmix', 'obs']);

/** A name counts as found. An address in numbers stands for itself, so the Bridge's rule for it holds. */
async function found(host: string): Promise<string> {
  if (isIPv4(host)) return host;
  if (/^[\d.]+$/.test(host)) throw new Error('not an address');
  return host.toLowerCase() === 'localhost' ? '127.0.0.1' : '10.0.0.1';
}

const place = (p: CompanionPlaceWire) => `${p.page}/${p.row}/${p.column}`;

export interface PretendStudio {
  /** One request, answered as the Bridge would: its HTTP status and its reply. */
  ask: (route: string, body: Record<string, unknown> | null) => Promise<{ status: number; reply: BridgeWireReply }>;
  /** Follows sequences on, four times a second, as the Bridge does. */
  runner: SequenceRunner;
}

export function pretendStudio({ show, now = () => performance.now(), wait = vmixClock.wait, leaves = () => {} }: PretendStudioOptions): PretendStudio {
  const itemsOf = (system: NonNullable<PlayoutItem['adapter']>) => (show()?.playoutItems ?? []).filter((i) => (i.adapter ?? 'casparcg') === system);
  const items = (kind: PlayoutItem['kind']) => itemsOf('casparcg').filter((i) => i.kind === kind);
  const files = (): PretendFile[] => items('media').map(({ name, mediaKind, frames, fps }) => ({
    name, kind: mediaKind ?? 'movie', ...(frames && fps ? { seconds: frames / fps } : {}),
  }));
  const messages = () => (show()?.cues ?? []).flatMap((c) => readControl(c.control) ?? []);
  const buttons = (address: string) => messages().filter((m): m is CompanionControlV1 => m.kind === 'companion' && m.page > 0 && m.address.trim() === address.trim());

  const caspar = pretendCaspar({ files, templates: () => items('template').map((i) => i.name), now });
  const casparcg = casparcgAdapterOver((target, line) => {
    // The Bridge's questions are no part of what a press sends.
    if (!/^(INFO|VERSION|CLS|TLS|THUMBNAIL)\b/.test(line)) leaves({ kind: 'casparcg', to: `${target.host}:${target.port}`, line });
    return caspar(target, line);
  }, now);
  /** How long a vMix file of unknown length is here, by the part last asked of it: nobody knows that the part is
   *  not in the file, so it plays, and one without an out point for the usual ten seconds. */
  const unknownMs = new Map<string, number>();
  const askedOf = (name: string, playback: MediaPlayback | undefined) => {
    const { trim } = playback ?? {};
    unknownMs.set(name, 1000 * Math.max(UNKNOWN_LENGTH_S, trim?.out ?? (trim?.in ?? 0) + UNKNOWN_LENGTH_S));
  };
  const vmix = vmixAdapterOver({
    ...pretendVmix({
      files: () => itemsOf('vmix').map(({ name, mediaKind, frames, fps }) => {
        const known = !!frames && !!fps;
        return { name, known, ...(known ? { frames, fps } : {}), lengthMs: mediaKind === 'still' ? 0 : known ? Math.round((frames / fps) * 1000) : unknownMs.get(name) ?? UNKNOWN_LENGTH_S * 1000 };
      }),
      now, heard: (line) => leaves({ kind: 'vmix', line }),
    }),
    clock: { now, wait },
  });
  const obsParts = pretendObs({
    sources: () => itemsOf('obs').flatMap(({ name, obs }) => (obs ? [{ ...obs, graphic: name }] : [])),
    changes: () => messages().flatMap((m) => (m.kind === 'obs-scene' ? [m] : [])),
    heard: (type, data) => leaves({ kind: 'obs', type, data }),
  });
  const obs = obsAdapterOver({ line: () => obsParts.line, readPage: obsParts.readPage, now });
  const ograf = ografAdapterOver(pretendOgraf({ items: () => itemsOf('ograf'), heard: (method, path, body) => leaves({ kind: 'ograf', method, path, body }) }));
  const adapters: PlayoutAdapter[] = [casparcg, vmix, obs, ograf];
  const memory = new SlotMemoryBank(undefined, now);
  const runner = new SequenceRunner({ memory, adapters: [casparcg] });

  // One flood limit for every kind of cue, as in the Bridge.
  const bucket = new SendBucket(Date.now);
  const osc = new OscSending(false, {
    now: Date.now, resolve: found,
    send: async (packet, ip, port) => leaves({ kind: 'osc', to: `${ip}:${port}`, packet }),
  }, bucket);
  const http = new HttpCueSending(false, {
    now: Date.now, resolve: found,
    send: async ({ method, url, body }) => {
      leaves({ kind: 'http', to: new URL(url).host, method, url, ...(body === undefined ? {} : { body }) });
      return { status: 200, statusText: 'OK' };
    },
  }, bucket);
  const obsScene = new ObsSceneSending(obs, bucket);
  const midiPorts = async () => [...new Set(messages().flatMap((m) => (m.kind === 'midi' && m.port.trim() ? [m.port] : [])))];
  const midi = new MidiSending({
    ports: midiPorts,
    send: async (port, bytes) => {
      leaves({ kind: 'midi', to: port, bytes });
      return { sent: true };
    },
    close: () => {},
  }, bucket);

  /** What Companion has at a place, and what its page is called, as the show's cues say. */
  const seen = (address: string, at: CompanionPlaceWire) => {
    const named = buttons(address);
    const button = named.find((b) => place(b) === place(at));
    const page = named.find((b) => b.page === at.page);
    // A page may have no name, which is not the same as no page.
    return { button: button ? { text: companionText(button.name) } : null, page: page ? companionText(page.pageName) : null };
  };
  type Pressed = { ok: true; value: { to: string } } | { ok: false; error: CompanionError };
  const presses = new SendGate<Pressed>(Date.now, bucket);
  async function press(request: CompanionPressWire): Promise<Pressed> {
    try {
      // The Bridge's rule for where a cue may go, by the same code.
      await http.address(new URL(`http://${request.address.trim()}`).hostname);
    } catch (e) {
      return { ok: false, error: e instanceof HttpCueError ? new CompanionError(e.message, e.code) : new CompanionError(String(e), 'uncertain') };
    }
    const { button, page } = seen(request.address, request);
    const wrong = wrongButton(request, button, page);
    if (wrong) return { ok: false, error: wrong };
    const to = request.address.trim();
    leaves({ kind: 'companion', to, press: request });
    return { ok: true, value: { to } };
  }

  const good = (rest: Omit<Extract<BridgeWireReply, { ok: true }>, 'ok' | 'v'> | object): BridgeWireReply => ({ ok: true, v: PLAYOUT_V, ...rest }) as BridgeWireReply;
  const bad = (hop: AgentError['hop'], code: AgentError['code'], detail: string, repeat?: true): BridgeWireReply =>
    ({ ok: false, v: PLAYOUT_V, error: { hop, code, detail }, ...(repeat ? { repeat } : {}) }) as BridgeWireReply;
  const quiet = () => {};

  async function companion(route: string, body: Record<string, unknown>): Promise<BridgeWireReply> {
    try {
      if (route === '/companion/look') {
        const { address, places } = readCompanionLook(body);
        const pages = [...new Set(places.map((p) => p.page))];
        return good({ look: {
          buttons: places.flatMap((p) => { const { button } = seen(address, p); return button ? [{ ...p, ...button }] : []; }),
          pages: pages.flatMap((page) => { const { page: name } = seen(address, { page, row: 0, column: 0 }); return name === null ? [] : [{ page, name }]; }),
        } });
      }
      if (route === '/companion/page') {
        const { address, page } = readCompanionPage(body);
        const here = buttons(address).filter((b) => b.page === page);
        if (!here.length) return bad('target', 'refused', `Practice cannot see Companion. It knows only the buttons this show uses, and none of them is on page ${page}.`);
        const at = new Map(here.map(({ row, column, name }) => [`${row}/${column}`, { page, row, column, text: companionText(name) }]));
        return good({ companionPage: {
          page, name: companionText(here[0].pageName), last: !buttons(address).some((b) => b.page > page),
          rows: Math.max(4, ...here.map((b) => b.row + 1)), columns: Math.max(8, ...here.map((b) => b.column + 1)),
          buttons: [...at.values()], pictures: 'none',
        } });
      }
      const request = readCompanionPress(body);
      const r = await presses.send(request.sendId, () => press(request), () => ({ ok: false, error: new CompanionError('Too many sends at once. Nothing was pressed.', 'refused') }));
      if (r.ok) return good({ sent: r.value, ...(r.repeat ? { repeat: true } : {}) });
      return bad(r.error.code === 'unreachable' ? 'target' : 'agent', r.error.code, r.error.message, r.repeat);
    } catch (e) {
      if (e instanceof CompanionError && e.code === 'usage') throw new UsageError(e.message);
      throw e;
    }
  }

  async function answer(route: string, body: Record<string, unknown>): Promise<BridgeWireReply> {
    if (route === '/osc') return answerOsc(body, osc, quiet);
    if (route === '/http') return answerHttp(body, http, quiet);
    if (route === '/midi') return answerMidi(body, midi, quiet);
    if (route === '/midi/ports') return good({ ports: await midi.ports() });
    if (route.startsWith('/companion/')) return companion(route, body);
    if (route.startsWith('/data-file/')) return bad('target', 'unsupported', 'Practice does not read files on this computer. The last values stay.');

    const target = readTarget(body, adapters);
    const on = { memory, target, adapter: adapters.find((a) => a.id === target.adapter)!, at: '', log: quiet };
    const failed = (error: AgentError): BridgeWireReply => ({ ok: false, v: PLAYOUT_V, error }) as BridgeWireReply;
    if ((route === '/obs/scenes' || route === '/obs/scene') && target.adapter === 'obs') {
      return route === '/obs/scenes' ? obsScene.scenes(target) : obsScene.change(target, body, quiet);
    }
    switch (route) {
      case '/status':
        return statusOf(on, false);
      case '/connect': {
        if (target.adapter === 'ograf') throw new UsageError('An OGraf server is not connected to: name it in each request.');
        const reply = await statusOf(on, true);
        return reply.ok ? { ...reply, servers: [] } : reply;
      }
      case '/studio':
        if (target.adapter === 'vmix') return good({ mediaFolder: await vmix.mediaFolder(target) });
        break;
      case '/list':
        return listOf(on, body);
      case '/graphic':
        return graphicOf(on, body);
      case '/thumbnail': {
        const r = await on.adapter.thumbnail(target, typeof body.name === 'string' ? body.name : '');
        return r.ok ? good({ png: r.value.png }) : failed(r.error);
      }
      case '/state': {
        const elsewhere = await stateElsewhere(on, body);
        // Which scene is on program is not practice's to know, so a cue in any of them counts as seen.
        if (elsewhere) return 'onProgram' in elsewhere ? { ...elsewhere, onProgram: true } : elsewhere;
        const { channel } = body;
        if (typeof channel !== 'number' || !Number.isInteger(channel) || channel < 1) throw new UsageError('A state reading names a whole channel from 1.');
        const r = await on.adapter.state!(target, channel);
        // Its one connection to the pretend server never drops, so every reading carries the same link.
        return r.ok ? good({ channel, session: memory.session, link: 'practice', observedAt: Math.round(now()), slots: memory.annotate(target, channel, r.value) }) : failed(r.error);
      }
      case '/act': {
        const action = readAction(body);
        // The production's own output is a page of the site: in practice it plays in the page alone.
        if (OUTPUT_ELSEWHERE.has(target.adapter) && 'item' in action && action.item?.kind === 'url') return bad('target', 'unsupported', `Practice does not put the output in ${target.adapter === 'vmix' ? 'vMix' : 'OBS'}, so nothing was tried.`);
        if (target.adapter === 'vmix') {
          if (action.verb === 'take') askedOf(action.item.name, action.playback);
          if (action.verb === 'sequence' || action.verb === 'ending') for (const e of (action.verb === 'sequence' ? action.entries : action.then) ?? []) askedOf(e.item.name, e.playback);
        }
        return actOn(on, action);
      }
    }
    return bad('target', 'unsupported', 'Practice does not do this.');
  }

  return {
    runner,
    ask: async (route, body) => {
      if (route === '/health') {
        return { status: 200, reply: { ok: true, agent: 'noacg-bridge', v: PLAYOUT_V, version: 'practice', adapters: adapters.map((a) => a.id), features: FEATURES } as BridgeWireReply };
      }
      try {
        return { status: 200, reply: await answer(route, body ?? {}) };
      } catch (e) {
        const usage = e instanceof UsageError;
        return { status: usage ? 400 : 502, reply: bad(usage ? 'agent' : 'target', usage ? 'usage' : 'unreachable', e instanceof Error ? e.message : String(e)) };
      }
    },
  };
}
