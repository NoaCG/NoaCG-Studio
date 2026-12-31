import { useEffect, useRef, useState, type ReactNode } from 'react';
import BridgeUpdate from './BridgeUpdate';
import CopyPairingLink from './CopyPairingLink';
import InfoLine from './InfoLine';
import OgrafSettings from './OgrafSettings';
import RecentServers, { THIS_COMPUTER } from './RecentServers';
import {
  bridgeOffer,
  connectObs,
  connectOgraf,
  connectServer,
  forgetObs,
  loadPlayoutSettings,
  lookAtCompanion,
  pairingLinkForAnotherBrowser,
  PLAYOUT_DEFAULTS,
  playoutPairingRevision,
  rememberedServers,
  rememberObs,
  serverAddress,
  slotAddress,
  slotOf,
  testConnection,
  testVmix,
  type ObsConnection,
  type PlayoutResult,
  type VmixConnection,
} from '../control/playoutLink';
import { vmixPossible, type BridgeOffer } from '../control/bridgeOffer';
import type { RememberedServer } from '../control/playoutProtocol';
import { plural } from '../control/readiness';
import { DEFAULT_STUDIO, sameServer, sameStudio, studioOf } from '../control/studioSetup';
import { COMPANION_ADDRESS } from '../model/controlCue';

/**
 * WHAT NOACG BRIDGE FOUND, once a browser is paired (docs/BRIDGE.md §2). Nothing is asked: everything the
 * Bridge can do works without being chosen, so the page looks for the programs on this computer, says
 * which answered, and leads into NoaCG. Only an address on another computer cannot be found, so it waits
 * behind one line.
 *
 * CasparCG: the last server it connected to is tried at once - NoaCG Bridge remembers it on disk, and
 * since 0.8.0 its channels too, so a browser that forgets its storage, a second browser and another
 * account all open with the same setup. Without one, this computer is asked, and nothing is said when no
 * CasparCG is there. One found that way is shown and not remembered: found is not chosen. Every look is a question (VERSION, a status, one variable): nothing goes on air from
 * here. Put on air stays in the production.
 */
