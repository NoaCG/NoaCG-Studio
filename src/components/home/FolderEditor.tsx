import { useEffect, useState } from 'react';
import { MAX_PLAYOUT_LAYER, MIN_PLAYOUT_LAYER, PLAYOUT_CLIP_LAYER, playoutItemOf, type PlayoutItem, type ShowCue, type ShowFolder } from '../../model/shows';
import { folderMode, MAX_TOGETHER_DELAY_MS, togetherDelayMs } from '../../model/showFolders';
import { folderName } from '../../model/rundownRows';
import { NEEDS, offerBlocked, effectiveEnd, type PlaybackAbility } from '../../control/cuePlayback';
import { folderAirWords, folderChildren, type FolderAir } from '../../control/folderAir';
import { said } from '../../control/practiceWords';
import { channelLabel, slotAddress, type PlayoutSettings } from '../../control/playoutLink';
import type { VmixPlayerSlot } from '../../control/playoutProtocol';
import { inKeys, useKeyCap } from '../playoutKeys';
import { useDeferredEdits } from './useDeferredEdits';
import { nameList } from './CueRundown';
import { isServerCue } from '../../model/controlCue.ts';

const MODES: { mode: ShowFolder['mode']; word: string }[] = [
  { mode: 'manual', word: 'One by one' },
  { mode: 'through', word: 'Play through' },
  { mode: 'together', word: 'All together' },
];

const END_AFTER: Record<string, string> = {
  hold: 'holds its last frame',
  clear: 'clears to studio',
  loop: 'loops until Out',
  next: 'holds its last frame',
};

/**
 * A FOLDER'S PANEL (docs/CLIP_PLAYBACK_PLAN.md §6.5), in the cue panel where a cue's settings are, for
 * the folder row the operator holds: its name; how it plays - One by one, Play through, All together;
 * for Play through what happens after the last clip and the one slot it plays on; and what airs where.
 * It sits in the control area, which is the one scroller, and has none of its own.
 *
 * Play through is offered only when the production has a server cue (§6.8), and only when the Bridge
 * and the server can play one file after another; Loop the folder only when the Bridge can loop a
 * sequence. Going back to One by one or to the last clip's own ending is never off.
 *
 * Props only: every change goes to the record through the page.
 */
