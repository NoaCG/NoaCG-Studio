import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listOgraf, readOgrafGraphic, type PlayoutSettings } from '../../control/playoutLink';
import type { PlayoutRenderer } from '../../control/playoutProtocol';
import type { ServerLive } from '../../control/serverPlayout';
import { ografAirWords } from '../../control/ografCues';
import { firstFreeOgrafPlace, ografPlaceOn, ografTargets } from '../../control/ografSetup';
import { typedErrorsByPath } from '../../control/ografForm';
import { said } from '../../control/practiceWords';
import { completePlace, ografGraphicName, ografPlaceName, type OgrafItemData, type OgrafPlace } from '../../model/ografItem';
import { canonicalJson } from '../../model/ografTyped';
import type { JsonValue } from '../../model/productionData';
import type { PlayoutItem, ShowCue } from '../../model/shows';
import { useAccountAuthoring } from '../AccountAuthoringGate';
import type { CueTypedForm } from './CueEditor';
import { SharedRouteConfirm } from './ServerCueEditor';
import { TypedForm } from './TypedForm';
import { slotAddress } from '../../control/playoutSlots';

/** How long a cue is open before the server is asked about it, so walking the rundown asks nothing. */
const ASK_AFTER_MS = 300;
/** How long until a server that did not answer is asked again, while its cue is open. */
const ASK_AGAIN_MS = 5000;

type RenderTarget = OgrafPlace['renderTarget'];

/**
 * A cue over a graphic on the studio's OGraf server (docs/work-specs/bridge-ograf-cues, "The cue"): the
 * shape of ServerCueEditor, with the form the graphic's own definition makes and the renderer and place
 * it plays on by name. Fields and place come from the production's own copy, so the cue is edited while
 * the server is away; the server is asked what else there is to choose, and whether it holds a newer
 * definition.
 *
 * Props only: every write goes back to the page.
 */
