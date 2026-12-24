import { useEffect, useRef, useState } from 'react';
import { controlBlocker, controlDetails, controlKindName } from '../../control/controlSend';
import { openedCue, sameSeen, seenNow, type SeenCue } from '../../model/heldCue';
import { loadShows, type Show } from '../../model/shows';
import { useModalGate } from '../spaceKey';

/**
 * THE LOCKED CUES IN ONE LIST (docs/work-specs/agent-whole-show/spec.md L8): every message a delivery
 * brought that nobody has tested or allowed yet, whole, with where it goes, and one press that allows
 * the chosen ones. The list is what it was when it opened: a cue changed since makes the write refuse,
 * and the list is then drawn again.
 */
export default function LockedCuesDialog({ show, allow, onClose }: {
  show: Show;
  /** The one undoable write (model/shows.ts `allowLockedCues`). What it did is read from the production
   *  afterwards: a team's save can fail or be merged after the cues are open here. */
  allow: (seen: readonly SeenCue[]) => Promise<unknown>;
  onClose: () => void;
}) {
  useModalGate();
  const [list, setList] = useState(() => seenNow(show.cues, show.oscDestinations));
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  /** After a press that allowed nothing: the cues that are not what they were in the list. */
  const [changed, setChanged] = useState<ReadonlySet<string> | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  const rows = list.map(({ cue, destinations, ...seen }) => ({ seen, cue, details: controlDetails(seen.message, destinations), blocked: controlBlocker(openedCue(cue), destinations, true) }));
  const chosen = rows.filter((r) => !r.blocked && !left.has(r.cue.id));

  const press = async () => {
    setBusy(true);
    await allow(chosen.map((r) => r.seen));
    setBusy(false);
    const now = loadShows().find((s) => s.id === show.id);
    const next = seenNow(now?.cues, now?.oscDestinations);
    if (!next.some((n) => chosen.some((r) => r.cue.id === n.cueId))) return onClose();
    // A changed cue is unticked, so a second press never allows what nobody has read.
    const fresh = new Set(next.filter((n) => !list.some((was) => was.cueId === n.cueId && sameSeen(was, n))).map((n) => n.cueId));
    setChanged(fresh);
    setLeft(new Set([...left, ...fresh]));
    setList(next);
  };

  return (
    <div className="gallery-backdrop" onClick={busy ? undefined : onClose}>
      <div
        ref={box}
        tabIndex={-1}
        className="wz-modal save-dialog pd-output-dialog pd-locked-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Locked cues"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !busy) {
            e.stopPropagation();
            onClose();
          }
        }}
        onClick={(e) => e.stopPropagation()}
        data-testid="locked-cues"
      >
        <div className="wz-header">
          <h2>Locked cues</h2>
          <button className="gallery-close" onClick={onClose} disabled={busy} title="Close">✕</button>
        </div>
        <div className="prod-export-body">
          <p>Once allowed, a Take sends these to your real equipment.</p>
          {changed && <p className="status-warn" data-testid="locked-cues-changed">{changed.size ? 'Nothing was allowed, because a cue changed while the list was open.' : 'Nothing was allowed, because it could not be saved.'}</p>}
          {rows.map(({ cue, details, blocked }) => (
            <label className="dlg-check" key={cue.id} data-testid="locked-cue">
              <input
                type="checkbox"
                checked={!blocked && !left.has(cue.id)}
                disabled={!!blocked || busy}
                onChange={(e) => setLeft((now) => {
                  const next = new Set(now);
                  if (e.target.checked) next.delete(cue.id);
                  else next.add(cue.id);
                  return next;
                })}
              />
              <span className="dlg-check-text">
                <span className="dlg-check-title">{cue.label} <span className="muted">{controlKindName(cue)}</span></span>
                {details.map((d) => (
                  <span className="dlg-check-desc pd-locked-message" key={d.when}>{`${d.when}: ${d.to}\n${d.what}`}</span>
                ))}
                {(blocked || changed?.has(cue.id)) && <span className="status-warn">{blocked || 'Changed. Read it again.'}</span>}
              </span>
            </label>
          ))}
        </div>
        <div className="dlg-foot">
          <button onClick={onClose} disabled={busy}>Cancel</button>
          <button className="primary" disabled={busy || !chosen.length} onClick={() => void press()} data-testid="locked-cues-allow">
            Allow {chosen.length} {chosen.length === 1 ? 'cue' : 'cues'}
          </button>
        </div>
      </div>
    </div>
  );
}
