import type { FieldDescriptor } from '../../model/fieldModel';
import type { ShowCue } from '../../model/shows';
import type { OrderRule } from '../../control/listOrder';
import type { CueDraft } from '../../control/cueDraft';
import type { SharedOrder } from '../fields/handOrder';
import { linkedFields } from '../../control/listShapes';
import { listColumns } from '../../control/listTable';
import { FieldRow, type FieldImage } from '../fields/FieldControl';
import { useCueView } from './CueEditor';

/** A field of the cue on PREVIEW. `source`: what live data gives it, so it is not typed here, or null. */
export interface OperateField {
  descriptor: FieldDescriptor;
  source: string | null;
  /** It sets a clock: its box takes its old value back when it is emptied. */
  setsClock: boolean;
  /** The rule of a list that ranks itself (control/listOrder.ts). */
  order: (columns: string[]) => OrderRule | null;
}

/**
 * THE TEXT OF THE CUE ON PREVIEW, on Operate: correct it, then send it with the cue's own Take, or
 * with Update while the cue is on air. The page's one draft and its own verbs, so a correction made
 * here is the one the production page shows. Always the same height: a press below never moves.
 */
export default function OperateText({ cue, draft, fields, images, locked, onEdit, orderFor, onBlur, live, unsent, onUpdate, next, onNext }: {
  cue: ShowCue | null;
  draft: Pick<CueDraft, 'part'>;
  fields: readonly OperateField[];
  images: FieldImage[];
  /** Why the text cannot be typed here, or null. */
  locked: string | null;
  onEdit: (values: Record<string, string>) => void;
  /** Whether a list of the cue is ordered by hand, and how to save it. */
  orderFor: (cue: ShowCue, key: string) => SharedOrder;
  onBlur: () => void;
  /** The cue is on air: Update and Next act on it. */
  live: boolean;
  /** Air still shows an older value. */
  unsent: boolean;
  onUpdate: () => void;
  /** What Next does, or null when it would do nothing. */
  next: string | null;
  onNext: () => void;
}) {
  const view = useCueView(draft, cue);
  const valueOf = ({ descriptor: d, source }: OperateField) => source ?? String(view?.values[d.key] ?? d.defaultValue ?? '');
  const descriptors = linkedFields(fields.map((f) => f.descriptor), (key) => fields.filter((f) => f.descriptor.key === key).map(valueOf)[0]);
  return (
    <section className="operate-text" data-testid="operate-text" data-live={live ? 'true' : 'false'}>
      <div className="operate-text-head">
        <strong title={cue?.label}>{cue?.label ?? 'No cue picked'}</strong>
        <button type="button" className={unsent ? 'primary' : undefined} onClick={onUpdate} disabled={!live || !!locked} data-testid="operate-update">
          Update
        </button>
        <button type="button" onClick={onNext} disabled={!next} title={next ?? undefined} data-testid="operate-next" data-sends-first>
          Next
        </button>
      </div>
      <div className="operate-text-fields" onBlur={onBlur}>
        {locked ? (
          <p className="hint" data-testid="operate-text-locked">{locked}</p>
        ) : (
          view &&
          fields.map((field, i) => {
            const { source, setsClock, order } = field;
            const descriptor = descriptors[i];
            const columns = listColumns(descriptor);
            return source !== null ? (
              <p key={descriptor.key} className="hint" data-testid={`operate-source-${descriptor.key}`}>{descriptor.label}: live data</p>
            ) : (
              <FieldRow
                key={`${cue!.id}:${descriptor.key}`}
                descriptor={descriptor}
                value={valueOf(field)}
                onChange={(v) => onEdit({ [descriptor.key]: String(v) })}
                asText
                onEmpty={() => onEdit({ [descriptor.key]: '' })}
                setsClock={setsClock}
                order={columns && order(columns)}
                orderKey={`${cue!.id}:${descriptor.key}`}
                sharedOrder={orderFor(cue!, descriptor.key)}
                testIdPrefix="operate-field"
                images={images}
                imageHint="Add pictures on the production page."
              />
            );
          })
        )}
      </div>
    </section>
  );
}
