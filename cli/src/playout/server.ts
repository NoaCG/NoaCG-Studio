// The Bridge's HTTP surface: what the NoaCG page reaches on 127.0.0.1 (docs/BRIDGE.md §3).
//
// The Bridge runs on the OPERATOR's machine and binds loopback only. CasparCG may be anywhere
// on the studio LAN - only AMCP crosses it, exactly as the CasparCG Client does today. Binding
// 0.0.0.0 would turn any web page the operator visits into a remote for the playout box, so
// the command refuses to (commands/bridge.ts).
//
// Every security property is a refusal, not a convention:
//   - the token, compared in constant time; `/health` and `/pair` are the routes without it
//   - an origin allowlist: the deployment this Bridge was started for, plus loopback dev ports;
//     any other origin gets 403 and NO CORS headers, so a stray tab cannot read a reply even if
//     it guessed the token. `/health` is the deliberate exception (below)
//   - the Host header must itself be loopback, or a name resolving to 127.0.0.1 from an
//     attacker's own domain would reach in (DNS rebinding)
//   - bodies are capped, `/amcp` takes one line and refuses an embedded CR or LF
//
// State the Bridge keeps: its token (a file), the CasparCG servers the page connected to and the
// studio's setup for each (a file, ./servers.ts), the open pairing codes in memory, and per slot
// the generation, the instance it started there, what it queued behind it and the sequence it runs
// (./slots.ts, ./runner.ts), also in memory. NoaCG owns what every setting means; each request
// names its target, and a remembered server is only ever read back to the page, never contacted by
// the Bridge on its own.

import { createServer, type IncomingMessage, type Server } from 'node:http';
import { amcpSend } from './amcp.js';
import { actOnSlot } from './act.js';
import { isRecord, OBS_NAME_MAX, readAction, readCasparTarget, readSlot } from './action.js';
import type { PlayoutAdapter } from './adapters/casparcg.js';
import { answerHttp, answerMidi, answerOsc } from './cueAnswers.js';
import { ografApiBase } from './adapters/ograf.js';
import type { VmixAdapter } from './adapters/vmix.js';
import { VmixDeadline, VmixPublicationUncertain } from './vmixMedia.js';
import {
  MAX_OGRAF_PLACES,
  PLAYOUT_V,
  type AgentError,
  type AudioJobRequest,
  type BridgeFeature,
  type BridgeWireReply,
  VMIX_OUTPUT_TOKEN_PREFIX,
  type OgrafSlot,
  type RememberedServer,
  type Target,
} from './protocol.js';
import { SequenceRunner } from './runner.js';
import { ServerLinks } from './links.js';
import { fileServerMemory, readMediaFolder, readStudio, type ServerMemory } from './servers.js';
import { AudioJobs } from './audio/jobs.js';
import { checkMediaFolder, MediaFileError, resolveMediaFile } from './audio/mediaFiles.js';
import { audioTools, type AudioTools } from './audio/tools.js';
import { MediaCopies } from './mediaCopy.js';
import { isLoopbackHost, isLoopbackHostHeader } from './loopback.js';
import { SlotMemoryBank } from './slots.js';
import { PAIRING_TTL_MS, PairingCodes, secretMatches } from './token.js';
import { noacgUrl } from '../config.js';
import { HttpCueSender } from './httpCue.js';
import { Companion } from './companion.js';
import { CompanionError, readCompanionLook, readCompanionPage, readCompanionPress } from './companionRequest.js';
import { MidiSender } from './midi.js';
import { MidiError } from './midiMessage.js';
import { midiDriverPresent } from './midiWorker.js';
import { OscSender, SendBucket } from './osc.js';
import { readDataFileRef, type DataFiles } from './dataFile.js';
import { UsageError } from '../output.js';

export { DEFAULT_AMCP_PORT, readAction } from './action.js';

/** The Bridge's default port. Deliberately clear of the dev-port block (5174-5298) and of the
 *  exported relay's own range (8787-8826), so a studio can run both at once. */
export const DEFAULT_BRIDGE_PORT = 8899;

/** What this build understands beyond the routes every v2 Bridge answers (`/health`). */
export const BRIDGE_FEATURES: readonly BridgeFeature[] = ['state', 'playback', 'sequence', 'sequence-loop', 'servers', 'studio', 'pair-link', 'ending', 'channels', 'image-fit', 'gain-20', 'media-folder', 'osc', 'http', 'companion'];

/** Scan once: a rejected Origin may contain a long slash run before a non-slash. */
function withoutTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end--;
  return value.slice(0, end);
}

/** Origins allowed to talk to the Bridge: the deployment it was started for, plus local dev. */
export function allowedOrigins(extra: string[]): string[] {
  const list = [noacgUrl(), ...extra].map((o) => withoutTrailingSlashes(o.trim())).filter(Boolean);
  return [...new Set(list)];
}

export function originAllowed(origin: string | undefined, allowed: string[]): boolean {
  // No Origin header at all is a non-browser caller (curl, `noacg caspar status`), which the
  // token already gates. A browser always sends one on a cross-origin request.
  if (!origin) return true;
  const normalized = withoutTrailingSlashes(origin);
  if (allowed.includes(normalized)) return true;
  // Any localhost/127.0.0.1 port: a NoaCG dev server or a self-host on the operator's own box.
  try {
    const url = new URL(normalized);
    return isLoopbackHost(url.hostname);
  } catch {
    return false;
  }
}

/** A state reading that has to settle its link (./links.ts) reads the server a second time only if
 *  it can still start by this many ms into the request: the second read may take the adapter's whole
 *  STATE_TIMEOUT_MS (1200), and the page gives up on the request at 1500 (src/control/playoutLink.ts),
 *  so the Bridge still answers first. The wait for the watch to connect ends by then too. */
