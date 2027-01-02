import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useStorageAlert } from '../../store/storageAlert';
import { formatBytes, measureStorage } from '../../model/storageHealth';
import { storageEstimate } from '../../model/durableStore';
import { fullList } from '../../model/listLimit';
import { onReserveCopy } from '../../model/accountScope';
import { useRouter } from '../../app/router';
import StorageAlertNotice from './StorageAlertNotice';
import { useModalGate } from '../spaceKey';

/**
 * The failed-write dialog (docs/SAVED_CONTENT_MODEL.md §2). Mounted ONCE in App.tsx, because the
 * surface that discovers the failure has usually already closed itself.
 *
 * It says three things, in order: what did not happen, what the storage layer actually reported,
 * and — measured, never guessed — what is taking up the room. Naming the biggest saved graphics
 * by name is the difference between an honest error and a dead end: a user who is told "storage
 * is full" with no candidates has no move except to delete at random.
 *
 * A graphic that failed its own checks (`refused`) is told here too, without the storage part:
 * removing saved work would not help it.
 *
 * On the reserve copy (model/accountScope.ts) it leaves the candidates out: the library is whole and
 * out of reach, and removing something makes no difference to it (#5406).
 *
 * It offers no delete button of its own. Deletion belongs to the surfaces that already own it
 * (Home's library rows, a production's page, the saved-videos modal), each with its own two-step
 * arming; a modal that removed a graphic from under the whole app would be the one destructive
 * control with no context around it.
 *
 * On a page that runs or shows a live production it is a notice instead (./StorageAlertNotice.tsx):
 * a dialog there covers Take, Out and All out, and a background save can raise one (#4923).
 */
const SHOW_VIEWS: readonly string[] = ['production', 'operate', 'dock', 'phone', 'multiview'];

export default function StorageAlertDialog() {
  const alerts = useStorageAlert((s) => s.alerts);
  const alert = alerts[0] ?? null;
  const dismiss = useStorageAlert((s) => s.dismiss);
  const show = useRouter((s) => SHOW_VIEWS.includes(s.route.view));
  const asked = !!alert && !show;
  useModalGate(asked);
  // Measured when the dialog opens, not on every render: the numbers describe the moment the
  // write failed, and re-measuring under the user would make the list move as they read it.
  // A list that is full for its size is told what to do by its own words; the browser itself has room.
  const full = alert ? fullList(alert.error) : undefined;
  const report = useMemo(() => (asked && !alert.refused && full === undefined && !onReserveCopy() ? measureStorage() : null), [asked, alert, full]);
  const pressedOnBackdrop = useRef(false);

  // How much room the BROWSER says there is. There is no synchronous quota API, so this
  // arrives just after the dialog opens and the sentence below stands without it - a missing
  // estimate is a real answer ("we cannot tell you"), never a number we invent.
  const [room, setRoom] = useState<{ usage: number; quota: number } | null>(null);
  useEffect(() => {
    if (!asked || alert.refused) return;
    let live = true;
    void storageEstimate().then((e) => {
      if (live) setRoom(e);
    });
    return () => {
      live = false;
    };
  }, [asked, alert]);

  useEffect(() => {
    if (!asked) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.repeat) dismiss();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [asked, dismiss]);

  if (!alert) return null;

  const title = alert.refused ? 'Not added' : 'Could not save';
  if (show) return <StorageAlertNotice key={`${alert.action} ${alert.error}`} alert={alert} title={title} more={alerts.length - 1} onClose={dismiss} />;
  const biggest = report?.items.slice(0, 5) ?? [];
  /** The second press of a double one must not answer the next alert unread. */
  const close = (e: MouseEvent) => {
    if (e.detail < 2) dismiss();
  };
  const goHome = (e: MouseEvent) => {
    if (e.detail > 1) return;
    dismiss();
    useRouter.getState().navigate({ view: 'home', section: full?.section ?? 'graphics' });
  };

  return (
    <div
      key={`${alert.action} ${alert.error}`}
      className="gallery-backdrop"
      onMouseDown={(e) => { pressedOnBackdrop.current = e.target === e.currentTarget; }}
      onClick={(e) => {
        if (e.target === e.currentTarget && pressedOnBackdrop.current) close(e);
        pressedOnBackdrop.current = false;
      }}
    >
      <div
        className="wz-modal save-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid="storage-alert"
      >
        <div className="wz-header">
          <h2>{title}</h2>
          <button className="gallery-close" onClick={close} title="Close">✕</button>
        </div>
        <div className="save-dialog-body">
          <p data-testid="storage-alert-action"><strong>{alert.action}</strong> did not complete.</p>
          <p className="status-bad" data-testid="storage-alert-error">{alert.error}</p>
          {alert.outcome && <p className="hint">{alert.outcome}</p>}

          {report && (
            <p className="hint" data-testid="storage-alert-total">
              Browser storage currently holds {formatBytes(report.totalBytes)} of NoaCG data.
              {room
                ? ` This browser reports ${formatBytes(room.usage)} used of about ${formatBytes(room.quota)} available to this site.`
                : ' This browser will not say how much room is left.'}
            </p>
          )}

          {biggest.length > 0 && (
            <>
              <p className="hint">The biggest items — removing one frees that much room:</p>
              <ul className="storage-alert-list" data-testid="storage-alert-items">
                {biggest.map((item) => (
                  <li key={`${item.kind}:${item.name}`}>
                    <span className="storage-alert-name">{item.name}</span>
                    <span className="storage-alert-kind">{item.kind}</span>
                    <span className="storage-alert-bytes">{formatBytes(item.bytes)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {report && (
            <p className="hint">
              Export anything you want to keep before removing it — an exported package is a real
              file on your computer and does not count against this limit.
            </p>
          )}

          <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
            <button onClick={close} data-testid="storage-alert-close">Close</button>
            {!onReserveCopy() && full !== null && (
              <button className="primary" onClick={goHome} data-testid="storage-alert-home">
                Open my {full?.many ?? 'graphics'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
