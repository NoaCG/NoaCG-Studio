import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { casparRouted } from '../../model/controlCue';
import { useKeyCap } from '../playoutKeys';
import {
  loadShows,
  MAX_PLAYOUT_LAYER,
  MIN_PLAYOUT_LAYER,
  setCuePlayback,
  setCueImageFit,
  setPlayoutItemChannel,
  setPlayoutItemFields,
  setPlayoutItemLayer,
  setPlayoutItemMediaKind,
  type CuePlayback,
  type PlayoutItem,
  type PlayoutMediaKind,
  type Show,
  type ShowCue,
} from '../../model/shows';
import {
  asFolderMember,
  dbText,
  effectiveEnd,
  FADE_SECONDS,
  MAX_FADE_S,
  clearFade,
  fadeProblem,
  fadeSeconds,
  fadeToSave,
  fileSeconds,
  MAX_LEVEL_DB,
  MIN_LEVEL_DB,
  NEEDS,
  offerBlocked,
  parseClock,
  trimClock,
  trimProblem,
  VMIX_STILL,
  type ClipEnd,
  type PlaybackAbility,
} from '../../control/cuePlayback';
import { channelLabel, channelOf, itemSlot, slotAddress, type PlayoutResult, type PlayoutSettings } from '../../control/playoutLink';
import { nextClipWords, type PlayNext } from '../../control/serverPlayout';
import { FieldRow } from '../fields/FieldControl';
import AccountAuthoringGate, { useAccountAuthoring } from '../AccountAuthoringGate';
import { THROUGH_END, type ThroughRole } from '../../control/serverPlayout';
import { useModalGate } from '../spaceKey';
import { useDeferredEdits } from './useDeferredEdits';
import { isServerCue } from '../../model/controlCue.ts';
import ClipTimeline, { MIN_PART_S } from './ClipTimeline';
import NormalizeRow from './NormalizeRow';
import type { TrimCandidate } from '../../control/trimEffects';
import { said } from '../../control/practiceWords';

/** A clip in a Play-through folder: the folder's name, the slot it plays on, and the clip's place. */
export interface ThroughPlace {
  folderName: string;
  slot: string;
  role: ThroughRole;
}

/**
 * A cue over the PLAYOUT SERVER'S OWN LIBRARY (docs/BRIDGE.md §5): a template or a clip that
 * lives on the CasparCG box and airs through NoaCG Bridge. Its editor is the same shape as a
 * graphic's - the title, the fields, the note and the layer - with the server's state where the
 * unsent line would be, because "connected" or "not answering" is the fact an operator needs
 * before pressing Take on something nothing here shows.
 *
 * A CLIP OR AN AUDIO FILE gets its settings (docs/CLIP_PLAYBACK_PLAN.md §6.5): the part it plays
 * (Start at, End at), At the end, Fade and Level always visible, channel and layer beside the note. Each belongs to THIS cue,
 * except the channel and layer, which belong to the file every cue of it shares. A control is
 * offered only when the Bridge and its server can both honour it (§6.9); going back to a default
 * always is, so a cue nobody here can play is never stuck that way.
 *
 * Props only: the cue's text edits go to the page's draft through `onEdit`, its settings and the
 * item's to the record through `setShows`, and Pause and Resume back to the page as named verbs,
 * since the page owns every verb.
 */
