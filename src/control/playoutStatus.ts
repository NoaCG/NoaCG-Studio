// CAN THIS PRODUCTION PLAY? One status for the operator, before Take
// (docs/work-specs/playout-workflow-simplification AC-2; it replaced studio-day-playout AC-7's words).
//
// One control, worst first, always words beside the colour:
//
//   grey  (idle)  nothing is wrong and nothing is reporting yet: not published, not connected,
//                 publishing, preparing, loading. A page opened before the studio is up is quiet.
//   green (ok)    "Ready": every expected output has confirmed running every command this page knows
//                 of (live-publishing E1, G2 section 6), or "CasparCG ready" before the first publish
//                 when only native server cues can air. A prepared design waiting on air reads
//                 "<graphic>: new design at next Take" (O3). Anything unconfirmed is never green,
//                 with one header-only exception: a fresh press's grey wait under 5 s keeps the
//                 header's word and colour and is listed in the panel (runConfirm.ts `quiet`, #3417).
//   amber (warn)  attention, not broken: an output waiting for clear before it can update, commands
//                 arriving slowly, a Bridge that needs an update.
//   red   (bad)   something seen this session is gone or something that should work does not: a
//                 renderer lost, a Take that reached no output, the Bridge or CasparCG down (only
//                 with CasparCG switched on), another production on the slot, a graphic that
//                 cannot play.
//
// Unpublished changes are not a state: they are the header's "Publish changes" action. The one
// exception is a graphic the outputs do not have at all (studio session, 2026-11-23: a Join card and
// a results card added to a published rundown read green "Ready" and did not play until the next
// publish). That is amber and named, because its Take cannot work. It is a
// status and never permission: nothing here blocks or delays a verb. Pure and DOM-free, so
// scripts/playout-status.test.mjs runs it in Node; the words are its contract.

import type { PlayoutSettings, PlayoutState } from './playoutLink';
import { bridgeAnswersLabel } from './prepareLive.ts';
import { plural, type ReadySummary, type ReadyTone } from './readiness.ts';
import type { ConfirmLine } from './runConfirm.ts';

export function vmixPairing(settings: Pick<PlayoutSettings, 'agentUrl' | 'agentToken'>): string {
  return JSON.stringify([settings.agentUrl, settings.agentToken]);
}

/** What the Bridge's vMix player readings and verbs promise, by its features: `staged` (no transport
 *  guard yet), `current`, or `timed`: trims, fades and a playing clip's new ending as well. */
export type VmixPlayerReadContract = 'staged' | 'current' | 'timed';

export function vmixPlayerReadContract(features: readonly string[]): VmixPlayerReadContract {
  if (!features.includes('vmix-player-transport-guard')) return 'staged';
  return features.includes('vmix-player-timed') ? 'timed' : 'current';
}

/** READY's four, in the same colours. */
export type StatusTone = ReadyTone;

/** What the NoaCG output's own slot on the server holds, read through the Bridge: this production's
 *  output, another's, anything else (`empty`), a Bridge too old to say (`unreadable`), or a read the
 *  server refused (`failed`, with the Bridge's sentence in `detail`). */
export interface SlotReading {
  holds: 'ours' | 'other' | 'empty' | 'unreadable' | 'failed';
  detail?: string;
  /** Not read because Safari's small window failed, which says nothing of the server (`PlayoutResult.noWindow`). */
  noWindow?: true;
}

/** One line of the panel: what was checked, how it stands, and what to do when it is not fine. */
export interface StatusCheck {
  key: 'production' | 'bridge' | 'slot' | 'outputs' | 'take' | 'files' | 'playback' | 'confirm' | 'publish' | 'switch';
  tone: StatusTone;
  label: string;
  /** The words on the header control when this check decides the status. */
  short: string;
  advice?: string;
  /** A grey wait the panel lists and the header passes over (runConfirm.ts `quiet`). */
  quiet?: true;
}

export interface PlayoutStatus {
  tone: StatusTone;
  /** The header's text, beside its colour: never the colour alone. */
  text: string;
  /** Every check, worst first: the first one is why the status reads as it does. */
  checks: StatusCheck[];
}