export default function OgrafCueEditor({ item, cue, view, live, cueNo, settings, items, sharing, held, takeBlocked, form, onUpdate, onEdit, onPlace, onUpdateFields }: {
  item: PlayoutItem;
  cue: ShowCue;
  /** The cue as the operator currently sees it - draft over record. */
  view: { label: string; note: string };
  /** How this cue is up, if it is. */
  live: ServerLive | undefined;
  /** Its place in the rundown, 1-based; 0 when there is none to name. */
  cueNo: number;
  settings: PlayoutSettings;
  /** The production's server items: a renderer changed to gives the first place none of them has. */
  items: readonly PlayoutItem[];
  /** Every cue of this graphic: they share its place. */
  sharing: readonly ShowCue[];
  /** Why the place may not change now, or null. */
  held: string | null;
  takeBlocked: string | null;
  /** The graphic's fields, or null when it takes none. */
  form: CueTypedForm | null;
  /** Send this cue's values to the graphic on air. */
  onUpdate: () => void;
  onEdit: (patch: { label?: string; note?: string }) => void;
  onPlace: (place: OgrafPlace) => void;
  onUpdateFields: (manifest: OgrafItemData['manifest']) => void;
}) {
  const authoringAllowed = useAccountAuthoring();
  const [renderers, setRenderers] = useState<PlayoutRenderer[] | undefined>();
  /** Why the server's places could not be read, while they cannot. */
  const [away, setAway] = useState<string | null>(null);
  /** The server's definition, and the kept one it was read beside: once that changes it is read again. */
  const [read, setRead] = useState<{ manifest: OgrafItemData['manifest']; beside: string } | null>(null);
  const server = settings.ograf?.baseUrl;
  // The settings as they were asked: they are read again on every render of the page.
  const pairing = JSON.stringify([settings.agentUrl, settings.agentToken, server]);
  useEffect(() => {
    setRenderers(undefined);
    if (!server) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    // Until every renderer it names has said what places it has, it is asked again.
    const ask = async () => {
      const { result, library } = await listOgraf(settings);
      if (!current) return;
      // Asked again for one renderer, the others keep what they said: a place may be half filled in.
      const listed = library?.renderers;
      setRenderers((before) => (listed ? listed.map((r) => (r.answered === false && before?.find((b) => b.id === r.id && b.answered !== false)) || r) : before));
      setAway(library ? null : result.detail);
      if (!library?.renderers?.length || library.renderers.some((r) => r.answered === false)) timer = setTimeout(() => void ask(), ASK_AGAIN_MS);
    };
    timer = setTimeout(() => void ask(), ASK_AFTER_MS);
    return () => { current = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pairing]);

  const manifest = item.ograf?.manifest;
  const kept = useMemo(() => (manifest ? canonicalJson(manifest) : ''), [manifest]);
  useEffect(() => {
    if (!server) return;
    let current = true;
    const timer = setTimeout(() => {
      void readOgrafGraphic(settings, item.name).then((found) => { if (current) setRead(found.manifest ? { manifest: found.manifest, beside: kept } : null); });
    }, ASK_AFTER_MS);
    return () => { current = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pairing, item.name, kept]);
  const newer = useMemo(() => (kept && read?.beside === kept && canonicalJson(read.manifest) !== kept ? read.manifest : null), [read, kept]);
  const words = ografAirWords(live, item);
  const sure = live?.ograf?.state === 'air' || live?.ograf?.state === 'taken';
  const place = ografPlaceName(item);
  return (
    <div className={`pd-editor${live ? (sure ? ' live' : ' up') : ''}`} data-testid="ograf-cue-editor">
      <div className="pd-editor-head" inert={!authoringAllowed}>
        <span className="pd-editor-kicker">
          OGRAF GRAPHIC{words ? ` · ${said(words)}` : ''}{cueNo > 0 ? ` · ${cueNo}` : ''}
        </span>
        <input
          className="pd-cue-title"
          value={view.label}
          onChange={(e) => onEdit({ label: e.target.value })}
          aria-label="Cue name"
          data-testid="cue-label"
        />
        {/* Phone only, as on a graphic's own editor: its bottom bar has no Update. */}
        {live && (
          <button className="pd-editor-update" onClick={onUpdate} data-testid="editor-update">
            ✎ Update
          </button>
        )}
        {newer && (
          <button type="button" className="pd-editor-switch" title="This graphic changed on the server. Values whose field is still there are kept." onClick={() => onUpdateFields(newer)} data-testid="ograf-update-fields">
            Update fields
          </button>
        )}
      </div>
      {place && (
        <p className="hint pd-server-where" data-testid="playout-cue-where">
          <code>{ografGraphicName(item)}</code> plays on <code>{place}</code>
        </p>
      )}
      {takeBlocked && (
        <p className="pd-unsent-note pd-take-blocked" data-testid="playout-take-blocked">
          {takeBlocked}
        </p>
      )}
      {form?.values && (
        <div className="pd-ograf-fields" inert={!authoringAllowed}>
          <TypedForm
            key={cue.id}
            node={form.values.fields}
            value={form.values.value}
            onChange={form.values.onChange}
            errors={form.values.errors}
            testIdPrefix="cue-typed"
            register={form.register}
          />
        </div>
      )}
      <div inert={!authoringAllowed}>
        <PlaysOn key={item.id} item={item} items={items} renderers={renderers} preferred={settings.ograf?.rendererId} away={away} sharing={sharing} held={held} onPlace={onPlace} />
      </div>
      <div className="pd-cue-meta" data-testid="cue-meta" inert={!authoringAllowed}>
        <label className="pd-field pd-field-note">
          <span>Operator note</span>
          <input
            value={view.note}
            placeholder="e.g. after the intro"
            onChange={(e) => onEdit({ note: e.target.value })}
            data-testid="cue-note"
          />
        </label>
      </div>
    </div>
  );
}

/** The renderer, then the place on it: from the renderer's own list, or by the few values its schema asks
 *  for. A place is the graphic's, so with several cues on it the change asks first. */
function PlaysOn({ item, items, renderers, preferred, away, sharing, held, onPlace }: {
  item: PlayoutItem;
  items: readonly PlayoutItem[];
  renderers: readonly PlayoutRenderer[] | undefined;
  /** The renderer chosen in Settings, where a cue with no place yet starts. */
  preferred: string | undefined;
  away: string | null;
  sharing: readonly ShowCue[];
  held: string | null;
  onPlace: (place: OgrafPlace) => void;
}) {
  const { rendererId, renderTarget, rendererName, targetName } = item.ograf ?? {};
  /** A renderer chosen whose place is still being filled in, and the values so far. */
  const [draft, setDraft] = useState<{ rendererId: string; value: JsonValue | undefined } | null>(null);
  const [asking, setAsking] = useState<OgrafPlace | null>(null);
  const chosenId = draft?.rendererId ?? rendererId ?? renderers?.find((r) => r.id === preferred)?.id ?? '';
  const renderer = renderers?.find((r) => r.id === chosenId);
  const how = ografTargets(renderer);
  const key = (target: RenderTarget) => slotAddress({ adapter: 'ograf', rendererId: chosenId, renderTarget: target });
  const current = !draft && renderTarget ? key(renderTarget) : '';

  const choose = (place: OgrafPlace) => {
    if (!completePlace(place)) return;
    if (sharing.length > 1) setAsking(place);
    else apply(place);
  };
  const apply = (place: OgrafPlace) => {
    setAsking(null);
    setDraft(null);
    onPlace(place);
  };
  const chooseRenderer = (id: string) => {
    if (id === rendererId) return setDraft(null);
    const next = renderers?.find((r) => r.id === id);
    if (!next) return;
    const free = firstFreeOgrafPlace(next, items, item.id);
    if (free) choose(free);
    else setDraft({ rendererId: id, value: {} });
  };
  const formValue: JsonValue | undefined = draft ? draft.value : renderTarget ?? {};
  /** The newest filled-in value: a box still being typed in lands its text in the press itself. */
  const filled = useRef(formValue);
  filled.current = formValue;
  /** A place filled in is used when it is pressed, never while it is half typed. */
  const flushPlace = useRef(() => {});
  const registerPlace = useCallback((flush: () => void) => { flushPlace.current = flush; return () => { flushPlace.current = () => {}; }; }, []);
  const usePlace = () => {
    flushPlace.current();
    const target = filled.current as RenderTarget;
    if (renderer && how?.kind === 'form' && typedErrorsByPath(how.node, target).size === 0) choose(ografPlaceOn(renderer, target));
  };
  const listed = how?.kind === 'list' ? how.targets : [];
  return (
    <div className="pd-band-fields pd-ograf-place" data-testid="ograf-place">
      <label className="field-row">
        <span>Plays on</span>
        <select value={chosenId} disabled={!!held || !renderers} title={held ?? away ?? undefined} onChange={(e) => chooseRenderer(e.target.value)} data-testid="ograf-renderer">
          {!chosenId && <option value="" disabled>Choose a renderer</option>}
          {chosenId && !renderer && <option value={chosenId}>{`${rendererName || chosenId}${renderers ? ' (not connected)' : ''}`}</option>}
          {renderers?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </label>
      {how?.kind === 'form' ? (
        <div className="pd-ograf-target" inert={!!held}><TypedForm
          node={how.node}
          value={formValue}
          onChange={(update) => {
            if (held || !renderer) return;
            const value = update(filled.current);
            filled.current = value;
            setDraft({ rendererId: renderer.id, value });
          }}
          errors={draft ? typedErrorsByPath(how.node, formValue) : new Map()}
          testIdPrefix="ograf-target"
          register={registerPlace}
        /></div>
      ) : chosenId && (listed.length > 0 || current) ? (
        <label className="field-row">
          <span>{how?.kind === 'list' ? how.label : 'Layer'}</span>
          <select
            value={current}
            disabled={!!held || !listed.length}
            title={held ?? undefined}
            onChange={(e) => {
              const target = listed.find((t) => key(t.renderTarget) === e.target.value);
              if (target && renderer) choose(ografPlaceOn(renderer, target.renderTarget));
            }}
            data-testid="ograf-target"
          >
            {!current && <option value="" disabled>Choose</option>}
            {current && !listed.some((t) => key(t.renderTarget) === current) && <option value={current}>{targetName || current}</option>}
            {listed.map((t) => <option key={key(t.renderTarget)} value={key(t.renderTarget)}>{t.name}</option>)}
          </select>
        </label>
      ) : renderer ? (
        <p className="status-bad" data-testid="ograf-no-places">NoaCG cannot read where this renderer plays graphics.</p>
      ) : null}
      {how?.kind === 'form' && draft && !held && (
        // The press keeps the box's focus: leaving it can take a line of the form away, and the button with it.
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={usePlace} data-testid="ograf-use-place">Play here</button>
      )}
      {away && !renderers && <p className="hint" role="status" data-testid="ograf-away">{away}</p>}
      {asking && (
        <SharedRouteConfirm
          label="Change where this graphic plays"
          change={`Play on ${[asking.rendererName, asking.targetName].join(' · ')}.`}
          cues={sharing}
          onCancel={() => { setAsking(null); setDraft(null); }}
          onConfirm={() => apply(asking)}
        />
      )}
    </div>
  );
}