export default function ServerCueEditor({
  showId,
  item,
  cue,
  view,
  live,
  offProgram,
  cueNo,
  bridgeStatus,
  adapterActive = true,
  ability,
  playoutSettings,
  takeBlocked,
  playNext,
  through,
  onEdit,
  onTransport,
  onEnding,
  setShows,
  trimBreaks,
  loudnessTarget,
}: {
  showId: string;
  item: PlayoutItem;
  /** The cue as saved: its playback settings are written straight to the record. */
  cue: ShowCue;
  /** The cue as the operator currently sees it - draft over record. */
  view: { label: string; note: string; values: Record<string, string> };
  /** This cue is the one the page put up on the server. */
  live: boolean;
  /** Up in an OBS scene that is not on program: Out still reaches it. */
  offProgram: boolean;
  /** Its place in the rundown, 1-based; 0 when there is none to name. */
  cueNo: number;
  /** The Bridge's last word on the playout server; null while it is still being asked. */
  bridgeStatus: PlayoutResult | null;
  adapterActive?: boolean;
  /** What the Bridge and its server can do, for the clip's settings; null while it is being asked. */
  ability: PlaybackAbility | null;
  playoutSettings: PlayoutSettings;
  /** Why Take is off for this cue with this Bridge and server, or null. */
  takeBlocked: string | null;
  /** Where Play next would go from this cue, found in the rundown as it stands; null for a template. */
  playNext: PlayNext | null;
  /** The clip plays in a Play-through folder, which decides its end and its slot. */
  through: ThroughPlace | null;
  onEdit: (patch: { label?: string; note?: string; values?: Record<string, string> }) => void;
  /** Pause and Resume, as NAMED verbs through the page's one dispatcher (`onVerb`), so a key or a
   *  hardware panel reaches them the same way this button does. */
  onTransport: (verb: 'pause' | 'resume') => void;
  /** Present while the clip is on air through a Bridge that can change its ending as it plays: an
   *  At the end choice is then sent at once (issue #763) as well as saved. */
  onEnding?: (end: ClipEnd, fade?: Pick<CuePlayback, 'fadeOut'>) => void;
  setShows: (shows: Show[]) => void;
  /** What keeping this trim would stop from being taken (control/trimEffects.ts), or null. */
  trimBreaks?: (trim: TrimCandidate) => string | null;
  /** The production's loudness target for Normalize, in LUFS; absent is the default. */
  loudnessTarget?: number;
}) {
  const pauseKey = useKeyCap('verb:pause-toggle');
  /** The channel it is set to play on, for the pick. */
  const channel = channelOf(playoutSettings, item);
  const media = item.kind === 'media';
  const vmix = item.adapter === 'vmix';
  // vMix and OBS name their own slot: no CasparCG channel or layer to pick.
  const caspar = casparRouted(item);
  const obs = item.adapter === 'obs';
  const references = () => loadShows().find(s => s.id === showId)?.cues?.filter(c => isServerCue(c) && c.sourceId === item.id) ?? [];
  const [routeChange, setRouteChange] = useState<{ field: 'channel' | 'layer'; value: number; cues: ShowCue[] } | null>(null);
  const applyRoute = (field: 'channel' | 'layer', value: number) => setShows(field === 'channel' ? setPlayoutItemChannel(showId, item.id, value) : setPlayoutItemLayer(showId, item.id, value));
  const changeRoute = (field: 'channel' | 'layer', value: number) => {
    if (!Number.isInteger(value) || value < 1 || (field === 'layer' && value > MAX_PLAYOUT_LAYER) || value === (field === 'layer' ? item.layer : channel)) return;
    const affected = references();
    if (affected.length > 1) setRouteChange({ field, value, cues: affected });
    else applyRoute(field, value);
  };
  const layerKey = `${showId}:${item.id}:layer`;
  const layerEdit = useDeferredEdits((key, text) => { if (key === layerKey) changeRoute('layer', Number(text)); });
  const sharedCues = references();
  const channelPick = (
    <label className="pd-field pd-field-channel">
      <span>Channel</span>
      <select
        value={channel}
        onChange={(e) => changeRoute('channel', Number(e.target.value))}
        data-testid="playout-channel"
      >
        {playoutSettings.channels.map((row) => (
          <option key={row.channel} value={row.channel}>
            {channelLabel(playoutSettings, row.channel)}
          </option>
        ))}
        {!playoutSettings.channels.some((row) => row.channel === channel) && (
          <option value={channel}>
            {channel} · not in Settings
          </option>
        )}
      </select>
    </label>
  );
  const layerBox = (
    <label className="pd-field pd-field-layer">
      <span>Layer</span>
      <input
        type="number"
        min={MIN_PLAYOUT_LAYER}
        max={MAX_PLAYOUT_LAYER}
        value={layerEdit.text(layerKey, String(item.layer))}
        data-dirty={layerEdit.dirty(layerKey) || undefined}
        onChange={e => layerEdit.type(layerKey, e.target.value)}
        onBlur={layerEdit.flush}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); layerEdit.flush(); } }}
        data-testid="playout-layer"
      />
    </label>
  );
  const authoringAllowed = useAccountAuthoring();
  return (
    <div className={`pd-editor${live ? (offProgram ? ' up' : ' live') : ''}`} data-testid="playout-cue-editor">
      <div className="pd-editor-head" inert={!authoringAllowed}>
        <span className="pd-editor-kicker">
          {media ? (item.mediaKind === 'audio' ? 'AUDIO' : item.mediaKind === 'still' ? 'SERVER IMAGE' : item.mediaKind === 'movie' ? 'VIDEO' : 'SERVER MEDIA (UNSPECIFIED)') : 'SERVER TEMPLATE'}
          {live && !offProgram ? ` · ${said('ON AIR')}` : ''}
          {cueNo > 0 ? ` · ${cueNo}` : ''}
        </span>
        <input
          className="pd-cue-title"
          value={view.label}
          onChange={(e) => onEdit({ label: e.target.value })}
          aria-label="Cue name"
          data-testid="cue-label"
        />
        {adapterActive && !obs && <span
          className={bridgeStatus && bridgeStatus.state !== 'ok' ? 'pd-editor-fate pd-unsent-note' : 'muted pd-editor-fate'}
          data-testid="playout-cue-status"
          data-state={bridgeStatus?.state ?? 'pending'}
        >
          {bridgeStatus === null
            ? 'asking the playout server…'
            : bridgeStatus.state === 'ok'
              ? `${vmix ? 'vMix' : 'CasparCG'}${bridgeStatus.version ? ` ${bridgeStatus.version}` : ''} · connected`
              : bridgeStatus.detail}
        </span>}
      </div>
      <p className="hint pd-server-where" data-testid="playout-cue-where">
        {through ? (
          <>
            <code>{item.name}</code> plays on <code>{through.slot}</code>, the slot of {through.folderName}
          </>
        ) : (
          <>
            <code>{item.name}</code> plays on <code>{slotAddress(itemSlot(playoutSettings, item))}</code>
          </>
        )}
      </p>
      {/* Why Take is off: a setting this Bridge or server cannot honour is never dropped on the
          way to air (plan §6.9), so the cue waits, and says what would let it go. */}
      {takeBlocked && (
        <p className="pd-unsent-note pd-take-blocked" data-testid="playout-take-blocked">
          {takeBlocked}
        </p>
      )}
      {item.kind === 'template' && (
        <div className="pd-band-fields" data-testid="playout-cue-fields" inert={!authoringAllowed}>
          {(item.fields ?? []).map((f) => (
            <FieldRow
              key={f.field}
              descriptor={{ key: f.field, label: `${f.field.toUpperCase()} · ${f.title}`, kind: 'text', defaultValue: f.value }}
              value={String(view.values[f.field] ?? f.value)}
              onChange={(v) => onEdit({ values: { [f.field]: String(v) } })}
              testIdPrefix="cue-field"
            />
          ))}
          <AddFieldRow
            onAdd={(id) =>
              setShows(
                setPlayoutItemFields(showId, item.id, [
                  ...(item.fields ?? []).filter((f) => f.field !== id),
                  { field: id, title: id.toUpperCase(), value: '' },
                ]),
              )
            }
          />
        </div>
      )}
      {media && (
        <AccountAuthoringGate>
        <ClipSettings
          item={item}
          cue={cue}
          live={live}
          ability={ability}
          playNext={playNext}
          through={through}
          onEnding={onEnding}
          set={(patch) => setShows(setCuePlayback(showId, cue.id, patch))}
          normalize={!vmix && item.mediaKind !== 'still' ? { settings: playoutSettings, target: loudnessTarget } : null}
          part={
            <ClipPart
              // Its own boxes, problem and timeline per cue: the editor stays mounted between cues.
              key={cue.id}
              item={item}
              cue={cue}
              ability={ability}
              settings={vmix ? null : playoutSettings}
              trimBreaks={trimBreaks}
              setTrim={(trim) => setShows(setCuePlayback(showId, cue.id, trim))}
              setKind={vmix ? undefined : (kind) => setShows(setPlayoutItemMediaKind(showId, item.id, kind))}
            />
          }
        />
        </AccountAuthoringGate>
      )}
      {media && live && (
        <div className="row pd-clip-transport" data-testid="playout-clip-transport">
          <button onClick={() => onTransport('pause')} data-testid="playout-pause">
            ⏸ Pause {pauseKey && <kbd>{pauseKey}</kbd>}
          </button>
          <button onClick={() => onTransport('resume')} data-testid="playout-resume">
            ▶ Resume
          </button>
        </div>
      )}
      {/* WHERE IT PLAYS, as a CasparCG client puts it: the channel, then the layer. The
          channel is a pick from the channels Settings names, never a typed number; a
          channel this studio does not name (a production made elsewhere, a row removed
          since) stays listed as itself rather than silently moving the cue. Every server item
          shows both here, beside its note, so moving a clip to another channel is as easy as
          moving it to another layer (owner, 2026-10-01). */}
      <div className="pd-cue-meta pd-cue-meta--slot" data-testid="cue-meta" inert={!authoringAllowed}>
        <label className="pd-field pd-field-note">
          <span>Operator note</span>
          <input
            value={view.note}
            placeholder="e.g. after the intro"
            onChange={(e) => onEdit({ note: e.target.value })}
            data-testid="cue-note"
          />
        </label>
        {caspar && <>{channelPick}{layerBox}</>}
      </div>
      {caspar && <details className="pd-shared-route" data-testid="shared-file-route">
        <summary>Shared file route: {sharedCues.length} {sharedCues.length === 1 ? 'cue' : 'cues'}</summary>
        <ul>{sharedCues.map(c => <li key={c.id}>{c.label}{c.folderId ? ' (folder may override route)' : ''}</li>)}</ul>
        <p className="hint">Channel and layer belong to this file. All its cues share them. Play-through folders retain their own route.</p>
      </details>}
      {routeChange && <SharedRouteConfirm change={`Set ${routeChange.field} to ${routeChange.value}. Play-through folder overrides remain unchanged.`} cues={routeChange.cues} onCancel={() => setRouteChange(null)} onConfirm={() => {
        const latest = references();
        if (latest.map(c => c.id).sort().join(',') !== routeChange.cues.map(c => c.id).sort().join(',')) { setRouteChange({ ...routeChange, cues: latest }); return; }
        applyRoute(routeChange.field, routeChange.value);
        setRouteChange(null);
      }} />}
      {through && (
        <p className="muted pd-clip-trim-note" data-testid="clip-folder-slot">
          In {through.folderName} it plays on {through.slot}. Its own slot is for a Take outside the folder.
        </p>
      )}
      {media && (
        <AccountAuthoringGate>
        {!vmix && item.mediaKind === 'still' && (
          <div className="pd-clip-row" data-testid="picture-fit">
            <span className="pd-clip-label">Picture</span>
            <span className="ctl-segmented" role="radiogroup" aria-label="Picture fitting">
              {(['fit', 'stretch'] as const).map(mode => (
                <button key={mode} role="radio" aria-checked={(cue.imageFit ?? 'fit') === mode}
                  disabled={mode === 'fit' && cue.imageFit === 'stretch' && !!offerBlocked(ability, NEEDS.imageFit)}
                  title={mode === 'fit' ? offerBlocked(ability, NEEDS.imageFit) ?? 'Keep proportions, centered with black bars' : 'Fill the frame without preserving proportions'}
                  onClick={() => setShows(setCueImageFit(showId, cue.id, mode))}
                  data-testid={`picture-choice-${mode}`}>
                  {mode === 'fit' ? 'Fit' : 'Stretch'}
                </button>
              ))}
            </span>
            {live && <span className="muted pd-clip-hint">Applies at the next Take</span>}
          </div>
        )}
        </AccountAuthoringGate>
      )}
    </div>
  );
}