export interface StatusFacts {
  /** The production is published: browser graphics use the hosted output. Native server cues
   *  send through the Bridge independently, published or not. */
  started: boolean;
  /** A publish (first or changes) is running now. */
  publishing?: boolean;
  /** CasparCG via Bridge is switched on for this production. */
  casparOn?: boolean;
  /** NoaCG Bridge as the page last heard it; null when CasparCG is off or nothing is set up. */
  bridge: { state: PlayoutState | 'pending'; detail: string; version?: string } | null;
  /** The output's slot (`SlotReading`), undefined until it has been read. `where` is `1-20`,
   *  `channel` its channel. `reporting`: the renderer ON the slot reports (it tags itself with its
   *  destination); absent for a production whose CasparCG output carries no tag, where any
   *  reporting renderer has to stand for it. */
  slot?: SlotReading & { where: string; channel: number; reporting?: boolean };
  /** This session saw this production on its slot, and the slot no longer holds it. */
  slotLost?: boolean;
  /** The page loading its lost output again by itself (control/bridgeWatch.ts, issue #1657). */
  slotReload?: { state: 'reloading' } | { state: 'failed'; detail: string } | null;
  /** READY's summary (readiness.ts `describeReadiness`), or null when no output is known. */
  ready: Pick<ReadySummary, 'tone' | 'label' | 'outputs' | 'ready' | 'lead' | 'leadShort' | 'preparing' | 'broken' | 'lost'> | null;
  /** A graphic Take was sent while nothing that could air it was reporting. */
  noOutputTake?: boolean;
  fileCheck?: StatusCheck | null;
  playbackCheck?: StatusCheck | null;
  /** What the outputs have not confirmed running (runConfirm.ts `confirmLines`), worst first. Empty:
   *  every owed command is confirmed. */
  confirm?: readonly ConfirmLine[] | null;
  /** Automatic updates (control/autoPublish.ts, live-publishing G3 section 9): a save the outputs
   *  do not have yet. Amber while it is being published, red "Saved, not on the outputs". */
  autoPublish?: { tone: 'amber' | 'red'; line: string | null } | null;
  /** Expected outputs opened before automatic updates (no `au` in their entry, G3 section 7). */
  oldOutputs?: readonly string[] | null;
  /** Graphics in this production that the published payload does not carry, so the outputs
   *  cannot play them until the next publish. Null or empty: none, or not known. */
  unpublished?: readonly string[] | null;
  /** This page adds those graphics to the outputs by itself (control/additivePublish.ts), with the
   *  reason it will not when it will not. Null: it does not here (no permission, or not known). */
  addsNew?: { refusal: string | null } | null;
}

/** The check for graphics the outputs do not have yet, or null when there are none. */
export function unpublishedCheck(names: readonly string[] | null | undefined, adds?: { refusal: string | null } | null): StatusCheck | null {
  if (!names?.length) return null;
  const one = names.length === 1;
  const list = one ? names[0] : names.slice(0, 3).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '');
  if (adds && !adds.refusal) {
    return {
      key: 'publish',
      tone: 'warn',
      label: `Adding ${list} to the outputs. Nothing else changes there.`,
      short: one ? `Adding ${names[0]}` : `Adding ${names.length} graphics`,
    };
  }
  if (adds?.refusal) {
    return {
      key: 'publish',
      tone: 'warn',
      label: `${list} ${one ? 'is' : 'are'} not on the outputs yet: ${adds.refusal}.`,
      short: one ? `Publish to play ${names[0]}` : `${names.length} graphics not published`,
      advice: 'Publish changes. What is on air stays on air.',
    };
  }
  return {
    key: 'publish',
    tone: 'warn',
    label: `${list} ${one ? 'is' : 'are'} not on the outputs yet, so a Take will not play ${one ? 'it' : 'them'}.`,
    short: one ? `Publish to play ${names[0]}` : `${names.length} graphics not published`,
    advice: 'Publish changes. What is on air stays on air.',
  };
}

const RANK: Record<StatusTone, number> = { bad: 3, warn: 2, ok: 1, idle: 0 };