const RE_READ_BY_MS = 250;

/** Let the I/O already arrived run its handlers: a socket's `close` is emitted a tick or two after
 *  the data that came with it. */
const settleIo = () => new Promise<void>((resolve) => setImmediate(() => setImmediate(resolve)));

export interface BridgeOptions {
  token: string;
  origins: string[];
  adapters: PlayoutAdapter[];
  /** The Bridge's own version, reported by /health. */
  version: string;
  /** The pairing codes this Bridge honours: the one minted at start, and each one `/pair-link` or
   *  the window mints later. The command hands in its own so Enter in the window can add one. */
  pairings?: PairingCodes;
  /** Somebody can press Enter in the Bridge's window for a new pairing link, so a refused code says
   *  so. A Bridge started by another program has no keyboard behind it. */
  keyboard?: boolean;
  /** The slots' generations and instances. A test hands in its own to fix the session id. */
  memory?: SlotMemoryBank;
  /** The sequence runner over that memory. A test hands in its own and drives its rounds; without
   *  one the Bridge makes one and runs it four times a second. */
  runner?: SequenceRunner;
  /** The servers the page connected to. A test hands in one over a file of its own. */
  servers?: ServerMemory;
  /** The Bridge's watch on each CasparCG server's connection (./links.ts). A test hands in its own
   *  to set how soon a lost link is tried again. */
  links?: ServerLinks;
  /** OSC and HTTP cues may send to public internet addresses (`noacg bridge --allow-public-osc`). Off, they
   *  reach this computer, the studio network and VPNs only (docs/work-specs/osc-control-cues D6). */
  allowPublicOsc?: boolean;
  /** The OSC sender. A test hands in its own over a fake clock, resolver and socket. */
  osc?: OscSender;
  /** The HTTP cue sender, under the same destination rule and the same flood limit as OSC. */
  http?: HttpCueSender;
  /** The MIDI sender, under the same flood limit. A test hands in its own; `null` is a Bridge
   *  without a MIDI driver. Absent: this Bridge's own driver, when it carries one. */
  midi?: MidiSender | null;
  /** Bitfocus Companion's buttons, under the same destination rule and flood limit. */
  companion?: Companion;
  /** The audio reader (./audio/tools.ts). A test hands in its own; null means this Bridge has none,
   *  and `audio` is not listed. */
  audio?: () => Promise<AudioTools | null>;
  /** The files chosen on this computer for a production's data (./dataFile.ts). Absent where there
   *  is no file window to choose them in; `data-file` is then not listed. */
  dataFiles?: DataFiles;
}

// --- Request reading -------------------------------------------------------------------------

const MAX_BODY_BYTES = 64_000;

/** Exported for its test. */
export function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let raw = '';
    let refused = false;
    // A letter can be cut between two chunks: the request's own decoder holds its first bytes until
    // the rest arrives, where decoding each chunk alone put replacement characters on air (#3982).
    req.setEncoding('utf8');
    req.on('data', (c: string) => {
      // The rest is read and dropped, not cut off: the sender still gets its answer.
      if (refused) return;
      raw += c;
      if (raw.length <= MAX_BODY_BYTES) return;
      refused = true;
      raw = '';
      reject(new UsageError('Request body too large.'));
    });
    req.on('end', () => {
      if (refused) return;
      if (!raw.trim()) return resolve({});
      try {
        const parsed: unknown = JSON.parse(raw);
        resolve(parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {});
      } catch {
        reject(new UsageError('Body is not JSON.'));
      }
    });
    req.on('error', reject);
  });
}

/** The port a vmix or obs target names on this computer. */
function readLocalPort(port: unknown, adapter: 'vmix' | 'obs'): number {
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) throw new UsageError(`A${adapter === 'obs' ? 'n' : ''} ${adapter} target's port is a whole number from 1 to 65535.`);
  return port;
}

/** The target from a body. Every request names one; the Bridge stores nothing. */
export function readTarget(body: Record<string, unknown>, adapters: PlayoutAdapter[]): Target {
  const t = body.target;
  if (!isRecord(t)) throw new UsageError('The request names no target.');
  const adapter = typeof t.adapter === 'string' ? t.adapter : '';
  if (!adapters.some((a) => a.id === adapter)) throw new UsageError(`This Bridge has no adapter "${adapter}".`);
  if (adapter === 'vmix') {
    // Always this computer: only the port can be named, and none means the Bridge's own, filled in
    // here so the slots of one vMix are one target however a page names it.
    if (t.port === undefined) return { adapter: 'vmix', port: adapters.find((a): a is VmixAdapter => a.id === 'vmix')!.port };
    return { adapter: 'vmix', port: readLocalPort(t.port, 'vmix') };
  }
  if (adapter === 'obs') {
    // Always this computer. No port means the one in OBS's own settings, read at every connect, so
    // it is left out rather than filled in: the slots of that OBS are one target however it moves.
    return t.port === undefined ? { adapter: 'obs' } : { adapter: 'obs', port: readLocalPort(t.port, 'obs') };
  }
  if (adapter === 'ograf') {
    const baseUrl = typeof t.baseUrl === 'string' ? t.baseUrl.trim() : '';
    if (!baseUrl) throw new UsageError('The target has no base URL.');
    // The API's root, however the address was spelled: the slots of one server are one target.
    return { adapter: 'ograf', baseUrl: ografApiBase(baseUrl) };
  }
  return readCasparTarget(t);
}

/** How a target is named in the Bridge's own log. */
function targetLabel(target: Target): string {
  if (target.adapter === 'vmix') return `vMix :${target.port}`;
  if (target.adapter === 'obs') return `OBS :${target.port ?? 'its own port'}`;
  return target.adapter === 'ograf' ? target.baseUrl : `${target.host}:${target.port}`;
}