/** Moving what several cues share asks first, naming them. */
export function SharedRouteConfirm({ change, cues, label = 'Change shared file route', onCancel, onConfirm }: { change: string; cues: readonly ShowCue[]; label?: string; onCancel: () => void; onConfirm: () => void }) {
  useModalGate();
  return <div className="gallery-backdrop" onClick={onCancel}>
    <div className="wz-modal save-dialog pd-output-dialog" role="dialog" aria-modal="true" aria-label={label} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onCancel(); } }} onClick={e => e.stopPropagation()} data-testid="shared-route-confirm">
      <div className="wz-header"><h2>Change route for all {cues.length} cues?</h2><button className="gallery-close" onClick={onCancel} title="Close">✕</button></div>
      <div className="prod-export-body"><p>{change}</p><details><summary>Affected cues</summary><ul>{cues.map(c => <li key={c.id}>{c.label}</li>)}</ul></details></div>
      <div className="dlg-foot"><button autoFocus onClick={onCancel}>Cancel</button><button className="primary" onClick={onConfirm}>Change all</button></div>
    </div>
  </div>;
}

const END_WORDS: Record<ClipEnd, string> = { hold: 'Hold last frame', clear: 'Clear', loop: 'Loop', next: 'Play next' };

const FADE_WORDS: { value: 'short' | 'long' | undefined; word: string }[] = [
  { value: undefined, word: 'Cut' },
  { value: 'short', word: 'Short' },
  { value: 'long', word: 'Long' },
];