/** The exact server and slot an output action addressed, with no Bridge credential. */
export function casparOutputTarget(settings: Pick<PlayoutSettings, 'host' | 'amcpPort' | 'channel' | 'layer'>): string {
  return JSON.stringify([settings.host.trim(), settings.amcpPort, settings.channel, settings.layer]);
}

/** The Bridge and the output slot matter only with CasparCG switched on (owner, 2026-10-07): a
 *  browser-only production never polls, reads or warns about a Bridge paired in this browser. */
export function relevantPlayout(input: { configured: boolean; casparOn: boolean }): { bridge: boolean; slot: boolean } {
  return { bridge: input.casparOn, slot: input.configured && input.casparOn };
}

function bridgeCheck(b: NonNullable<StatusFacts['bridge']>): StatusCheck {
  switch (b.state) {
    case 'pending':
      return { key: 'bridge', tone: 'idle', label: 'Checking NoaCG Bridge…', short: 'Checking…' };
    case 'ok':
      return { key: 'bridge', tone: 'ok', label: bridgeAnswersLabel(b.version), short: 'CasparCG ready' };
    case 'bridge':
      return { key: 'bridge', tone: 'bad', label: 'NoaCG Bridge is not running', short: 'Bridge not running', advice: b.detail };
    case 'server':
      return { key: 'bridge', tone: 'bad', label: 'CasparCG is not answering', short: 'CasparCG not answering', advice: b.detail };
    case 'scanner':
      return { key: 'bridge', tone: 'warn', label: 'CasparCG answers, but cannot list its files', short: 'Server list unavailable', advice: b.detail };
    case 'outdated':
      return { key: 'bridge', tone: 'warn', label: 'NoaCG Bridge needs an update', short: 'Update NoaCG Bridge', advice: b.detail };
    case 'config':
      return { key: 'bridge', tone: 'idle', label: 'Pair NoaCG Bridge', short: 'Pair NoaCG Bridge', advice: b.detail };
    default:
      return { key: 'bridge', tone: 'bad', label: 'This browser cannot use NoaCG Bridge', short: 'Bridge needs attention', advice: b.detail };
  }
}