/** An audio job as the page asks for it, validated field by field. */
function readAudioJob(v: unknown): AudioJobRequest {
  if (!isRecord(v)) throw new UsageError('An audio job is { kind, name }.');
  const { kind, name, trimIn, trimOut, bins } = v;
  if (kind !== 'waveform' && kind !== 'measure') throw new UsageError('An audio job is a waveform or a measure.');
  if (typeof name !== 'string' || !name.trim() || name.length > 1000) throw new UsageError('An audio job names a media file from the server\'s list.');
  const point = (p: unknown, field: string) => {
    if (p === undefined) return undefined;
    if (typeof p !== 'number' || !Number.isFinite(p) || p < 0) throw new UsageError(`${field} is a number of seconds from 0.`);
    return p;
  };
  const tin = point(trimIn, 'trimIn');
  const tout = point(trimOut, 'trimOut');
  if (tin !== undefined && tout !== undefined && tout <= tin) throw new UsageError('trimOut comes after trimIn.');
  if (bins !== undefined && (typeof bins !== 'number' || !Number.isInteger(bins) || bins < 100 || bins > 4000)) throw new UsageError('A waveform has 100 to 4000 columns.');
  return { kind, name, ...(tin !== undefined ? { trimIn: tin } : {}), ...(tout !== undefined ? { trimOut: tout } : {}), ...(bins !== undefined ? { bins } : {}) };
}

// --- The server -------------------------------------------------------------------------------

