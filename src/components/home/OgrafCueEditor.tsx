import { useEffect, useMemo, useState } from 'react';
import { listOgraf, readOgrafGraphic, type PlayoutSettings } from '../../control/playoutLink';
import type { PlayoutRenderer } from '../../control/playoutProtocol';
import type { ServerLive } from '../../control/serverPlayout';
import { ografAirWords } from '../../control/ografCues';
import { firstFreeOgrafPlace, ografPlaceOn, ografTargets } from '../../control/ografSetup';
import { typedErrorsByPath } from '../../control/ografForm';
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
export default function OgrafCueEditor({ item, cue, view, live, cueNo, settings, items, sharing, held, takeBlocked, form, onEdit, onPlace, onUpdateFields }: {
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
  onEdit: (patch: { label?: string; note?: string }) => void;
  onPlace: (place: OgrafPlace) => void;
  onUpdateFields: (manifest: OgrafItemData['manifest']) => void;
}) {
  const authoringAllowed = useAccountAuthoring();
  const [renderers, setRenderers] = useState<PlayoutRenderer[] | undefined>();
  const [newer, setNewer] = useState<OgrafItemData['manifest'] | null>(null);
  const server = settings.ograf?.baseUrl;
  // The settings as they were asked: they are read again on every render of the page.
  const pairing = JSON.stringify([settings.agentUrl, settings.agentToken, server]);
  useEffect(() => {
    if (!server) return;
    let current = true;
    const timer = setTimeout(() => {
      void listOgraf(settings).then(({ library }) => { if (current) setRenderers(library?.renderers); });
      void readOgrafGraphic(settings, item.name).then(({ manifest }) => { if (current) setNewer(manifest ?? null); });
    }, ASK_AFTER_MS);
    return () => { current = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pairing, item.name]);

  const saved = item.ograf?.manifest;
  const changed = useMemo(() => !!newer && !!saved && canonicalJson(newer) !== canonicalJson(saved), [newer, saved]);
  const words = ografAirWords(live, item);
  const sure = live?.ograf?.state === 'air' || live?.ograf?.state === 'taken';
  const place = ografPlaceName(item);
  return (
    <div className={`pd-editor${live ? (sure ? ' live' : ' up') : ''}`} data-testid="ograf-cue-editor">
      <div className="pd-editor-head" inert={!authoringAllowed}>
        <span className="pd-editor-kicker">
          OGRAF GRAPHIC{words ? ` · ${words}` : ''}{cueNo > 0 ? ` · ${cueNo}` : ''}
        </span>
        <input
          className="pd-cue-title"
          value={view.label}
          onChange={(e) => onEdit({ label: e.target.value })}
          aria-label="Cue name"
          data-testid="cue-label"
        />
        {changed && (
          <button type="button" className="pd-editor-switch" title="This graphic changed on the server. Values whose field is still there are kept." onClick={() => onUpdateFields(newer!)} data-testid="ograf-update-fields">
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
        <PlaysOn key={item.id} item={item} items={items} renderers={renderers} sharing={sharing} held={held} onPlace={onPlace} />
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
function PlaysOn({ item, items, renderers, sharing, held, onPlace }: {
  item: PlayoutItem;
  items: readonly PlayoutItem[];
  renderers: readonly PlayoutRenderer[] | undefined;
  sharing: readonly ShowCue[];
  held: string | null;
  onPlace: (place: OgrafPlace) => void;
}) {
  const { rendererId, renderTarget, rendererName, targetName } = item.ograf ?? {};
  /** A renderer chosen whose place is still being filled in, and the values so far. */
  const [draft, setDraft] = useState<{ rendererId: string; value: JsonValue | undefined } | null>(null);
  const [asking, setAsking] = useState<OgrafPlace | null>(null);
  const chosenId = draft?.rendererId ?? rendererId ?? '';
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
  const formValue = draft ? draft.value : renderTarget;
  const listed = how?.kind === 'list' ? how.targets : [];
  return (
    <div className="pd-band-fields pd-ograf-place" data-testid="ograf-place">
      <label className="field-row">
        <span>Plays on</span>
        <select value={chosenId} disabled={!!held || !renderers} title={held ?? undefined} onChange={(e) => chooseRenderer(e.target.value)} data-testid="ograf-renderer">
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
            const value = update(formValue);
            setDraft({ rendererId: renderer.id, value });
            const target = value as RenderTarget;
            if (typedErrorsByPath(how.node, value).size === 0 && completePlace({ rendererId: renderer.id, renderTarget: target })) choose(ografPlaceOn(renderer, target));
          }}
          errors={draft ? typedErrorsByPath(how.node, formValue) : new Map()}
          testIdPrefix="ograf-target"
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
        <p className="status-bad" data-testid="ograf-no-places">This renderer names no place to play on.</p>
      ) : null}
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