export default function BridgeConnectStep() {
  /** What was set up in this browser when the page opened. */
  const [own] = useState(loadPlayoutSettings);
  /** What the Bridge can do; null until it has said, or when it did not. */
  const [offer, setOffer] = useState<BridgeOffer | null>(null);
  const [looking, setLooking] = useState(true);
  const [vmix, setVmix] = useState<VmixConnection | null>(null);
  const [vmixBusy, setVmixBusy] = useState(false);
  const [obs, setObs] = useState<ObsConnection | null>(null);
  const [obsBusy, setObsBusy] = useState(false);
  const [obsScene, setObsScene] = useState<string>();
  const [ograf, setOgraf] = useState<string | null>(null);
  const [companion, setCompanion] = useState(false);
  const [servers, setServers] = useState<RememberedServer[]>([]);
  /** The addresses are open: pressed, or because one used before did not answer. */
  const [open, setOpen] = useState(false);
  const [host, setHost] = useState('');
  const [port, setPort] = useState(PLAYOUT_DEFAULTS.amcpPort);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<PlayoutResult | null>(null);
  const [connected, setConnected] = useState<{ server: RememberedServer; version?: string; setup: { channels: number; slot: string } | null } | null>(null);
  // Once per pairing. StrictMode runs a mount's effect twice in development, and each run would be
  // one more VERSION on the server.
  const started = useRef(false);
  /** The newest CasparCG try: an address the person pressed meanwhile is never answered by an older one. */
  const newest = useRef(0);

  /** `quiet`: nobody chose this server. It is asked and not connected, because connecting makes it the
   *  studio's server for every browser, and one that is not there is not a fault to show. This browser's
   *  settings already name it, so it works without that. */
  const connect = async (server: RememberedServer, quiet = false) => {
    const mine = ++newest.current;
    if (!quiet) {
      setHost(server.host);
      setPort(server.port);
      setBusy(true);
      setConnected(null);
    }
    setFailure(null);
    try {
      if (quiet) {
        const there = await testConnection({ ...own, host: server.host, amcpPort: server.port });
        if (mine !== newest.current || there.state === 'server') return;
        if (there.state === 'ok') {
          setConnected({ server, version: there.version, setup: null });
        } else {
          setFailure(there);
          setOpen(true);
        }
        return;
      }
      const { result, servers: remembered, studio } = await connectServer({ ...loadPlayoutSettings(), host: server.host, amcpPort: server.port });
      if (mine !== newest.current) return;
      if (remembered) setServers(remembered);
      if (result.state !== 'ok') {
        setFailure(result);
        setOpen(true);
        return;
      }
      // With a Bridge that keeps the setup, say what came with the server, so a second browser sees
      // that its channels are already there.
      const now = loadPlayoutSettings();
      const setup = studio?.keeper === 'bridge' ? { channels: now.channels.length, slot: slotAddress(slotOf(now)) } : null;
      setConnected({ server, version: result.version, setup });
    } finally {
      if (mine === newest.current) setBusy(false);
    }
  };

  // OBS on this computer connects by itself too (docs/work-specs/bridge-obs-adapter AC-2): the
  // Bridge reads its port and password from OBS's own settings, so there is nothing to type.
  // Try again is `/connect`, which also clears a disconnect made in OBS's session list.
  const connectToObs = async (press: boolean) => {
    const asked = loadPlayoutSettings();
    setObsBusy(true);
    try {
      const reply = await connectObs(asked, press);
      if (reply.info) rememberObs(asked, reply.info);
      else if (!reply.supported && !reply.result) forgetObs(asked);
      setObsScene(loadPlayoutSettings().obs?.scene);
      setObs(reply);
    } finally {
      setObsBusy(false);
    }
  };

  const connectToVmix = async (press: boolean) => {
    setVmixBusy(true);
    try {
      setVmix(await testVmix(loadPlayoutSettings(), press));
    } finally {
      setVmixBusy(false);
    }
  };

  const connectToCaspar = async () => {
    const before = newest.current;
    const list = await rememberedServers(own);
    setServers(list);
    // An address the person pressed while the list was on its way goes first.
    if (newest.current !== before) return;
    // The last server used: the Bridge's, else this browser's own once somebody has changed it. The
    // untouched default is nobody's choice.
    const chosen = own.host !== PLAYOUT_DEFAULTS.host || own.amcpPort !== PLAYOUT_DEFAULTS.amcpPort || !sameStudio(studioOf(own), DEFAULT_STUDIO);
    const last = list[0] ?? (chosen ? { host: own.host, port: own.amcpPort } : null);
    await connect(last ?? THIS_COMPUTER, !last);
  };

  /** The OGraf server set up in this browser, and Companion on this computer, as far as this Bridge can ask. */
  const connectToTheRest = async () => {
    const can = await bridgeOffer(own);
    setOffer(can);
    await Promise.all([
      own.ograf && can?.features.includes('ograf-cues')
        ? connectOgraf(own, own.ograf.baseUrl).then(({ server }) => (server ? setOgraf(server.baseUrl) : setOpen(true)))
        : undefined,
      // Its first page always has a name. A web page answering on that port is not one.
      can?.features.includes('companion')
        ? lookAtCompanion(own, COMPANION_ADDRESS, [{ page: 1, row: 0, column: 0 }]).then((it) => setCompanion('found' in it && it.found.pages.some(({ name }) => !name.includes('<'))))
        : undefined,
    ]);
  };

  const look = async (press: boolean) => {
    setLooking(true);
    try {
      await Promise.all([vmixPossible() ? connectToVmix(press) : undefined, connectToObs(press), connectToTheRest(), connectToCaspar()]);
    } finally {
      setLooking(false);
    }
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void look(false);
    // Once, whatever renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const playout = !!connected || !!obs?.info || !!vmix?.info;
  const found = playout || !!ograf || companion;
  const nothingPlays = !looking && !playout;
  /** A program that is not running is no fault: it is said, quietly, to somebody who had it here before,
   *  and only while nothing else plays. One that runs and cannot be used is always said to them, and to
   *  anybody while nothing else plays. */
  const worthSaying = (had: boolean, supported: boolean | undefined, setup?: string) =>
    setup === 'not-running' || setup === 'not-found' ? had && nothingPlays : had || (!!supported && nothingPlays);
  const obsProblem = !obs?.info && worthSaying(!!own.obs, obs?.supported, obs?.setup) ? obs?.result : undefined;
  const vmixProblem = !vmix?.info && worthSaying(!!own.vmix, vmix?.supported, vmix?.setup) ? vmix?.result : undefined;
  /** With nothing found, one button looks for everything again. */
  const again = (one: (press: boolean) => Promise<void>) => void (found ? one(true) : look(true));
  return (
    <>
      <h1 className="bridge-step" data-testid="bridge-pair-done">
        NoaCG Bridge is ready
      </h1>
      <BridgeUpdate quiet />
      {found && (
        <ul className="bridge-found" data-testid="bridge-found">
          {connected && (
            <Found name={`CasparCG${connected.version ? ` ${connected.version.split(' ')[0]}` : ''}`} testId="bridge-connected">
              {sameServer(connected.server, THIS_COMPUTER) ? 'On this computer' : `At ${serverAddress(connected.server)}`}
              {connected.setup && (
                <span data-testid="bridge-connected-setup">
                  {`. ${plural(connected.setup.channels, 'channel')}, NoaCG output on `}
                  <span className="nowrap">{connected.setup.slot}</span>
                </span>
              )}
            </Found>
          )}
          {obs?.info && (
            <Found name={`OBS ${obs.result?.version ?? ''}`.trim()} testId="bridge-obs-connected">
              On this computer
              {obsScene && !obs.info.scenes.includes(obsScene) && (
                <span className="status-bad" data-testid="bridge-obs-missing">{`. OBS has no scene “${obsScene}”. Choose one in Playout settings.`}</span>
              )}
            </Found>
          )}
          {vmix?.info && (
            <Found name={`vMix ${vmix.info.version}`} testId="bridge-vmix-connected">
              On this computer
            </Found>
          )}
          {ograf && (
            <Found name="OGraf server" testId="bridge-ograf-connected">
              {`At ${ograf.replace(/^http:\/\//, '')}`}
            </Found>
          )}
          {companion && (
            <Found name="Bitfocus Companion" testId="bridge-companion-found">
              On this computer
            </Found>
          )}
        </ul>
      )}
      {playout && <p className="hint">To put a production on air, open its <strong>Playout</strong> panel.</p>}
      {looking && !found && (
        <p className="hint" data-testid="bridge-connect-checking">
          Looking for your programs…
        </p>
      )}
      {!looking && !found && !busy && !failure && !obsProblem && !vmixProblem && (
        <p className="hint" data-testid="bridge-found-nothing">
          {obs?.supported ? 'Found no CasparCG, OBS or other playout program on this computer.' : 'Found no playout program on this computer.'}{' '}
          <button type="button" className="bridge-copy-btn" onClick={() => void look(true)} data-testid="bridge-look-again">
            Look again
          </button>
        </p>
      )}
      {vmixProblem && (
        <p className={own.vmix && vmix?.setup !== 'not-running' ? 'status-bad' : 'hint'} data-testid="bridge-vmix-problem" data-setup={vmix?.setup}>
          {vmixProblem.detail}{' '}
          <button type="button" onClick={() => again(connectToVmix)} disabled={busy || vmixBusy} data-testid="bridge-vmix-retry">
            {vmixBusy ? 'Connecting…' : 'Try again'}
          </button>
        </p>
      )}
      {obsProblem && (
        <p className={own.obs && obs?.setup !== 'not-running' && obs?.setup !== 'not-found' ? 'status-bad' : 'hint'} data-testid="bridge-obs-problem" data-setup={obs?.setup}>
          {obsProblem.detail}{' '}
          <button type="button" className="bridge-copy-btn" onClick={() => again(connectToObs)} disabled={busy || obsBusy} data-testid="bridge-obs-retry">
            {obsBusy ? 'Connecting…' : 'Try again'}
          </button>
        </p>
      )}
      {open ? (
        <div className="bridge-elsewhere">
          <InfoLine
            as="h2"
            className="bridge-step"
            label="About connecting to CasparCG"
            testId="bridge-connect-line"
            more={
              <p>
                The computer running CasparCG on your studio network, and its AMCP port (5250 unless it
                was changed). Connecting only checks that CasparCG answers: nothing goes on air. NoaCG
                Bridge remembers the server and its channels, so the next browser you pair connects by
                itself and opens with the same setup. To put a production on air, open its Playout
                panel, switch on <strong>CasparCG</strong> under NoaCG Bridge and press <strong>Publish</strong>, or{' '}
                <strong>Load</strong> if it is already published.
              </p>
            }
          >
            CasparCG server
          </InfoLine>
          <form
            className="bridge-connect-form"
            onSubmit={(e) => {
              e.preventDefault();
              void connect({ host: host.trim(), port });
            }}
          >
            <input
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder="IP address"
              aria-label="CasparCG server"
              spellCheck={false}
              data-testid="bridge-connect-host"
            />
            <input
              type="number"
              min={1}
              max={65535}
              value={port}
              onChange={(e) => setPort(Number(e.target.value) || 0)}
              aria-label="AMCP port"
              data-testid="bridge-connect-port"
            />
            <button type="submit" disabled={busy || !host.trim() || !port} data-testid="bridge-connect">
              {busy ? 'Connecting…' : 'Connect'}
            </button>
          </form>
          <RecentServers
            servers={servers}
            current={connected?.server}
            onPick={(server) => void connect(server)}
            disabled={busy}
            testId="bridge-connect-recent"
          />
          {failure && (
            <p className="status-bad" data-testid="bridge-connect-error" data-state={failure.state}>
              {failure.detail}
            </p>
          )}
          {offer?.features.includes('ograf-cues') && <OgrafSettings settings={loadPlayoutSettings()} revision={playoutPairingRevision()} wanted />}
        </div>
      ) : (
        <p className="hint bridge-elsewhere">
          Is something on another computer?{' '}
          <button type="button" className="bridge-copy-btn" onClick={() => setOpen(true)} data-testid="bridge-elsewhere">
            Enter its address
          </button>
        </p>
      )}
      <CopyPairingLink
        lead="Pairing another browser?"
        button="Copy a link for it"
        link={() => pairingLinkForAnotherBrowser(loadPlayoutSettings())}
        more={
          <p>
            Each browser pairs once, and so does each browser profile, which is how another account
            usually signs in on the same computer. A link works once, within two minutes. Pressing
            Enter in the NoaCG Bridge window makes one too.
          </p>
        }
        testId="bridge-another"
      />
      <div className="agent-consent-actions">
        <button className="primary" onClick={() => window.location.assign('/app#/home')} data-testid="bridge-pair-open">
          Open NoaCG
        </button>
      </div>
    </>
  );
}

/** One program that answered. */
function Found({ name, testId, children }: { name: string; testId: string; children: ReactNode }) {
  return (
    <li data-testid={testId}>
      <span className="status-ok" aria-hidden="true">✓</span>
      <span>
        <strong>{name}</strong>
        <span className="hint">{children}</span>
      </span>
    </li>
  );
}