/**
 * Play from/to, At the end, Fade and Level (plan §6.5): what the operator changes most, always in view. Each
 * applies at the next Take, which the controls say while the cue is on air - except At the end, which
 * a Bridge with the `ending` feature changes on the clip as it plays (`onEnding`, issue #763).
 */
function ClipSettings({
  item,
  cue,
  live,
  ability,
  playNext,
  through,
  onEnding,
  set,
  normalize,
  part,
}: {
  item: PlayoutItem;
  cue: ShowCue;
  live: boolean;
  ability: PlaybackAbility | null;
  playNext: PlayNext | null;
  through: ThroughPlace | null;
  onEnding?: (end: ClipEnd, fade?: Pick<CuePlayback, 'fadeOut'>) => void;
  set: (patch: { [K in keyof CuePlayback]?: CuePlayback[K] | null }) => void;
  /** Where Normalize reads the file and the target it sets; null where it is not offered. */
  normalize: { settings: PlayoutSettings; target?: number } | null;
  /** The part of the file it plays (ClipPart), first: what plays, then how it ends. */
  part: ReactNode;
}) {
  // The last clip of a Play-through folder keeps its own ending, but Play next never leaves the
  // folder, so a stored Play next reads as Hold there; the record is not rewritten.
  const lastInFolder = through?.role === 'last';
  const end = lastInFolder ? effectiveEnd(asFolderMember(cue, item, true), item) : effectiveEnd(cue, item);
  const folderEnd = through ? THROUGH_END[through.role] : undefined;
  const ends = (Object.keys(END_WORDS) as ClipEnd[]).filter((e) => !lastInFolder || e !== 'next');
  const still = item.mediaKind === 'still';
  const p = cue.playback ?? {};
  const levelDb = p.levelDb ?? 0;
  // The slider moves a draft while it is dragged and writes once when it is let go: one save per
  // change, not one per pixel.
  const [dragDb, setDragDb] = useState<number | null>(null);
  const shownDb = dragDb ?? levelDb;
  const commitLevel = () => {
    if (dragDb === null) return;
    set({ levelDb: dragDb === 0 ? null : dragDb });
    setDragDb(null);
  };
  /** A clip that clears at its end is told its new fade out as it plays. */
  const setFade: typeof set = (patch) => {
    set(patch);
    if (patch.fadeOut !== undefined && end === 'clear') onEnding?.(end, { fadeOut: patch.fadeOut ?? undefined });
  };
  const nextApplies = live && !onEnding ? ' · applies at the next Take' : '';
  const offEnd = (e: ClipEnd): string | null => {
    if (e === 'hold' || e === end) return null;
    if (e === 'loop') return null;
    if (e === 'clear') return offerBlocked(ability, NEEDS.clear);
    return offerBlocked(ability, NEEDS.next) ?? (playNext && !playNext.ok ? `Play next is off: ${playNext.reason}.` : null);
  };
  const fadeOff = offerBlocked(ability, NEEDS.fade);
  const vmixStill = still && item.adapter === 'vmix' ? VMIX_STILL : null;
  const fadeInOff = vmixStill ?? fadeOff;
  const levelOff = vmixStill ?? offerBlocked(ability, NEEDS.level);
  const fadeOutS = clearFade(cue, item);
  const fadeOutWords = fadeOutS !== undefined ? `, fading out over its last ${fadeOutS} s` : '';
  const hint =
    end === 'hold'
      ? 'Holds its last frame until Out'
      : end === 'clear'
        ? `Clears the ${item.adapter === 'vmix' ? 'player' : 'layer'} at its end${fadeOutWords}`
        : end === 'loop'
          ? 'Repeats until Out'
          : playNext?.ok
            ? `Then plays ${nextClipWords(playNext.next)}`
            : `Plays the next clip, but ${playNext?.reason ?? 'none is found'}`;
  const nextOff = !still && !through && end !== 'next' && playNext && !playNext.ok ? ` · Play next is off: ${playNext.reason}` : '';
  const storedNext = lastInFolder && cue.playback?.end === 'next' ? ' · Play next does not leave the folder' : '';
  return (
    <div className="pd-clip-settings" data-testid="clip-settings">
      {part}
      <div className="pd-clip-row">
        <span className="pd-clip-label" id={`clip-end-${cue.id}`}>
          At the end
        </span>
        {still ? (
          <span className="muted pd-clip-hint" data-testid="clip-end-still">
            Holds until Out
          </span>
        ) : folderEnd ? (
          <span className="pd-clip-hint" data-testid="clip-end-folder">
            {folderEnd.glyph} {folderEnd.words}
          </span>
        ) : (
          <div className="ctl-segmented" role="radiogroup" aria-labelledby={`clip-end-${cue.id}`} data-testid="clip-end">
            {ends.map((e) => {
              const off = offEnd(e);
              return (
                <button
                  key={e}
                  type="button"
                  role="radio"
                  aria-checked={end === e}
                  className={end === e ? 'on' : ''}
                  disabled={!!off}
                  title={off ?? undefined}
                  onClick={() => {
                    set({ end: e });
                    onEnding?.(e);
                  }}
                  data-testid={`clip-end-${e}`}
                >
                  {END_WORDS[e]}
                </button>
              );
            })}
          </div>
        )}
        {!still && !folderEnd && (
          <span className="muted pd-clip-hint" data-testid="clip-end-hint">
            {hint}
            {storedNext}
            {nextOff}
            {nextApplies}
          </span>
        )}
      </div>
      <div className="pd-clip-row" data-testid="clip-fade">
        <span className="pd-clip-label">Fade</span>
        {(['fadeIn', 'fadeOut'] as const).map((which) => (
          <span key={which} className="pd-clip-pair">
            <span className="pd-clip-sub" id={`clip-${which}-${cue.id}`}>
              {which === 'fadeIn' ? 'In' : 'Out'}
            </span>
            <span className="ctl-segmented" role="radiogroup" aria-labelledby={`clip-${which}-${cue.id}`}>
              {FADE_WORDS.map((f) => {
                const on = fadeSeconds(p[which]) === (f.value ? FADE_SECONDS[f.value] : undefined);
                // Cut is always there: it is how a fade this Bridge cannot play is taken off.
                const off = f.value && !on ? (which === 'fadeIn' ? fadeInOff : fadeOff) : null;
                return (
                  <button
                    key={f.word}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={on ? 'on' : ''}
                    disabled={!!off}
                    title={off ?? (f.value ? `${FADE_SECONDS[f.value]} s` : 'No fade')}
                    onClick={() => setFade({ [which]: f.value ?? null })}
                    data-testid={`clip-${which === 'fadeIn' ? 'fade-in' : 'fade-out'}-${f.word.toLowerCase()}`}
                  >
                    {f.word}
                  </button>
                );
              })}
            </span>
            <FadeBox which={which} cue={cue} item={item} blocked={which === 'fadeIn' ? fadeInOff : fadeOff} set={setFade} />
          </span>
        ))}
        {live && fadeSeconds(p.fadeIn) !== undefined && <span className="muted pd-clip-hint">the fade in applies at the next Take</span>}
      </div>
      <div className="pd-clip-row">
        <label className="pd-clip-label" htmlFor={`clip-level-${cue.id}`}>
          Level
        </label>
        <input
          id={`clip-level-${cue.id}`}
          className="pd-clip-level"
          type="range"
          min={MIN_LEVEL_DB}
          max={MAX_LEVEL_DB}
          step={0.1}
          value={shownDb}
          disabled={!!levelOff && levelDb === 0}
          title={levelOff ?? undefined}
          aria-valuetext={dbText(shownDb)}
          onChange={(e) => {
            const db = Number(e.target.value);
            // Without the capability the slider only goes back toward 0 dB, never further from it.
            if (levelOff && Math.abs(db) > Math.abs(levelDb)) return;
            setDragDb(db);
          }}
          onKeyDown={(e) => {
            // The arrows move a whole dB, as they always did; a drag or Normalize sets tenths.
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
            e.preventDefault();
            const up = e.key === 'ArrowRight' || e.key === 'ArrowUp';
            const db = Math.max(MIN_LEVEL_DB, Math.min(MAX_LEVEL_DB, Math.round(shownDb) + (up ? 1 : -1)));
            if (levelOff && Math.abs(db) > Math.abs(levelDb)) return;
            setDragDb(db);
          }}
          onPointerUp={commitLevel}
          onKeyUp={commitLevel}
          onBlur={commitLevel}
          data-testid="clip-level"
        />
        <output className="pd-clip-db" htmlFor={`clip-level-${cue.id}`} data-testid="clip-level-value">
          {dbText(shownDb)}
        </output>
        <button type="button" disabled={shownDb === 0} onClick={() => { setDragDb(null); set({ levelDb: null }); }} data-testid="clip-level-reset">
          Reset
        </button>
        {live && levelDb !== 0 && <span className="muted pd-clip-hint">applies at the next Take</span>}
      </div>
      {normalize && !levelOff && <NormalizeRow settings={normalize.settings} item={item} cue={cue} target={normalize.target} set={set} />}
    </div>
  );
}

