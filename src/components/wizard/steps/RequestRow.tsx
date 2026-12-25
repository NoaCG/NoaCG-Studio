import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { cancelRequest, DECLINE_REASONS, readRequestStatus, type RequestStatus } from '../../../community/requests';
import { useAuthState } from '../../auth/useAuthState';
import { useAuthUi } from '../../auth/authUi';

interface Props {
  icon: ReactNode;
  disabled: boolean;
  /** Open the form. */
  onRequest: () => void;
  /** Open Community packs on this pack. */
  onShowPack: (name: string) => void;
}

/**
 * The Entry step's Request graphics row, under Run the show and on the same chassis. It is there
 * only while the server says requests are open to this visitor, or while they have a request to
 * hear about, so an offline build and a closed list show nothing.
 */
export default function RequestRow({ icon, disabled, onRequest, onShowPack }: Props) {
  const { backendConfigured, needsSignIn, status: authStatus, user } = useAuthState();
  const openSignIn = useAuthUi((s) => s.openSignIn);
  const [status, setStatus] = useState<RequestStatus | null>(null);
  const [rev, setRev] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const refresh = useCallback(() => setRev((n) => n + 1), []);

  const settled = authStatus !== 'loading';
  const userId = user?.id ?? null;
  useEffect(() => {
    if (!backendConfigured || !settled) return;
    let live = true;
    // A read that fails leaves the row out: a door that cannot say whether it is open is not one.
    readRequestStatus().then((s) => live && setStatus(s)).catch(() => live && setStatus(null));
    return () => {
      live = false;
    };
  }, [backendConfigured, settled, userId, rev]);

  if (!status) return null;
  const { refusal, request } = status;
  if (refusal === 'closed' && !request) return null;

  const ask = needsSignIn ? () => openSignIn('Sign in to request graphics.') : onRequest;
  const maySend = refusal === null;
  const again = maySend ? { label: 'New request', run: ask } : null;

  let hint: string;
  let press: (() => void) | null = null;
  let jump: { label: string; run: () => void } | null = null;
  if (request?.state === 'waiting') {
    hint = 'Sent. We read every request and make the ones that would help many people.';
    jump = {
      label: 'Cancel request',
      run: () => {
        setBusy(true);
        setFailure(null);
        cancelRequest(request.id)
          .catch((e: unknown) => setFailure(e instanceof Error ? e.message : String(e)))
          .finally(() => {
            setBusy(false);
            refresh();
          });
      },
    };
  } else if (request?.state === 'started') {
    hint = 'We picked your request and are making it.';
  } else if (request?.state === 'ready' && request.pack) {
    const { pack } = request;
    hint = 'Ready. We made it as a community pack.';
    press = () => onShowPack(pack);
    jump = { label: 'Show me', run: press };
  } else if (request?.state === 'declined' && request.reason) {
    hint = DECLINE_REASONS[request.reason].text;
    press = again?.run ?? null;
    jump = again;
  } else if (refusal === 'full') {
    hint = 'The list is full right now. Try again later.';
  } else if (refusal === 'week') {
    hint = 'You have sent two requests this week. Try again in a few days.';
  } else if (maySend) {
    hint = 'Need something we don’t have? Tell us. We turn requests that would help many people into free community packs.';
    press = ask;
  } else {
    return null;
  }

  const text = (
    <>
      {icon}
      <span className="wz-continue-text">
        <strong>Request graphics</strong>
        <span className="hint" role={failure ? 'alert' : undefined}>{failure ?? hint}</span>
      </span>
    </>
  );
  return (
    <div className="wz-continue-row wz-playout" data-testid="wz-request">
      {press ? (
        <button className="wz-entry-card wz-continue-card" disabled={disabled} onClick={press} data-entry="request">
          {text}
        </button>
      ) : (
        <div className="wz-entry-card wz-continue-card wz-request-status">{text}</div>
      )}
      {(jump || (request?.state === 'ready' && again)) && (
        <span className="wz-continue-jump">
          {request?.state === 'ready' && again && <button disabled={disabled} onClick={again.run}>{again.label}</button>}
          {jump && <button disabled={disabled || busy} onClick={jump.run}>{jump.label}</button>}
        </span>
      )}
    </div>
  );
}