/** Build the Bridge's HTTP server. Exported so a test can drive it on port 0. */
export function createBridgeServer(options: BridgeOptions, log: (line: string) => void): Server {
  const byId = new Map(options.adapters.map((a) => [a.id, a]));
  const vmix = options.adapters.find((a): a is VmixAdapter => a.id === 'vmix');
  const memory = options.memory ?? new SlotMemoryBank();
  const servers = options.servers ?? fileServerMemory();
  const pairings = options.pairings ?? new PairingCodes();
  const cueBucket = new SendBucket(Date.now);
  const osc = options.osc ?? new OscSender(options.allowPublicOsc === true, {}, cueBucket);
  const http = options.http ?? new HttpCueSender(options.allowPublicOsc === true, {}, cueBucket);
  // Building the sender starts nothing: the first MIDI request does (./midi.ts).
  const midi = options.midi !== undefined ? options.midi : midiDriverPresent() ? new MidiSender(undefined, cueBucket) : null;
  const companion = options.companion ?? new Companion(options.allowPublicOsc === true, cueBucket);
  /** Remember a server the page connected to, and answer the list. A config folder that cannot be
   *  written costs the memory, never the connection. */
  const rememberServer = async (server: RememberedServer): Promise<RememberedServer[]> => {
    try {
      return await servers.remember(server);
    } catch (e) {
      log(`could not remember ${server.host}:${server.port}: ${e instanceof Error ? e.message : String(e)}`);
      return servers.list();
    }
  };
  const links = options.links ?? new ServerLinks(memory.session);
  // THE AUDIO READER AND ITS JOBS (docs/AUDIO_TIMELINE_LOUDNESS_PLAN.md §3). The reader is found
  // (unpacked from the exe) once, at start; a Bridge without one answers everything else as before.
  const tools = options.audio ?? audioTools;
  const hasAudio = () => tools().then((t) => !!t, (e: unknown) => {
    log(`audio reader unavailable: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  });
  void hasAudio();
  const audioJobs = new AudioJobs({ tools });
  const mediaCopies = new MediaCopies();
  let runner = options.runner;
  if (!runner) {
    runner = new SequenceRunner({ memory, adapters: options.adapters, log });
    runner.start();
  }

  const server = createServer((req, res) => {
    const receivedAt = Date.now();
    const origin = req.headers.origin;
    const send = (status: number, body: BridgeWireReply | null, cors: boolean) => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json; charset=utf-8' };
      if (cors && origin) {
        // Echo the one origin rather than `*`: a token-bearing call from a page we did not allow
        // must not be readable, and `*` would make the refusal cosmetic.
        headers['Access-Control-Allow-Origin'] = origin;
        headers.Vary = 'Origin';
        headers['Access-Control-Allow-Headers'] = 'authorization, content-type';
        headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
        headers['Access-Control-Max-Age'] = '600';
      }
      res.writeHead(status, headers);
      res.end(JSON.stringify(body));
    };
    const refuse = (status: number, code: AgentError['code'], detail: string, cors: boolean) =>
      send(status, { ok: false, v: PLAYOUT_V, error: { hop: 'agent', code, detail } satisfies AgentError }, cors);

    if (!isLoopbackHostHeader(req.headers.host)) {
      const denied = () => refuse(403, 'refused', 'This Bridge answers on 127.0.0.1 only.', false);
      const { localPort, remoteAddress } = req.socket;
      // A saved vMix Browser may navigate through one exact local URL. Its Host never
      // enters the normal routes or the CORS path.
      if (vmix && req.method === 'GET' && !origin && localPort && remoteAddress && isLoopbackHost(remoteAddress)) {
        void vmix.outputRedirect(req.headers.host, req.url, localPort).then(destination => {
          if (!destination) return denied();
          res.writeHead(302, { Location: destination, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
          res.end();
        }, denied);
      } else {
        denied();
      }
      return;
    }

    const url = (req.url ?? '/').split('?')[0];

    // PRESENCE, before the origin check and without a token, readable by ANY origin.
    //
    // A cross-origin refusal is opaque to the page that made it - JavaScript cannot tell "403,
    // wrong origin" from "nothing is listening" - so a Bridge that refused this route by origin
    // would make the studio say "start NoaCG Bridge" to somebody whose Bridge is running and
    // merely started for a different deployment. The reply carries presence, the protocol
    // version and the adapters, and nothing else: no token, no studio, no playout server.
    if (url === '/health' && req.method === 'GET') {
      void hasAudio().then((audio) =>
        send(
          200,
          { ok: true, agent: 'noacg-bridge', v: PLAYOUT_V, version: options.version, adapters: [...byId.keys()], features: [...BRIDGE_FEATURES, ...(midi ? ['midi' as const] : []), ...(audio && byId.has('casparcg') ? ['audio' as const] : []), ...(byId.has('casparcg') ? ['media-copy' as const] : []), ...(byId.has('ograf') ? ['ograf-types' as const, 'ograf-cues' as const] : []), ...(byId.has('vmix') ? ['vmix-output-key' as const, 'vmix-media' as const, 'vmix-player-out-guard' as const, 'vmix-player-transport-guard' as const, 'vmix-player-timed' as const] : []), ...(options.dataFiles ? ['data-file' as const] : [])] } satisfies BridgeWireReply<'/health'>,
          true,
        ),
      );
      return;
    }

    if (!originAllowed(origin, options.origins)) {
      log(`refused origin ${origin ?? '(none)'}`);
      refuse(403, 'refused', 'This origin is not allowed to use the Bridge.', false);
      return;
    }
    if (req.method === 'OPTIONS') {
      send(204, null, true);
      return;
    }
    if (req.method !== 'POST') {
      refuse(405, 'usage', 'POST expected.', true);
      return;
    }

    void (async () => {
      try {
        const body = await readBody(req);

        // PAIRING: the one route a page reaches before it holds the token. The code was minted
        // by this process, shown in its own window and carried in the URL it opened (or asked for
        // by a page that is already paired, below), lives two minutes, and is spent on first use -
        // so the token never travels in a URL.
        if (url === '/pair') {
          const code = typeof body.code === 'string' ? body.code : '';
          if (!pairings.spend(code)) {
            log('refused a pairing code');
            refuse(
              401,
              'refused',
              `That pairing link has been used or is more than two minutes old. ${options.keyboard ? 'Press Enter in the NoaCG Bridge window for a new one.' : "Make a new one in a paired browser's Playout settings, or start NoaCG Bridge again."}`,
              true,
            );
            return;
          }
          log('paired a browser');
          send(200, { ok: true, v: PLAYOUT_V, token: options.token }, true);
          return;
        }

        const presented = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
        const keyedVmixAct = url === '/act' && presented.startsWith(VMIX_OUTPUT_TOKEN_PREFIX) &&
          secretMatches(presented.slice(VMIX_OUTPUT_TOKEN_PREFIX.length), options.token);
        if (!presented || (!keyedVmixAct && !secretMatches(presented, options.token))) {
          refuse(401, 'refused', 'Bad or missing Bridge token.', true);
          return;
        }

        // A LINK FOR ANOTHER BROWSER (0.8.0, docs/work-specs/studio-day-playout D19): a page that
        // holds the token may have the Bridge open one more pairing code, which it puts in a link on
        // its own origin. The code is one-time and two minutes like the first, so a paired browser
        // can hand pairing on without the token ever leaving it.
        if (url === '/pair-link') {
          const p = pairings.mint();
          log('made a pairing link for another browser');
          send(200, { ok: true, v: PLAYOUT_V, code: p.code, expiresIn: Math.round(PAIRING_TTL_MS / 1000) }, true);
          return;
        }

        // THE SERVERS THIS BRIDGE CONNECTED TO (owner decision 2026-09-30), most recent first, each
        // with the studio's setup for it when a page kept one (0.8.0). Asked right after pairing, so
        // a browser that has forgotten everything gets the studio's server and channels back. With
        // `/pair-link`, a route with no target: it names servers rather than talking to one.
        if (url === '/servers') {
          send(200, { ok: true, v: PLAYOUT_V, servers: await servers.list() }, true);
          return;
        }

        // ONE OSC MESSAGE (docs/work-specs/osc-control-cues D1, D6, D7): no playout target, no adapter.
        // The send id is reserved before anything slow, so a repeat answers the first outcome.
        if (url === '/osc') {
          send(200, await answerOsc(body, osc, log, receivedAt), true);
          return;
        }

        // ONE HTTP REQUEST (issue #3151): the OSC cue's rules, a request instead of a datagram. The
        // log names the method, device and path only: a query string often carries a key.
        if (url === '/http') {
          send(200, await answerHttp(body, http, log, receivedAt), true);
          return;
        }

        // ONE MIDI MESSAGE, and the outputs it can go to (issue #3151): the OSC cue's rules, a MIDI
        // driver on this computer instead of a datagram.
        if (midi && url === '/midi/ports') {
          try {
            send(200, { ok: true, v: PLAYOUT_V, ports: await midi.ports() }, true);
          } catch (e) {
            const detail = e instanceof Error ? e.message : String(e);
            log(`midi outputs: ${detail}`);
            send(200, { ok: false, v: PLAYOUT_V, error: { hop: 'agent', code: e instanceof MidiError ? e.code : 'refused', detail } satisfies AgentError }, true);
          }
          return;
        }
        if (midi && url === '/midi') {
          send(200, await answerMidi(body, midi, log), true);
          return;
        }

        // ONE BUTTON OF BITFOCUS COMPANION, and what its buttons look like (issue #4218): the OSC cue's
        // rules, and a look at the button before it is pressed (./companion.ts). A look is not logged
        // when it works: the page asks every three seconds.
        if (url === '/companion/look' || url === '/companion/page' || url === '/companion/press') {
          const failed = (e: unknown, repeat = false) => {
            if (!(e instanceof CompanionError)) throw e;
            if (e.code === 'usage') throw new UsageError(e.message);
            send(200, { ok: false, v: PLAYOUT_V, error: { hop: e.code === 'unreachable' ? 'target' : 'agent', code: e.code, detail: e.message } satisfies AgentError, ...(repeat ? { repeat: true } : {}) }, true);
          };
          try {
            if (url === '/companion/look') {
              send(200, { ok: true, v: PLAYOUT_V, look: await companion.look(readCompanionLook(body)) }, true);
              return;
            }
            if (url === '/companion/page') {
              send(200, { ok: true, v: PLAYOUT_V, companionPage: await companion.page(readCompanionPage(body)) }, true);
              return;
            }
            const request = readCompanionPress(body);
            const r = await companion.press(request);
            log(`companion ${request.address} ${request.page}/${request.row}/${request.column} -> ${r.ok ? 'pressed' : `${r.error.code}: ${r.error.message}`}${r.repeat ? ' (repeat, not pressed again)' : ''}`);
            if (r.ok) send(200, { ok: true, v: PLAYOUT_V, sent: r.value, ...(r.repeat ? { repeat: true } : {}) }, true);
            else failed(r.error, r.repeat);
          } catch (e) {
            failed(e);
          }
          return;
        }

        // A PRODUCTION'S DATA FILE (docs/work-specs/file-and-excel-sources D6): chosen in a window on
        // this computer, never named by the page, and the page is never told its folder.
        const files = options.dataFiles;
        if (files && url.startsWith('/data-file/')) {
          const ref = readDataFileRef(body);
          if (!ref) throw new UsageError('A data file belongs to a production and a source.');
          if ('path' in body) throw new UsageError('A data file is chosen on this computer. This route takes no path.');
          if (url === '/data-file/choose') {
            const left = new AbortController();
            res.once('close', () => left.abort());
            const answer = await files.choose(ref, {
              ...(typeof body.name === 'string' ? { name: body.name } : {}),
              ...(Array.isArray(body.kinds) ? { kinds: body.kinds.filter((k) => typeof k === 'string') } : {}),
            }, left.signal);
            if (answer.file) log('a data file was chosen');
            send(200, { ok: true, v: PLAYOUT_V, ...answer }, true);
            return;
          }
          if (url === '/data-file/read') {
            const known = typeof body.size === 'number' && typeof body.modified === 'number' ? { size: body.size, modified: body.modified } : undefined;
            send(200, { ok: true, v: PLAYOUT_V, ...await files.read(ref, known) }, true);
            return;
          }
          if (url === '/data-file/forget') {
            await files.forget(ref);
            log('a data file was forgotten');
            send(200, { ok: true, v: PLAYOUT_V }, true);
            return;
          }
        }

        const target = readTarget(body, options.adapters);
        if (keyedVmixAct && target.adapter !== 'vmix') throw new UsageError('A keyed vMix action needs a vMix target.');
        const adapter = byId.get(target.adapter)!;
        const at = targetLabel(target);

        // THE STUDIO'S SETUP FOR A SERVER (0.8.0, owner decision 2026-10-01: "In the Bridge, per
        // server"): its channels, the NoaCG output's slot and the New media channel, kept on that
        // server's entry so every browser paired with this Bridge opens with them. Only for a server
        // a page connected to; it contacts no server.
        if ((url === '/studio' || url === '/vmix/choose-folder') && target.adapter === 'vmix' && vmix) {
          if (Object.keys(body).some(key => key !== 'target')) throw new UsageError('The vMix media folder is chosen in the Windows picker. This route takes no folder path.');
          try {
            const value = url === '/studio' ? { mediaFolder: await vmix.mediaFolder(target) } : await vmix.chooseFolder(target);
            send(200, { ok: true, v: PLAYOUT_V, ...value }, true);
          } catch (error) {
            const code = error instanceof VmixPublicationUncertain ? 'uncertain' : error instanceof VmixDeadline ? 'unreachable' : 'refused';
            send(200, { ok: false, v: PLAYOUT_V, error: { hop: 'agent', code, detail: error instanceof Error ? error.message : 'The vMix media folder is unavailable.' } }, true);
          }
          return;
        }
        if (url === '/studio') {
          if (target.adapter !== 'casparcg') throw new UsageError('Only a CasparCG server keeps a studio setup.');
          const studio = readStudio(body.studio);
          if (!studio) throw new UsageError('The studio setup is not one this Bridge can keep: channels, output and newMedia, as whole numbers.');
          const list = await servers.setStudio({ host: target.host, port: target.port }, studio);
          if (!list) throw new UsageError(`NoaCG Bridge has not connected to ${at}. Connect to it first, then its setup is kept.`);
          log(`${at} studio setup kept (${studio.channels.length} channel${studio.channels.length === 1 ? '' : 's'}, output ${studio.output.channel}-${studio.output.layer})`);
          send(200, { ok: true, v: PLAYOUT_V, servers: list }, true);
          return;
        }

        // THE SERVER'S SHARED MEDIA FOLDER (docs/AUDIO_TIMELINE_LOUDNESS_PLAN.md §3.2), kept per
        // remembered server like its studio setup, and checked against the files the server lists.
        if (url === '/media-folder' || url.startsWith('/audio/') || url.startsWith('/media/')) {
          if (target.adapter !== 'casparcg') throw new UsageError('Only a CasparCG server has a linked media folder.');
          const remembered = async () => (await servers.list()).find((r) => r.host.toLowerCase() === target.host.toLowerCase() && r.port === target.port);
          const listed = async () => {
            const r = await adapter.list(target, 'media');
            if (!r.ok) throw new MediaFileError('offline', `${at} could not list its files: ${r.error.detail}`);
            return r.value;
          };
          if (url === '/media-folder') {
            let list = await servers.list();
            if (body.folder !== undefined) {
              const folder = body.folder === null ? null : readMediaFolder(body.folder);
              if (body.folder !== null && !folder) throw new UsageError('A media folder is a path, such as \\\\PLAYOUT\\media.');
              const kept = await servers.setMediaFolder({ host: target.host, port: target.port }, folder);
              if (!kept) throw new UsageError(`NoaCG Bridge has not connected to ${at}. Connect to it first, then its media folder is kept.`);
              list = kept;
              log(`${at} media folder ${folder ? `linked to ${folder}` : 'forgotten'}`);
            }
            const folder = list.find((r) => r.host.toLowerCase() === target.host.toLowerCase() && r.port === target.port)?.mediaFolder;
            let items: { name: string; bytes?: number }[] = [];
            let unlisted: string | null = null;
            if (folder) {
              const r = await adapter.list(target, 'media');
              if (r.ok) items = r.value;
              else unlisted = r.error.detail;
            }
            let check = await checkMediaFolder(folder, items);
            // A server that did not list its files proves nothing about the folder: never "linked".
            if (unlisted && check.state === 'linked') check = { state: 'unchecked', folder, detail: `${folder} can be read, but ${at} did not list its files, so it was not checked: ${unlisted}` };
            send(200, { ok: true, v: PLAYOUT_V, servers: list, check }, true);
            return;
          }
          if (url === '/audio/start') {
            const request = readAudioJob(body.job);
            const key = `${target.host.toLowerCase()}:${target.port}`;
            const reply = audioJobs.start(key, request, async () => {
              const folder = (await remembered())?.mediaFolder;
              if (!folder) throw new MediaFileError('not-linked', 'Link the server\'s media folder in Settings, Playout to read its files.');
              const items = await listed();
              const item = items.find((i) => i.name === request.name) ?? (() => {
                const same = items.filter((i) => i.name.toLowerCase() === request.name.toLowerCase());
                return same.length === 1 ? same[0] : undefined;
              })();
              if (!item) throw new MediaFileError('missing', `${at} does not list ${request.name}.`);
              const file = await resolveMediaFile(folder, item.name, item.bytes);
              return { file, ...(item.bytes !== undefined ? { fileKey: `${item.bytes}:${item.changed ?? ''}` } : {}) };
            });
            log(`${at} audio ${request.kind} ${request.name} -> job ${reply.id.slice(0, 8)} ${reply.state}`);
            send(200, { ...reply, v: PLAYOUT_V }, true);
            return;
          }
          // A file copied to a CasparCG-safe name beside it (issue #2798, ./mediaCopy.ts).
          if (url === '/media/copy') {
            const ask = (body.copy ?? {}) as { name?: unknown; to?: unknown };
            if (typeof ask.name !== 'string' || !ask.name || typeof ask.to !== 'string') throw new UsageError('A copy names a server file and the name to copy it to.');
            const { name, to } = { name: ask.name, to: ask.to };
            const reply = mediaCopies.start(async () => {
              const folder = (await remembered())?.mediaFolder;
              if (!folder) throw new MediaFileError('not-linked', 'Link the server\'s media folder in Settings, Playout, so NoaCG Bridge can reach its files.');
              const item = (await listed()).find((i) => i.name === name);
              if (!item) throw new MediaFileError('missing', `${at} does not list ${name}. Refresh the list.`);
              return { folder, source: await resolveMediaFile(folder, item.name, item.bytes), to };
            }, {
              listed: async (leaf) => {
                const want = (name.slice(0, name.lastIndexOf('/') + 1) + leaf).toLowerCase();
                return (await listed()).find((i) => i.name.toLowerCase() === want)?.name;
              },
            });
            log(`${at} copy ${name} as ${to} -> ${reply.id.slice(0, 8)}`);
            send(200, { ...reply, v: PLAYOUT_V }, true);
            return;
          }
          if (url === '/media/copy-job') {
            const reply = mediaCopies.get(typeof body.id === 'string' ? body.id : '');
            if (!reply) throw new UsageError('This Bridge has no such copy. It may have restarted: refresh the list.');
            send(200, { ...reply, v: PLAYOUT_V }, true);
            return;
          }
          if (url === '/audio/job' || url === '/audio/cancel') {
            const id = typeof body.id === 'string' ? body.id : '';
            const reply = url === '/audio/job' ? audioJobs.get(id) : audioJobs.cancel(id);
            if (!reply) throw new UsageError('This Bridge has no such audio job. It may have restarted: start the job again.');
            send(200, { ...reply, v: PLAYOUT_V }, true);
            return;
          }
          throw new UsageError(`Unknown route ${url}.`);
        }

        // STATUS, and CONNECT: the same VERSION round trip, and on success a Connect makes the server
        // the one remembered first. Only `/connect` writes the list - a Test and the page's status
        // poll are `/status` and never do - and neither sends anything else, so neither touches a layer.
        if (url === '/status' || url === '/connect') {
          const connect = url === '/connect';
          if (connect && target.adapter === 'ograf') throw new UsageError('An OGraf server is not connected to: name it in each request.');
          // OBS's Connect (the page's Try again) is the one request that clears a 4011 latch.
          const r = connect && adapter.connect ? await adapter.connect(target) : await adapter.status(target, receivedAt);
          log(`${at} ${connect ? 'connect' : 'status'} -> ${r.ok ? r.raw : r.error.code}`);
          if (!r.ok) {
            send(200, { ok: false, v: PLAYOUT_V, error: r.error }, true);
            return;
          }
          send(
            200,
            {
              ok: true,
              v: PLAYOUT_V,
              version: r.value.version,
              raw: r.raw,
              capabilities: adapter.capabilities(r.value.version).target,
              ...(r.value.vmix ? { vmix: r.value.vmix } : {}),
              ...(r.value.obs ? { obs: r.value.obs } : {}),
              ...(connect ? { servers: target.adapter === 'casparcg' ? await rememberServer({ host: target.host, port: target.port }) : await servers.list() } : {}),
            },
            true,
          );
          return;
        }
        if (url === '/channels') {
          // The channels the server has (a bare INFO on CasparCG), so Playout settings offers them
          // rather than asking the studio to type them. Asked when the settings open and on Connect.
          if (!adapter.channels) {
            const error: AgentError = { hop: 'agent', code: 'unsupported', detail: `A ${target.adapter} target cannot report its channels.` };
            send(200, { ok: false, v: PLAYOUT_V, error }, true);
            return;
          }
          const r = await adapter.channels(target);
          log(`${at} channels -> ${r.ok ? r.value.map((c) => `${c.channel} ${c.mode}`).join(', ') : r.error.code}`);
          send(200, r.ok ? { ok: true, v: PLAYOUT_V, channels: r.value } : { ok: false, v: PLAYOUT_V, error: r.error }, true);
          return;
        }
        if (url === '/state' && adapter.overlays) {
          // What each overlay channel holds, read off vMix's XML over the one connection. Productions
          // linked to this Bridge come with the overlay presses (docs/work-specs/bridge-vmix-adapter).
          const r = await adapter.overlays(target, typeof body.outputUrl === 'string' ? body.outputUrl : undefined, { receivedAt, vmixBridgePort: req.socket.localPort });
          send(
            200,
            r.ok ? { ok: true, v: PLAYOUT_V, session: memory.session, observedAt: Math.round(performance.now()), ...r.value, linked: [] } : { ok: false, v: PLAYOUT_V, error: r.error },
            true,
          );
          return;
        }
        if (url === '/state' && target.adapter === 'obs' && adapter.scene) {
          // Each browser source in one scene (docs/work-specs/bridge-obs-adapter, "Target, slot and
          // item"), with the generation and instance per source. Polled like a channel: not logged.
          const scene = body.scene;
          if (typeof scene !== 'string' || !scene || scene.length > OBS_NAME_MAX) throw new UsageError(`An OBS state reading names a scene of up to ${OBS_NAME_MAX} characters.`);
          const before = memory.obsBefore(target, scene);
          const r = await adapter.scene(target, scene);
          send(
            200,
            r.ok
              ? {
                  ok: true,
                  v: PLAYOUT_V,
                  scene,
                  session: memory.session,
                  link: String(r.value.link),
                  observedAt: Math.round(performance.now()),
                  onProgram: r.value.onProgram,
                  onPreview: r.value.onPreview,
                  slots: memory.annotateObs(target, scene, r.value.slots, before),
                }
              : { ok: false, v: PLAYOUT_V, error: r.error },
            true,
          );
          return;
        }
        if (url === '/state' && target.adapter === 'ograf' && adapter.places) {
          // What each place holds (docs/work-specs/bridge-ograf-cues), with this Bridge's own takes
          // there. Read every two seconds while a cue is up: not logged.
          if (!Array.isArray(body.slots) || body.slots.length > MAX_OGRAF_PLACES) throw new UsageError(`An OGraf state reading names up to ${MAX_OGRAF_PLACES} slots.`);
          const asked = body.slots.map((v): OgrafSlot => {
            const slot = readSlot(v);
            if (slot.adapter !== 'ograf') throw new UsageError('An OGraf state reading names ograf slots.');
            return slot;
          });
          const slots = memory.ografPlaces(target, asked);
          const before = memory.ografBefore(target, slots);
          const readings = await adapter.places(target, slots);
          send(
            200,
            { ok: true, v: PLAYOUT_V, session: memory.session, observedAt: Math.round(performance.now()), places: memory.annotateOgraf(target, slots, readings, before) },
            true,
          );
          return;
        }
        if (url === '/state') {
          // What each layer of one channel holds (docs/CLIP_PLAYBACK_PLAN.md §6.7), read off the
          // server and annotated with what only this Bridge knows. Asked twice a second while a
          // server cue is up, so it is not logged: the log is for commands.
          const channel = body.channel;
          if (typeof channel !== 'number' || !Number.isInteger(channel) || channel < 1) throw new UsageError('A state reading names a whole channel from 1.');
          if (!adapter.state) {
            const error: AgentError = { hop: 'agent', code: 'unsupported', detail: `A ${target.adapter} target cannot report what it is playing.` };
            send(200, { ok: false, v: PLAYOUT_V, error }, true);
            return;
          }
          // THE LINK THE READING BELONGS TO (./links.ts, #2252). A reading carries a link only when
          // the watch was connected under that same id from before the read to after it, so the
          // slots read cannot be from either side of a restart. Otherwise (a first reading, the
          // watch reconnecting, or the link moving during the read) the server is read once more
          // after the watch has had a moment to connect. Nothing waits while the server is down:
          // only a reading that succeeded waits.
          const caspar = target.adapter === 'casparcg' ? target : null;
          const started = Date.now();
          const linkBefore = caspar && links.connected(caspar.host, caspar.port) ? links.peek(caspar.host, caspar.port) : undefined;
          let r = await adapter.state(target, channel);
          if (!r.ok) {
            send(200, { ok: false, v: PLAYOUT_V, error: r.error }, true);
            return;
          }
          let link: string | undefined;
          if (caspar) {
            // A connection that dropped as the reply came in is counted before the link is trusted.
            await settleIo();
            const settled = await links.ready(caspar.host, caspar.port, Math.max(0, RE_READ_BY_MS - (Date.now() - started)));
            if (linkBefore !== undefined && settled === linkBefore) link = linkBefore;
            // Too late for a second read inside the page's timeout: no link, as from a Bridge that has none.
            else if (links.connected(caspar.host, caspar.port) && Date.now() - started <= RE_READ_BY_MS) {
              r = await adapter.state(target, channel);
              if (!r.ok) {
                send(200, { ok: false, v: PLAYOUT_V, error: r.error }, true);
                return;
              }
              // Moved again during the second read: no link, as from a Bridge that has none.
              await settleIo();
              if (links.connected(caspar.host, caspar.port) && links.peek(caspar.host, caspar.port) === settled) link = settled;
            }
          }
          send(
            200,
            {
              ok: true,
              v: PLAYOUT_V,
              channel,
              session: memory.session,
              ...(link !== undefined ? { link } : {}),
              observedAt: Math.round(performance.now()),
              slots: memory.annotate(target, channel, r.value),
            },
            true,
          );
          return;
        }
        if (url === '/list') {
          const kind = body.kind;
          if (kind !== 'template' && kind !== 'media') throw new UsageError('A list is of kind "template" or "media".');
          if (target.adapter === 'vmix' && body.path !== undefined && typeof body.path !== 'string') throw new UsageError('A vMix media path is a relative folder name.');
          const path = typeof body.path === 'string' ? body.path : undefined;
          const r = await adapter.list(target, kind, path);
          // A target with renderers (OGraf) answers where its library can play in the same reply.
          const rr = r.ok && adapter.renderers ? await adapter.renderers(target) : undefined;
          log(`${at} list ${kind} -> ${r.ok ? `${r.value.length} items` : r.error.code}${rr ? `, ${rr.ok ? `${rr.value.length} renderers` : rr.error.code}` : ''}`);
          if (!r.ok || (rr && !rr.ok)) {
            send(200, { ok: false, v: PLAYOUT_V, error: !r.ok ? r.error : (rr as { ok: false; error: AgentError }).error }, true);
            return;
          }
          send(200, { ok: true, v: PLAYOUT_V, items: r.value, ...(rr?.ok ? { renderers: rr.value } : {}) }, true);
          return;
        }
        if (url === '/graphic') {
          // One graphic's own definition, which the page draws the cue's form from.
          const name = typeof body.name === 'string' ? body.name : '';
          if (!name.trim()) throw new UsageError('The request names no graphic.');
          if (!adapter.graphic) {
            const error: AgentError = { hop: 'agent', code: 'unsupported', detail: `A ${target.adapter} target's graphics carry no definition.` };
            send(200, { ok: false, v: PLAYOUT_V, error }, true);
            return;
          }
          const r = await adapter.graphic(target, name);
          log(`${at} graphic ${name} -> ${r.ok ? r.raw : r.error.code}`);
          send(200, r.ok ? { ok: true, v: PLAYOUT_V, manifest: r.value } : { ok: false, v: PLAYOUT_V, error: r.error }, true);
          return;
        }
        if (url === '/thumbnail') {
          const name = typeof body.name === 'string' ? body.name : '';
          const r = await adapter.thumbnail(target, name);
          send(200, r.ok ? { ok: true, v: PLAYOUT_V, png: r.value.png } : { ok: false, v: PLAYOUT_V, error: r.error }, true);
          return;
        }
        if (url === '/act') {
          const action = readAction(body);
          const { slot } = action;
          if (keyedVmixAct && slot.adapter === 'vmix' && 'player' in slot) throw new UsageError('An output-keyed token cannot control a vMix player.');
          if ((target.adapter === 'obs') !== (slot.adapter === 'obs')) throw new UsageError('An OBS target takes an OBS slot, and an OBS slot an OBS target.');
          if (target.adapter === 'vmix' && slot.adapter === 'vmix' && 'player' in slot && vmix) {
            // The port turn includes fresh identity, ending permission, state and generations.
            const result = await vmix.act(target, action, { receivedAt, vmixBridgePort: req.socket.localPort, session: memory.session });
            send(200, result.ok ? {
              ok: true, v: PLAYOUT_V, raw: result.raw, session: memory.session,
              generation: result.generation, ...(result.instance ? { instance: result.instance } : {}),
            } : { ok: false, v: PLAYOUT_V, error: result.error }, true);
            return;
          }
          const done = await actOnSlot({ memory, adapter, target, at, log }, action, { vmixBridgePort: req.socket.localPort, receivedAt });
          send(200, done, true);
          return;
        }
        if (url === '/amcp') {
          // The terminal's route (`noacg caspar send` through a Bridge): one raw line, never
          // composed by the page.
          if (target.adapter !== 'casparcg') throw new UsageError('The /amcp route speaks to CasparCG only.');
          if (typeof body.command !== 'string' || !body.command.trim()) throw new UsageError('No AMCP command given.');
          const command = body.command.trim();
          log(`${at} <<< ${command}`);
          const reply = await amcpSend({ host: target.host, port: target.port }, command);
          log(`${at} >>> ${reply.status}`);
          send(200, { ok: reply.code >= 200 && reply.code < 300, v: PLAYOUT_V, command, ...reply }, true);
          return;
        }
        refuse(404, 'usage', `No route ${url}.`, true);
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        log(`error: ${message}`);
        if (e instanceof UsageError) {
          refuse(400, 'usage', message, true);
          return;
        }
        // 502, not 500: the Bridge is fine, the thing behind it is not.
        send(502, { ok: false, v: PLAYOUT_V, error: { hop: 'target', code: 'unreachable', detail: message } satisfies AgentError }, true);
      }
    })();
  });
  // The runner this server made stops with it; one handed in belongs to whoever made it.
  if (!options.runner) server.on('close', () => runner.stop());
  if (!options.links) server.on('close', () => links.stop());
  if (!options.midi) server.on('close', () => midi?.close());
  if (!options.companion) server.on('close', () => companion.close());
  return server;
}
