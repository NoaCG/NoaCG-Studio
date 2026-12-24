import { useCallback, useEffect, useState } from 'react';
import {
  answerMail,
  declineRequest,
  DECLINE_REASONS,
  kindNames,
  listRequests,
  openRequests,
  readyRequest,
  requestBrief,
  startRequest,
  type DeclineReason,
  type PackRequest,
  type RequestList as List,
} from '../../../community/requests';
import type { SharedPack } from '../../../community/packs';

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** A choice asked inline under the button that needs it: a reason, or the pack that answers. */
function PickOne({ label, prompt, options, busy, onPick, onCancel }: {
  label: string;
  prompt: string;
  options: [value: string, text: string][];
  busy: boolean;
  onPick: (value: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState('');
  return (
    <div className="wz-community-reason">
      <select value={value} onChange={(e) => setValue(e.target.value)} aria-label={prompt} autoFocus>
        <option value="">{prompt}</option>
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
      <button type="button" disabled={busy || !value} onClick={() => onPick(value)}>{label}</button>
      <button type="button" onClick={onCancel}>Cancel</button>
    </div>
  );
}

/**
 * REQUESTS - what users asked for, for a NoaCG admin (docs/work-specs/pack-requests/spec.md): the
 * switch, then each request with its next step. The answers are shown as plain text and nothing is
 * made from here: the admin starts a request and takes its brief elsewhere.
 */
export default function RequestList({ packs }: { packs: SharedPack[] }) {
  const [list, setList] = useState<List | null>(null);
  const [rev, setRev] = useState(0);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<{ id: string; what: 'decline' | 'ready' } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const refresh = useCallback(() => setRev((n) => n + 1), []);

  useEffect(() => {
    let live = true;
    listRequests().then((l) => live && setList(l)).catch(() => {});
    return () => {
      live = false;
    };
  }, [rev]);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setFailure(null);
    try {
      await action();
      setAsking(null);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
      refresh();
    }
  };

  const copy = (r: PackRequest) =>
    navigator.clipboard.writeText(requestBrief(r)).then(
      () => setCopied(r.id),
      () => setFailure('The brief could not be copied.'),
    );

  if (!list) return null;
  return (
    <section className="wz-community-section" aria-label="Requests" data-testid="pack-requests">
      <div className="wz-community-head">
        <h3>Requests · {list.started} of {list.limit} started</h3>
        <label className="wz-request-agree">
          <input
            type="checkbox"
            checked={list.open}
            disabled={busy}
            onChange={(e) => {
              const open = e.target.checked;
              void run(() => openRequests(open));
            }}
          />
          Open to users
        </label>
      </div>
      {failure && <p className="wz-community-error" role="alert">{failure}</p>}
      <ul className="wz-community-list">
        {list.requests.map((r) => {
          const mail = answerMail(r);
          const ask = asking?.id === r.id ? asking.what : null;
          return (
            <li key={r.id} className="wz-community-row" data-pack-request={r.state}>
              <div className="wz-community-row-text">
                <strong>{kindNames(r.kinds)}</strong>
                <span className="hint">{r.show}</span>
                <span className="hint">{r.content}</span>
                <span className="hint">{r.look}</span>
                <span className="hint">
                  {r.state === 'waiting' && `Sent ${when(r.sent_at)}`}
                  {r.state === 'started' && r.started_at && `Started ${when(r.started_at)}`}
                  {r.state === 'ready' && `Ready${r.pack ? `: ${r.pack}` : ''}`}
                  {r.state === 'declined' && r.reason && `Declined: ${DECLINE_REASONS[r.reason].label}`}
                </span>
              </div>
              {ask === 'decline' ? (
                <PickOne
                  label="Decline"
                  prompt="Why"
                  options={Object.entries(DECLINE_REASONS).map(([v, { label }]) => [v, label])}
                  busy={busy}
                  onPick={(reason) => void run(() => declineRequest(r.id, reason as DeclineReason))}
                  onCancel={() => setAsking(null)}
                />
              ) : ask === 'ready' ? (
                <PickOne
                  label="Mark ready"
                  prompt="Which pack"
                  options={packs.map((p) => [p.id, p.name])}
                  busy={busy}
                  onPick={(pack) => void run(() => readyRequest(r.id, pack))}
                  onCancel={() => setAsking(null)}
                />
              ) : (
                <div className="wz-community-row-actions">
                  {r.state === 'started' && (
                    <button type="button" onClick={() => void copy(r)}>{copied === r.id ? 'Copied' : 'Copy brief'}</button>
                  )}
                  {(r.state === 'waiting' || r.state === 'started') && (
                    <button type="button" disabled={busy} onClick={() => setAsking({ id: r.id, what: 'decline' })}>Decline</button>
                  )}
                  {r.state === 'waiting' && (
                    <button type="button" className="primary" disabled={busy} onClick={() => void run(() => startRequest(r.id))}>Start</button>
                  )}
                  {r.state === 'started' && (
                    <button type="button" disabled={busy || packs.length === 0} onClick={() => setAsking({ id: r.id, what: 'ready' })}>Mark ready</button>
                  )}
                  {mail && <a href={mail}>Write the email</a>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