export function describePlayoutStatus(f: StatusFacts): PlayoutStatus {
  const checks: StatusCheck[] = [];
  const ready = f.ready?.outputs ? f.ready : null;
  if (!f.started) checks.push({ key: 'production', tone: 'idle', label: 'Not published', short: 'Not published' });
  else if (f.publishing) checks.push({ key: 'production', tone: 'idle', label: 'Publishing…', short: 'Publishing…' });

  const bridge = f.casparOn && f.bridge ? bridgeCheck(f.bridge) : null;
  if (bridge) checks.push(bridge);

  // The NoaCG output's slot on CasparCG, read through the Bridge. Only once published: before
  // that there is no output URL to load, and Publish is what loads it. The header's short words
  // leave the channel and layer out while nothing is wrong (#2125); a fault names the slot.
  if (f.started && f.casparOn && f.slot && bridge?.tone === 'ok') {
    // D3: Connected needs the renderer on the slot itself; another output reporting is not it.
    const reporting = f.slot.reporting ?? (!!ready && (ready.ready > 0 || ready.tone === 'warn' || !!ready.preparing));
    const at = f.slot.where;
    const holds = f.slot.holds;
    if (holds === 'ours') {
      checks.push(reporting
        ? { key: 'slot', tone: 'ok', label: `On air on ${at}`, short: 'Ready' }
        : { key: 'slot', tone: 'idle', label: `This production is on ${at} and still loading`, short: 'Loading…' });
    } else if (holds === 'unreadable') {
      checks.push({ key: 'slot', tone: 'idle', label: `This NoaCG Bridge cannot say what ${at} shows`, short: 'Update NoaCG Bridge', advice: 'Update NoaCG Bridge to have this checked.' });
    } else if (holds === 'failed') {
      checks.push({ key: 'slot', tone: 'bad', label: `Cannot read what ${at} shows`, short: `Cannot read ${at}`, advice: `Check under Playout settings that the server has channel ${f.slot.channel}.${f.slot.detail ? ` ${f.slot.detail}` : ''}` });
    } else if (holds === 'other') {
      checks.push({ key: 'slot', tone: 'bad', label: `Another production is on ${at}`, short: `Another production on ${at}` });
    } else {
      const reload = f.slotLost ? f.slotReload : null;
      checks.push(reload?.state === 'reloading'
        ? { key: 'slot', tone: 'warn', label: `This production left ${at} and is loading again`, short: 'Reloading…' }
        : f.slotLost
          ? { key: 'slot', tone: 'bad', label: `This production left ${at}`, short: `Not on ${at}`, ...(reload ? { advice: `Loading it again did not bring it back.${reload.detail ? ` ${reload.detail}` : ''}` } : {}) }
          : { key: 'slot', tone: 'idle', label: `Not loaded on ${at}`, short: 'Not loaded' });
    }
  }

  if (f.started && ready) {
    // A graphic that cannot play is red here, although READY reads it amber because the output's
    // other graphics still air. A renderer seen this session and gone is red, by name.
    const broken = ready.tone !== 'bad' ? ready.broken : null;
    if (ready.lost) checks.push({ key: 'outputs', tone: 'bad', label: ready.lead ?? `${ready.lost} lost`, short: `${ready.lost} lost` });
    else if (broken) checks.push({ key: 'outputs', tone: 'bad', label: broken.line, short: broken.short });
    else if (ready.tone === 'bad') checks.push({ key: 'outputs', tone: 'bad', label: ready.lead ?? 'Output not responding', short: ready.ready === 0 ? 'Output not responding' : `${ready.ready} of ${ready.outputs} outputs ready` });
    // The header has room for READY's short form ("Waiting for clear: Scorebug"); the panel keeps the line.
    else if (ready.tone === 'warn') checks.push({ key: 'outputs', tone: 'warn', label: ready.lead ?? 'Output needs attention', short: ready.leadShort ?? ready.lead ?? 'Output needs attention' });
    else if (ready.preparing) checks.push({ key: 'outputs', tone: 'idle', label: ready.lead ?? 'Preparing', short: ready.lead ?? 'Preparing…' });
    else if (ready.tone === 'ok') checks.push({ key: 'outputs', tone: 'ok', label: ready.lead ?? 'Ready', short: ready.lead && ready.lead.indexOf('new design at next Take') >= 0 ? ready.lead : 'Ready' });
    else checks.push({ key: 'outputs', tone: 'idle', label: ready.lead ?? 'Not connected', short: 'Not connected' });
  }

  if (f.started && f.noOutputTake) {
    checks.push({ key: 'take', tone: 'bad', label: 'The last Take reached no output', short: 'No output' });
  }
  if (f.started) for (const line of f.confirm ?? []) checks.push({ key: 'confirm', tone: line.tone, label: line.label, short: line.short, ...(line.quiet ? { quiet: true as const } : {}) });
  if (f.started && f.autoPublish) {
    checks.push(f.autoPublish.tone === 'red'
      ? { key: 'publish', tone: 'bad', label: f.autoPublish.line ?? 'The newest save is not on the outputs yet.', short: 'Saved, not on the outputs' }
      : { key: 'publish', tone: 'warn', label: f.autoPublish.line ?? 'Publishing your changes', short: 'Updating outputs' });
  }
  const notOut = f.started && !f.publishing && !f.autoPublish ? unpublishedCheck(f.unpublished, f.addsNew) : null;
  if (notOut) checks.push(notOut);
  if (f.started) {
    for (const name of f.oldOutputs ?? []) {
      checks.push({
        key: 'switch',
        tone: 'warn',
        label: `${name} was opened before automatic updates. It takes changes while this page is open, and switches over by itself the next time nothing is on air there.`,
        short: `Reload ${name} when nothing is on air`,
      });
    }
  }
  if (f.fileCheck) checks.push(f.fileCheck);
  if (f.playbackCheck) checks.push(f.playbackCheck);

  const sorted = [...checks].sort((a, b) => RANK[b.tone] - RANK[a.tone]);
  const worst = sorted[0];
  if (worst && (worst.tone === 'bad' || worst.tone === 'warn')) return { tone: worst.tone, text: worst.short, checks: sorted };

  if (!f.started) {
    // Native server cues air without a publish: with CasparCG on and answering, this production can
    // already play them, so the status says so in green.
    return bridge?.tone === 'ok' ? { tone: 'ok', text: 'CasparCG ready', checks: sorted } : { tone: 'idle', text: bridge?.short && bridge.tone === 'idle' ? bridge.short : 'Not published', checks: sorted };
  }
  if (f.publishing) return { tone: 'idle', text: 'Publishing…', checks: sorted };
  // UNKNOWN IS NEVER GREEN (E1): a command an output has not confirmed yet reads grey. The grey
  // wait of a normal Take is the exception for the header only: it keeps its word and colour and
  // the panel lists the wait, so the header changes only when the operator needs to look; amber
  // and red still replace it at their thresholds (#3417).
  const confirming = sorted.find((c) => c.key === 'confirm' && c.tone === 'idle' && !c.quiet);
  if (confirming) return { tone: 'idle', text: confirming.short, checks: sorted };
  // Green needs a renderer that answers: a browser renderer reporting, or this production's own
  // renderer on its CasparCG slot reporting. The Bridge answering alone is not Ready.
  const connected = checks.find((c) => (c.key === 'outputs' || c.key === 'slot') && c.tone === 'ok');
  if (connected) return { tone: 'ok', text: connected.key === 'outputs' ? connected.short : 'Ready', checks: sorted };
  const quiet = sorted.find((c) => c.tone === 'idle' && c.key !== 'production' && !c.quiet);
  if (quiet) return { tone: 'idle', text: quiet.short, checks: sorted };
  return { tone: 'idle', text: bridge?.tone === 'ok' ? 'Graphics not connected' : 'Not connected', checks: sorted };
}