/**
 * A fade's length in seconds, typed: what Short and Long are, and any other length up to MAX_FADE_S.
 * Empty or 0 is a cut. One write per edit (useDeferredEdits), when the box is left or Enter is
 * pressed. A refused length leaves the saved one in the box and says why. Blocked, it only takes a
 * fade off.
 */
function FadeBox({
  which,
  cue,
  item,
  blocked,
  set,
}: {
  which: 'fadeIn' | 'fadeOut';
  cue: ShowCue;
  item: PlayoutItem;
  blocked: string | null;
  set: (patch: { [K in keyof CuePlayback]?: CuePlayback[K] | null }) => void;
}) {
  const saved = fadeSeconds(cue.playback?.[which]);
  const [problem, setProblem] = useState<string | null>(null);
  const edits = useDeferredEdits(
    (_key, text) => {
      const t = text.trim().replace(',', '.');
      const seconds = t === '' ? 0 : Number(t);
      if (!Number.isFinite(seconds) || seconds < 0) return setProblem('The fade is a number of seconds.');
      if (seconds > MAX_FADE_S) return setProblem(`The longest fade is ${MAX_FADE_S} s.`);
      const next = fadeToSave(seconds);
      const nextS = fadeSeconds(next ?? undefined);
      if (nextS === saved) return setProblem(null);
      if (nextS !== undefined && blocked) return setProblem(blocked);
      const why = nextS !== undefined ? fadeProblem(nextS, which, cue, item) : null;
      if (why) return setProblem(why);
      setProblem(null);
      set({ [which]: next });
    },
    { settle: false },
  );
  const id = which === 'fadeIn' ? 'fade-in' : 'fade-out';
  return (
    <>
      <span className="pd-clip-fade-s">
        <input
          type="text"
          inputMode="decimal"
          value={edits.text(id, saved === undefined ? '' : String(saved))}
          data-dirty={edits.dirty(id) || undefined}
          placeholder="0"
          aria-label={`Fade ${which === 'fadeIn' ? 'in' : 'out'} in seconds`}
          aria-invalid={problem ? true : undefined}
          disabled={!!blocked && saved === undefined}
          title={blocked && saved === undefined ? blocked : `Up to ${MAX_FADE_S} s`}
          onChange={(e) => edits.type(id, e.target.value)}
          onBlur={edits.flush}
          onKeyDown={(e) => {
            if (e.key === 'Enter') edits.flush();
          }}
          data-testid={`clip-${id}-seconds`}
        />
        s
      </span>
      {problem && (
        <span className="pd-clip-hint pd-clip-problem" role="alert" data-testid={`clip-${id}-problem`}>
          {problem}
        </span>
      )}
    </>
  );
}

