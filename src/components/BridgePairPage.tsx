import { useEffect, useMemo, useState } from 'react';
import BrandLogo from './BrandLogo';
import { windowRefusal } from './BridgeWindow';
import CopyPairingLink from './CopyPairingLink';
import InfoLine from './InfoLine';
import BridgeConnectStep from './BridgeConnectStep';
import { bridgeWindowAt } from '../control/bridgeWindow';
import { isFirefox, isSafari, localNetworkGateApplies, localNetworkPermission, pairBridge, parseBridgePair, type PlayoutResult } from '../control/playoutLink';

/**
 * The BRIDGE PAIRING page: `<app-url>?bridge=<port>&code=<code>` (docs/BRIDGE.md §2). NoaCG
 * Bridge printed and opened this link on the operator's own machine; the code is one-time and
 * lives two minutes. One click exchanges it, over loopback, for the token this browser will use
 * from now on, and the token is remembered device-level with the rest of Settings -> Playout.
 * The token never travels in a URL.
 *
 * A query route rendered INSTEAD of the studio, like `?agent=`: it is a question, not a surface.
 * It needs no account and no backend - an offline studio pairs the same way. The click is
 * deliberate rather than automatic: on the hosted studio it is what makes the browser show its
 * local-network permission prompt, and a page that explains the prompt first is the whole point.
 *
 * SAYS ONLY WHAT IS NEEDED (docs/work-specs/studio-day-playout D8): one line per step with the rest
 * behind an info button, and on both steps a plain way to pair ANOTHER browser, which is a link
 * copied into it. Nothing here guesses which browser is the operator's.
 */
export default function BridgePairPage({ params }: { params: URLSearchParams }) {
  const request = useMemo(() => parseBridgePair(params), [params]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PlayoutResult | null>(null);
  const gated = request ? localNetworkGateApplies(window.location.origin, `http://127.0.0.1:${request.port}`) : false;
  // Safari reaches no program on this computer from a secure page and has nothing to allow
  // (docs/BRIDGE.md §1b), unless this Safari knows the permission. It goes through the Bridge's small
  // window, which the press opens; a Bridge without one is said before a press.
  const [permission, setPermission] = useState<PermissionState | 'unknown'>('unknown');
  useEffect(() => void localNetworkPermission().then(setPermission), []);
  const walled = gated && window.location.protocol === 'https:' && permission === 'unknown' && isSafari();
  const cannotPair = walled && !request?.window;

  const connect = async () => {
    if (!request) return;
    setBusy(true);
    setResult(null);
    try {
      if (walled) {
        // First in the press, or Safari blocks it.
        const opened = await bridgeWindowAt(`http://127.0.0.1:${request.port}`).open();
        if (opened !== 'ready') return setResult({ state: 'permission', detail: windowRefusal(opened) });
      }
      setResult(await pairBridge(request));
    } finally {
      setBusy(false);
    }
  };

  if (!request) {
    return (
      <Frame>
        <h1>This is not a valid NoaCG Bridge link</h1>
        <p className="hint" data-testid="bridge-pair-invalid">
          The link is missing the port or the pairing code the Bridge prints. Nothing was changed.
          Start NoaCG Bridge again and let it open the page itself.
        </p>
      </Frame>
    );
  }

  if (result?.state === 'ok') {
    return (
      <Frame>
        <BridgeConnectStep />
      </Frame>
    );
  }

  if (cannotPair) {
    return (
      <Frame>
        <h1>Safari cannot connect to NoaCG Bridge</h1>
        <p className="hint" data-testid="bridge-pair-safari">
          Open this link in Chrome, Edge or Firefox on this computer. It works once, within two minutes.
        </p>
        <CopyPairingLink lead="" button="Copy this link" link={async () => window.location.href} testId="bridge-pair-copy" />
        <div className="agent-consent-actions">
          <button onClick={() => window.location.assign('/app#/home')}>Not now</button>
        </div>
      </Frame>
    );
  }

  return (
    <Frame>
      <h1>Pair this browser with NoaCG Bridge</h1>
      <InfoLine
        label="About pairing"
        testId="bridge-pair-line"
        more={
          <>
            <p>
              NoaCG Bridge runs on this computer at <code>127.0.0.1:{request.port}</code>. Pairing lets
              this browser send playout commands through it, to vMix and OBS on this computer and to
              equipment on your studio network. This link works once, within two minutes.
            </p>
            {gated && isFirefox() && (
              <p data-testid="bridge-pair-permission-note">
                If Firefox asks again later, on another tab or another day, it is set to forget site
                permissions. The{' '}
                <a href="/tools#browsers" target="_blank" rel="noopener">
                  browser notes
                </a>{' '}
                name the one setting that stops that.
              </p>
            )}
          </>
        }
      >
        {!gated
          ? 'Press Pair to let this browser use NoaCG Bridge.'
          : walled
            ? 'Press Pair. Safari opens a small window to NoaCG Bridge. Leave it open.'
          : isFirefox()
            ? 'Press Pair, then answer Allow when Firefox asks to access other apps and services on this device.'
            : 'Press Pair, then answer Allow when the browser asks about your local network.'}
      </InfoLine>
      <CopyPairingLink
        lead="Not the browser you use?"
        button="Copy this link"
        link={async () => window.location.href}
        testId="bridge-pair-copy"
      />
      {result && (
        <p className="status-bad" data-testid="bridge-pair-error" data-state={result.state}>
          {result.detail}
        </p>
      )}
      <div className="agent-consent-actions">
        <button onClick={() => window.location.assign('/app#/home')}>Not now</button>
        <button className="primary" onClick={() => void connect()} disabled={busy} data-testid="bridge-pair-connect">
          {busy ? 'Pairing…' : 'Pair this browser'}
        </button>
      </div>
    </Frame>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="agent-consent-page" data-testid="bridge-pair">
      <div className="agent-consent-card">
        <div className="agent-consent-brand">
          <BrandLogo />
        </div>
        {children}
      </div>
    </div>
  );
}