// ── WHAT AN ACTION REACHES, AND WHAT IS KNOWN ABOUT IT (data-sources C6, AC-16) ─────────────────
//
// The operator-feedback contract: selection, PREVIEW, staged edits, a pending command and the last
// confirmed output answer different questions, so each has its own words. These say what this page
// can observe and nothing more. Its observations: whether the production is published; each
// graphic send's answer from the command log (an accepted write, never proof of a rendered
// picture); whether this page can reach the server at all (the browser's network, the resolve
// retrying); the Bridge's answer and the server's own slot readings for server cues; and the
// outputs' presence for READY. No output reports its picture back, so nothing here says a picture
// is confirmed on air.

/** PROGRAM's account of the last graphic command this page sent. */
export type AirState = 'local' | 'idle' | 'pending' | 'logged' | 'ran' | 'unknown' | 'stale';

export interface AirFacts {
  published: boolean;
  /** Graphic sends whose answer has not come back. */
  sending: number;
  /** A send that failed is still owed (failedSends.ts `owed`): whether it reached the log, and so
   *  what the outputs show, is not known. */
  owed: boolean;
  /** When the command log last took a command from this page. */
  loggedAt: number | null;
  /** This page cannot reach the server: what PROGRAM shows is the last it knew. */
  lost: boolean;
  /** Every expected output has confirmed running the last command this page sent (G2 section 6). */
  ran?: boolean;
  /** Bound presses this page has queued and the server has not yet answered (#2617). */
  unsent?: number;
  /** A press sent until it lands has been out longer than the old 4 s window (#2655 R6). */
  stillSending?: boolean;
}

/** A time of day to the second, in this computer's locale. `undefined`, not `[]`: the browser keeps its
 *  formatter for that one, and builds a new one on every call for a list. */