/** The kinds an operator may name for an older item the server's list did not resolve. */
const KIND_WORDS: { value: PlayoutMediaKind; word: string }[] = [
  { value: 'movie', word: 'Movie' },
  { value: 'audio', word: 'Audio' },
  { value: 'still', word: 'Still' },
];

/**
 * THE PART OF THE FILE a clip plays, its Start at and End at, in the cue's main settings beside its
 * ending and fades (they sat under Advanced, where an operator could not find them on a live show),
 * and - on an item saved before the server's kind was kept - the kind. A still has no part to play.
 */
function ClipPart({
  item,
  cue,
  ability,
  settings,
  trimBreaks,
  setTrim,
  setKind,
}: {
  item: PlayoutItem;
  cue: ShowCue;
  ability: PlaybackAbility | null;
  /** The playout settings the timeline reads the file through; null where there is no timeline (vMix). */
  settings: PlayoutSettings | null;
  trimBreaks?: (trim: TrimCandidate) => string | null;
  setTrim: (trim: { trimIn: number | null; trimOut: number | null }) => void;
  setKind?: (kind: PlayoutMediaKind) => void;
}) {
  const [timeline, setTimeline] = useState(false);
  const trimIn = cue.playback?.trimIn;
  const trimOut = cue.playback?.trimOut;
  const [start, setStart] = useState(trimIn === undefined ? '' : trimClock(trimIn));
  const [end, setEnd] = useState(trimOut === undefined ? '' : trimClock(trimOut));
  // Which box was typed in since it last showed the record: a box nobody edited is never read back,
  // so its shown value (to the hundredth) can never round away what the timeline set.
  const edited = useRef({ start: false, end: false });
  const [problem, setProblem] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  // The record moved under the boxes (another tab, an undo, the timeline): show what it holds now.
  // A LAYOUT effect, so the boxes change in the same task as the record. A passive effect's update
  // renders a task later, and a box edited in that gap (select all, then type) had the late value
  // written under the selection, so the typing was appended to it ("0:29.960:29.96").
  useLayoutEffect(() => {
    setStart(trimIn === undefined ? '' : trimClock(trimIn));
    setEnd(trimOut === undefined ? '' : trimClock(trimOut));
    edited.current = { start: false, end: false };
    setProblem(null);
  }, [trimIn, trimOut]);
  const whole = fileSeconds(item);
  const trimmed = trimIn !== undefined || trimOut !== undefined;
  const trimOff = trimmed ? null : offerBlocked(ability, NEEDS.trim);
  /**
   * THE ONE COMMIT PATH for the boxes, the timeline and Whole clip: check the part against itself and
   * the file, keep it only when it holds, and say what it would stop from being taken.
   */
  const keep = (a: number | null, b: number | null) => {
    const why = trimProblem({ trimIn: a ?? undefined, trimOut: b ?? undefined }, item) ?? (a !== null && b !== null && b - a < MIN_PART_S - 1e-9 ? `The part is at least ${MIN_PART_S} s.` : null);
    setProblem(why);
    if (why) return;
    // A start at the very beginning, or an end at the very end, is no trim at all.
    const nextIn = a === 0 ? null : a;
    const nextOut = b !== null && whole !== undefined && Math.abs(b - whole) < 0.001 ? null : b;
    setWarning(trimBreaks?.({ trimIn: nextIn ?? undefined, trimOut: nextOut ?? undefined }) ?? null);
    if ((nextIn ?? undefined) === trimIn && (nextOut ?? undefined) === trimOut) return;
    setTrim({ trimIn: nextIn, trimOut: nextOut });
  };
  /** Read the boxes typed in, keep the record's value for the other, and commit. */
  const commit = () => {
    const readBox = (text: string): number | null | 'bad' => (text.trim() === '' ? null : (parseClock(text) ?? 'bad'));
    const a = edited.current.start ? readBox(start) : (trimIn ?? null);
    const b = edited.current.end ? readBox(end) : (trimOut ?? null);
    if (a === 'bad' || b === 'bad') {
      setProblem('Write a time as 0:05, 1:05.5 or 65.5.');
      return;
    }
    if (!edited.current.start && !edited.current.end) return;
    keep(a, b);
  };
  const still = item.mediaKind === 'still';
  return (
    <>
      {!still && (
        <div className="pd-clip-row pd-clip-part" title={trimOff ?? undefined} data-testid="clip-part">
          <span className="pd-clip-label">Play</span>
          <label className="pd-clip-at">
            <span>from</span>
            <input
              value={start}
              placeholder="0:00"
              data-suggest="0:00"
              aria-label="Start at"
              disabled={!!trimOff}
              onChange={(e) => {
                edited.current.start = true;
                setStart(e.target.value);
              }}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commit();
              }}
              data-testid="clip-trim-in"
            />
          </label>
          <label className="pd-clip-at">
            <span>to</span>
            <input
              value={end}
              placeholder={whole !== undefined ? trimClock(whole) : 'the end'}
              data-suggest={whole !== undefined ? trimClock(whole) : undefined}
              aria-label="End at"
              disabled={!!trimOff}
              onChange={(e) => {
                edited.current.end = true;
                setEnd(e.target.value);
              }}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commit();
              }}
              data-testid="clip-trim-out"
            />
          </label>
          {trimmed && (
            <button type="button" onClick={() => keep(null, null)} data-testid="clip-trim-clear">
              Whole clip
            </button>
          )}
          {settings && (
            <button type="button" aria-expanded={timeline} onClick={() => setTimeline((t) => !t)} data-testid="clip-timeline-toggle">
              Timeline
            </button>
          )}
          {trimOff && !problem && (
            <span className="muted pd-clip-hint" data-testid="clip-trim-problem">
              {trimOff}
            </span>
          )}
        </div>
      )}
      {timeline && settings && !still && (
        <ClipTimeline
          settings={settings}
          name={item.name}
          seconds={whole}
          fps={item.fps}
          trimIn={trimIn}
          trimOut={trimOut}
          disabled={trimOff}
          onCommit={(a, b) => keep(a, b)}
        />
      )}
      {warning && !problem && (
        <p className="status-warn pd-clip-trim-note" data-testid="clip-trim-warning">
          {warning}
        </p>
      )}
      {!still && problem && (
        <p className="status-bad pd-clip-trim-note" data-testid="clip-trim-problem">
          {problem}
        </p>
      )}
      {setKind && !item.mediaKind && (
        <div className="pd-clip-row">
          <label className="pd-clip-label" htmlFor={`clip-kind-${cue.id}`}>
            Kind
          </label>
          <select id={`clip-kind-${cue.id}`} className="pd-clip-kind" value="" onChange={(e) => e.target.value && setKind(e.target.value as PlayoutMediaKind)} data-testid="clip-kind">
            <option value="">Not known: plays as a movie</option>
            {KIND_WORDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.word}
              </option>
            ))}
          </select>
        </div>
      )}
    </>
  );
}

/** One box to name a field a server template takes when NoaCG did not make it - the id on the
 *  wire, as FIELDS.md or the template's author names it. */
function AddFieldRow({ onAdd }: { onAdd: (id: string) => void }) {
  const [id, setId] = useState('');
  const submit = () => {
    const clean = id.trim();
    if (!clean) return;
    onAdd(clean);
    setId('');
  };
  return (
    <div className="field-row pd-add-field">
      <input
        value={id}
        onChange={(e) => setId(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') submit();
        }}
        placeholder="Add a field id, e.g. f2"
        spellCheck={false}
        aria-label="Field id"
        data-testid="playout-add-field"
      />
      <button onClick={submit} disabled={!id.trim()} data-testid="playout-add-field-go">
        ＋ Field
      </button>
    </div>
  );
}