export default function FolderEditor({
  folder,
  members,
  items,
  air,
  misses,
  graphicsAir,
  ability,
  playoutSettings,
  slot,
  hasServerCue,
  takeBlocked,
  addressOf,
  onRename,
  onMode,
  onEnd,
  onSlot,
  onDelay,
}: {
  folder: ShowFolder;
  /** Its cues, every run, in rundown order. */
  members: readonly ShowCue[];
  items: readonly PlayoutItem[];
  air: FolderAir | undefined;
  /** Why the folder's last Take missed each cue it missed, by cue id. */
  misses: Readonly<Record<string, string>>;
  /** The production is published: a graphic that is up airs, rather than playing here only. */
  graphicsAir: boolean;
  ability: PlaybackAbility | null;
  playoutSettings: PlayoutSettings;
  /** Where a Play-through folder plays: the channel and layer, and whether either is its own. */
  slot: { channel: number; layer: number; set: boolean } | VmixPlayerSlot;
  hasServerCue: boolean;
  /** Why its Take is off, or null. */
  takeBlocked: string | null;
  /** Where one cue plays on its own: `2-10`, or `L20` for a graphic. */
  addressOf: (cue: ShowCue) => string;
  onRename: (name: string, closing: boolean) => void;
  /** Answers why the mode was refused, or null. */
  onMode: (mode: ShowFolder['mode']) => string | null;
  onEnd: (end: 'loop' | null) => void;
  onSlot: (slot: { channel?: number | null; layer?: number | null }) => void;
  /** All together: how long after the Take this cue goes, in ms; null removes it. */
  onDelay?: (cueId: string, ms: number | null) => void;
}) {
  const takeKey = useKeyCap('verb:take');
  const mode = folderMode(folder);
  const name = folderName(folder);
  const [refusal, setRefusal] = useState<string | null>(null);
  useEffect(() => setRefusal(null), [folder.id, mode]);
  // The name box is one edit, one write: a teammate's rename never lands mid-word (./useDeferredEdits).
  // A delay box is one edit: committed when it is left or on Enter, never half-typed (0.5 on the
  // way to 0.75 would act).
  const delayEdits = useDeferredEdits((cueId, text) => {
    const seconds = Number(text.replace(',', '.'));
    if (text.trim() === '' || (Number.isFinite(seconds) && seconds >= 0)) onDelay?.(cueId, text.trim() === '' ? null : Math.round(seconds * 1000));
  }, { settle: false });
  const byId = new Map(members.map((c) => [c.id, c] as const));
  const nameEdits = useDeferredEdits((_key, text, closing) => {
    const next = text.trim();
    if (next && next !== folder.name) onRename(next, closing);
  });
  const address = slotAddress(slot);
  /** On vMix the player is the clips' own, so there is no slot to choose. */
  const caspar = 'player' in slot ? null : slot;
  const children = folderChildren(members, {
    mode,
    address: (c) => (mode === 'through' && isServerCue(c) ? address : addressOf(c)),
    onAir: air?.onAir ?? [],
    offProgram: air?.offProgram,
    unsure: air?.unsure,
    misses,
    graphicsAir,
  });
  const words = folderAirWords(air, children.filter((c) => c.outcome === 'miss').length);
  const throughOff = offerBlocked(ability, NEEDS.through);
  // One clip that loops is a plain looping take, which any Bridge plays; only a run of several needs
  // a Bridge that can loop a sequence.
  const loopOff = members.length > 1 ? offerBlocked(ability, NEEDS.folderLoop) : null;
  const last = members[members.length - 1];
  const pool = { playoutItems: [...items] };
  const itemOf = (c: ShowCue) => playoutItemOf(pool, c);
  const lastItem = last ? itemOf(last) : null;
  const lastEnd = last && lastItem ? effectiveEnd(last, lastItem) : 'hold';
  const allAudio = members.length > 0 && members.every((c) => itemOf(c)?.mediaKind === 'audio');
  // How each mode plays, on its own button's tooltip (playout-workflow-simplification AC-10).
  const modeHint = (m: typeof mode) =>
    m === 'manual'
      ? inKeys('SPACE on the folder takes its cues one at a time: each press takes the next cue and the graphic before it off. Clips and audio play on until they end or Out.', takeKey)
      : m === 'through'
        ? `One Take plays its clips one after another on ${address}, as one sequence NoaCG Bridge runs.`
        : 'One Take starts every cue in it: the server cues one after another, then the graphics.';
  return (
    <div className={`pd-editor pd-folder-editor${air?.onAir.length ? ' live' : ''}`} data-testid="folder-editor">
      <div className="pd-editor-head">
        <span className="pd-editor-kicker">
          FOLDER · {members.length} cue{members.length === 1 ? '' : 's'}
        </span>
        <input
          className="pd-cue-title"
          value={nameEdits.text(folder.id, folder.name)}
          aria-label="Folder name"
          onChange={(e) => nameEdits.type(folder.id, e.target.value)}
          onBlur={nameEdits.flush}
          onKeyDown={(e) => {
            if (e.key === 'Enter') nameEdits.flush();
          }}
          {...(nameEdits.dirty(folder.id) ? { 'data-dirty': 'true' } : {})}
          data-testid="folder-name-input"
        />
        {words && (
          <span className={`pd-tag ${words.tone}`} title={words.title}>
            {words.tag}
          </span>
        )}
      </div>
      {takeBlocked && (
        <p className="pd-unsent-note pd-take-blocked" data-testid="folder-take-blocked">
          {takeBlocked}
        </p>
      )}
      <div className="pd-clip-settings">
        <div className="pd-clip-row">
          <span className="pd-clip-label" id={`folder-mode-${folder.id}`}>
            How it plays
          </span>
          <div className="ctl-segmented" role="radiogroup" aria-labelledby={`folder-mode-${folder.id}`} data-testid="folder-mode">
            {MODES.map((m) => {
              // Play through is there even where it cannot be chosen, and says why (§20.1).
              const off =
                m.mode === 'through' && mode !== 'through'
                  ? hasServerCue
                    ? throughOff
                    : 'This production has no server clip to play.'
                  : null;
              return (
                <button
                  key={m.mode}
                  type="button"
                  role="radio"
                  aria-checked={mode === m.mode}
                  className={mode === m.mode ? 'on' : ''}
                  disabled={!!off}
                  title={off ?? modeHint(m.mode)}
                  onClick={() => setRefusal(onMode(m.mode))}
                  data-testid={`folder-mode-${m.mode}`}
                >
                  {m.word}
                </button>
              );
            })}
          </div>
        </div>
        {refusal && (
          <p className="status-bad" data-testid="folder-mode-refused">
            {refusal}
          </p>
        )}
        {mode === 'through' && (
          <>
            <div className="pd-clip-row">
              <span className="pd-clip-label" id={`folder-end-${folder.id}`}>
                At the end
              </span>
              <div className="ctl-segmented" role="radiogroup" aria-labelledby={`folder-end-${folder.id}`} data-testid="folder-end">
                <button type="button" role="radio" aria-checked={folder.end !== 'loop'} className={folder.end !== 'loop' ? 'on' : ''} onClick={() => onEnd(null)} data-testid="folder-end-last">
                  As the last clip says
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={folder.end === 'loop'}
                  className={folder.end === 'loop' ? 'on' : ''}
                  disabled={folder.end !== 'loop' && !!loopOff}
                  // Said while it is chosen too: a folder set to loop on a Bridge that cannot is not
                  // taken, and this is where the operator looks for why.
                  title={loopOff ?? undefined}
                  onClick={() => onEnd('loop')}
                  data-testid="folder-end-loop"
                >
                  Loop the folder
                </button>
              </div>
              <span className="muted pd-clip-hint" data-testid="folder-end-hint">
                {folder.end === 'loop'
                  ? `Starts over after ${last?.label ?? 'its last clip'}, until Out`
                  : `Then ${last?.label ?? 'its last clip'} ${END_AFTER[lastEnd]}`}
                {air?.onAir.length ? ' · applies at the next Take' : ''}
              </span>
            </div>
            {caspar ? (
              <div className="pd-clip-row" data-testid="folder-slot-row">
                <span className="pd-clip-label">Plays on</span>
                <label className="pd-field pd-field-channel">
                  <span>Channel</span>
                  <select value={caspar.channel} onChange={(e) => onSlot({ channel: Number(e.target.value) })} data-testid="folder-channel">
                    {playoutSettings.channels.map((row) => (
                      <option key={row.channel} value={row.channel}>
                        {channelLabel(playoutSettings, row.channel)}
                      </option>
                    ))}
                    {!playoutSettings.channels.some((row) => row.channel === caspar.channel) && <option value={caspar.channel}>{caspar.channel} · not in Settings</option>}
                  </select>
                </label>
                <label className="pd-field pd-field-layer">
                  <span>Layer</span>
                  <input
                    type="number"
                    min={MIN_PLAYOUT_LAYER}
                    max={MAX_PLAYOUT_LAYER}
                    value={caspar.layer}
                    onChange={(e) => {
                      const n = Math.round(Number(e.target.value));
                      if (Number.isInteger(n) && n >= MIN_PLAYOUT_LAYER && n <= MAX_PLAYOUT_LAYER) onSlot({ layer: n });
                    }}
                    data-testid="folder-layer"
                  />
                </label>
                {caspar.set && (
                  <button type="button" onClick={() => onSlot({ channel: null, layer: null })} data-testid="folder-slot-default">
                    Use the default
                  </button>
                )}
                <span className="muted pd-clip-hint" data-testid="folder-slot-summary">
                  {channelLabel(playoutSettings, caspar.channel)} · layer {caspar.layer}
                  {caspar.set ? ', set for this folder' : ', the default for new media'}
                  {allAudio && caspar.layer === PLAYOUT_CLIP_LAYER ? '. Audio files on layer 10 replace a clip there; layer 5 plays them under the clips' : ''}
                </span>
              </div>
            ) : (
              <div className="pd-clip-row" data-testid="folder-slot-row">
                <span className="pd-clip-label">Plays on</span>
                <span className="muted pd-clip-hint" data-testid="folder-slot-summary">{address}, the vMix player of its clips</span>
              </div>
            )}
          </>
        )}
      </div>
      {/* Every child's own outcome and address (C6, AC-16): a partial Take is never one green
          group, and in All together the cues that share one address are named on both. */}
      <ol className="pd-folder-where" aria-label={`What airs where in ${name}`} data-testid="folder-where">
        {children.map((c) => (
          <li key={c.id} data-outcome={c.outcome} data-testid="folder-child">
            <span className="pd-folder-where-cue">{c.label}</span>
            {c.outcome === 'air' && <span className="pd-tag air">{said('ON AIR')}</span>}
            {c.outcome === 'up' && (
              <span className="pd-tag up" title="Up on this page only: the production is not published.">
                UP
              </span>
            )}
            {c.outcome === 'offProgram' && <span className="pd-tag off">Scene not on program</span>}
            {c.outcome === 'unsure' && <span className="pd-tag unsent" title="Look at the output.">{said('May be on air')}</span>}
            {c.outcome === 'miss' && (
              <span className="pd-tag miss" title={c.why} data-testid="folder-child-miss">
                NOT TAKEN
              </span>
            )}
            {c.sharesWith && (
              <span className="pd-cue-layer clash" title={`${c.address} holds one thing at a time, so All together does not take both.`} data-testid="folder-child-clash">
                same place as {nameList(c.sharesWith)}
              </span>
            )}
            <span className="pd-cue-layer">{c.address}</span>
            {mode === 'together' && onDelay && byId.get(c.id) && !isServerCue(byId.get(c.id)!) && (
              <label className="pd-folder-delay" title="How long after the folder's Take this cue goes, so lights can land with a graphic's animation. 0 to 10 seconds.">
                <span>Delay</span>
                <input
                  type="number"
                  min={0}
                  max={MAX_TOGETHER_DELAY_MS / 1000}
                  step={0.1}
                  inputMode="decimal"
                  value={delayEdits.text(c.id, String(togetherDelayMs(byId.get(c.id)!) / 1000))}
                  onChange={(e) => delayEdits.type(c.id, e.target.value)}
                  onBlur={delayEdits.flush}
                  onKeyDown={(e) => e.key === 'Enter' && delayEdits.flush()}
                  aria-label={`Delay of ${c.label}, seconds`}
                  data-testid="folder-child-delay"
                />
                <span className="muted">s</span>
              </label>
            )}
            {c.outcome === 'miss' && c.why && (
              <span className="pd-folder-where-why status-warn" data-testid="folder-child-why">
                {c.why}
              </span>
            )}
          </li>
        ))}
      </ol>

    </div>
  );
}