export const hms = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** PROGRAM's status tag: its state, its words and its tooltip. Empty words show nothing. */
export function programAir(f: AirFacts): { state: AirState; text: string; title: string; stoppable?: true } {
  if (!f.published) return { state: 'local', text: 'this page only', title: 'Not published: a Take plays on this monitor and nowhere else.' };
  // First of all: a Take on a slow server, still being sent, never given up on in silence, never
  // "sent", with the one control that ends it (#2655 R6). A bound press unsent at the same moment
  // is shown once this ends.
  if (f.stillSending) {
    return {
      state: 'pending',
      text: 'still sending',
      title: 'The server is slow. It is sent again until it lands, or until you stop it.',
      stoppable: true,
    };
  }
  // Ahead of everything else published: presses this page holds that have not landed (#2617).
  if (f.unsent && f.unsent > 0) {
    return {
      state: 'pending',
      text: f.unsent === 1 ? '1 press unsent' : `${f.unsent} presses unsent`,
      title: 'Presses on shared values that have not reached the server yet. They are sent again until they land. Closing this page drops them.',
    };
  }
  if (f.lost) {
    return {
      state: 'stale',
      // PROGRAM's centre tag says the connection is lost; this says when the log last took one.
      text: f.loggedAt !== null ? `last logged ${hms(f.loggedAt)}` : '',
      title: 'This page cannot reach the server, so PROGRAM keeps the last picture it knew. Air may have changed since.',
    };
  }
  if (f.sending > 0) return { state: 'pending', text: 'sending…', title: 'Sent; waiting for the command log to answer.' };
  if (f.owed) {
    return { state: 'unknown', text: 'not confirmed', title: 'A command that failed may still have reached the command log, so what the outputs show is unknown here.' };
  }
  if (f.loggedAt === null) return { state: 'idle', text: '', title: '' };
  if (f.ran) {
    return {
      state: 'ran',
      text: `ran ${hms(f.loggedAt)}`,
      title: 'Every output reported running it. A browser cannot prove the broadcast picture.',
    };
  }
  return {
    // Named for what it is: the log took it. Never read it as a picture confirmed on air.
    state: 'logged',
    text: `logged ${hms(f.loggedAt)}`,
    title: `The command log took the last command at ${hms(f.loggedAt)}. Outputs following the log apply it; they do not report their picture back, so it is not confirmed here.`,
  };
}

/** The hop of a server cue's route that stopped answering: NoaCG Bridge, or CasparCG behind it. */
export type LostHop = 'bridge' | 'server';

const hopName = (hop: LostHop) => (hop === 'bridge' ? 'NoaCG Bridge' : 'CasparCG');

/**
 * The words over a PROGRAM picture that may no longer be air (C6): this page's connection lost
 * first, else the server cues' hop that stopped answering; null while neither. `badge` is the
 * server badge's tooltip for a lost hop.
 */
export function staleWords(lost: boolean, hop: LostHop | null): { tag: string; title: string; badge: string | null } | null {
  const badge = hop ? `${hopName(hop)} is not answering: this is what the server last reported, and it may have changed.` : null;
  if (lost) return { tag: 'CONNECTION LOST · NOT LIVE', title: 'This page cannot reach the server, so PROGRAM keeps the last picture it knew. Air may have changed since.', badge };
  if (!hop) return null;
  return { tag: `${hop === 'bridge' ? 'BRIDGE' : 'CASPARCG'} NOT ANSWERING · NOT LIVE`, title: `${hopName(hop)} is not answering: this is what the server last reported.`, badge };
}

/** Where TAKE sends the selected cue or folder, in the words beside the verbs. */
export function takeTargets(f: {
  published: boolean;
  /** Outputs reporting now. */
  outputs: number;
  /** The CasparCG slot this production's output is set to (`1-20`), when CasparCG is on. */
  caspar: string | null;
  /** The output is loaded on that slot. */
  casparLoaded: boolean;
  /** A server cue's slot, when the selection is one. */
  server: string | null;
  serverAdapter?: 'casparcg' | 'vmix' | 'obs' | 'ograf';
  /** A held folder with server cues as well as graphics. */
  serverToo?: boolean;
}): string {
  // One line beside the verbs: the server badge on PROGRAM already says it goes through the Bridge.
  if (f.server) return `To: ${f.serverAdapter === 'vmix' || f.serverAdapter === 'ograf' ? f.server : f.serverAdapter === 'obs' ? 'OBS ' + f.server : 'CasparCG ' + f.server}`;
  const parts: string[] = [];
  if (!f.published) parts.push('this page only');
  else {
    parts.push(plural(f.outputs, 'output'));
    if (f.caspar) parts.push(`CasparCG ${f.caspar}${f.casparLoaded ? '' : ' (not loaded)'}`);
  }
  if (f.serverToo) parts.push('server cues');
  return `To: ${parts.join(' · ')}`;
}
