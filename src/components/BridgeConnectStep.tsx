import { useEffect, useRef, useState, type ReactNode } from 'react';
import CopyPairingLink from './CopyPairingLink';
import InfoLine from './InfoLine';
import OgrafSettings from './OgrafSettings';
import RecentServers from './RecentServers';
import {
  bridgeOffer,
  connectObs,
  connectServer,
  forgetObs,
  loadPlayoutSettings,
  pairingLinkForAnotherBrowser,
  PLAYOUT_DEFAULTS,
  playoutPairingRevision,
  rememberedServers,
  rememberObs,
  savePlayoutSettings,
  serverAddress,
  slotAddress,
  slotOf,
  testVmix,
  type ObsConnection,
  type PlayoutResult,
  type VmixConnection,
} from '../control/playoutLink';
import { deviceCues, usesOffered, vmixPossible, type BridgeOffer, type BridgeUse } from '../control/bridgeUses';
import type { RememberedServer } from '../control/playoutProtocol';
import { plural } from '../control/readiness';
import { DEFAULT_STUDIO, sameStudio, studioOf } from '../control/studioSetup';

/** One row of the list: its name, and what it is in a few words until something answers. */
const USES: Record<BridgeUse, { name: string; hint: string }> = {
  casparcg: { name: 'CasparCG', hint: 'On this computer or your studio network' },
  obs: { name: 'OBS', hint: 'On this computer' },
  vmix: { name: 'vMix', hint: 'On this computer' },
  ograf: { name: 'OGraf server', hint: 'On this computer or your studio network' },
  companion: { name: 'Bitfocus Companion', hint: 'Press its buttons from a rundown' },
  devices: { name: 'Lights and other devices', hint: 'MIDI, OSC or web requests' },
  files: { name: 'Excel or text file', hint: 'Live data from a file on this computer' },
};

/**
 * THE NEXT STEP AFTER PAIRING (issue #4616): what the person uses NoaCG with, then only that. The list
 * holds what this Bridge can do, with a mark on what answers already, and the choice is kept in this
 * browser so the next pairing just connects. It decides what is SHOWN here and nothing else: OBS, vMix
 * and the last CasparCG server are looked for whatever was chosen, and no saved system is changed by it.
 *
 * A studio that already uses CasparCG is not asked. The last server it connected to is tried at once -
 * NoaCG Bridge remembers it on disk, and since 0.8.0 its channels too, so a browser that forgets its
 * storage, a second browser and another account all open with the same setup. The address stays in its
 * box and "This computer" and every server used before stay one press away, connected or not.
 * Connecting is a VERSION call and nothing else: nothing goes on air from here. Put on air stays in the
 * production.
 */
export default function BridgeConnectStep() {
  /** What was set up in this browser when the page opened. */
  const [own] = useState(loadPlayoutSettings);
  /** What the Bridge can do; undefined until it has said, null when it did not. */
  const [offer, setOffer] = useState<BridgeOffer | null>();
  /** The saved choice. Without one the page asks, or goes on for a studio that already uses CasparCG. */
  const [choice, setChoice] = useState(own.uses);
  const [asking, setAsking] = useState(false);
  /** The rows the person pressed: a program that answers later never changes those. */
  const [pressed, setPressed] = useState<Partial<Record<BridgeUse, boolean>>>({});
  /** A server answered on this page, so its step stays while another is tried. */
  const [casparAnswered, setCasparAnswered] = useState(false);
  const [vmix, setVmix] = useState<VmixConnection | null>(null);
  const [vmixBusy, setVmixBusy] = useState(false);
  const [obs, setObs] = useState<ObsConnection | null>(null);
  const [obsBusy, setObsBusy] = useState(false);
  const [obsScene, setObsScene] = useState<string>();
  const [servers, setServers] = useState<RememberedServer[] | null>(null);
  const [host, setHost] = useState('');
  const [port, setPort] = useState(PLAYOUT_DEFAULTS.amcpPort);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<PlayoutResult | null>(null);
  const [connected, setConnected] = useState<{ server: RememberedServer; version?: string; setup: { channels: number; slot: string } | null } | null>(null);
  // Once per pairing. StrictMode runs a mount's effect twice in development, and each run would be
  // one more VERSION on the server.
  const started = useRef(false);
  // The untouched default is nobody's choice, so it is offered as nothing rather than tried.
  const ownChosen = own.host !== PLAYOUT_DEFAULTS.host || own.amcpPort !== PLAYOUT_DEFAULTS.amcpPort;

  const connect = async (server: RememberedServer) => {
    setHost(server.host);
    setPort(server.port);
    setBusy(true);
    setFailure(null);
    setConnected(null);
    try {
      const { result, servers: remembered, studio } = await connectServer({ ...loadPlayoutSettings(), host: server.host, amcpPort: server.port });
      if (remembered) setServers(remembered);
      if (result.state !== 'ok') {
        setFailure(result);
        return;
      }
      // With a Bridge that keeps the setup, say what came with the server, so a second browser sees
      // that its channels are already there.
      const now = loadPlayoutSettings();
      const setup = studio?.keeper === 'bridge' ? { channels: now.channels.length, slot: slotAddress(slotOf(now)) } : null;
      setCasparAnswered(true);
      setConnected({ server, version: result.version, setup });
    } finally {
      setBusy(false);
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

  // Everything is looked for whatever was chosen, so a choice never stops a connection a show uses.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      if (vmixPossible()) void connectToVmix(false);
      void connectToObs(false);
      const [can, list] = await Promise.all([bridgeOffer(own), rememberedServers(own)]);
      setOffer(can);
      setServers(list);
      // The last server used: the Bridge's, else this browser's own once somebody has changed it.
      const last = list[0] ?? (ownChosen ? { host: own.host, port: own.amcpPort } : null);
      if (last) await connect(last);
    })();
  }, [own, ownChosen]);

  const offered = usesOffered(offer ?? null, vmixPossible());
  const chosen = choice?.filter((use) => offered.includes(use));
  const saved = chosen?.length ? chosen : undefined;
  // A studio that already uses CasparCG is never asked: its server connects as it always has.
  const usesCaspar = !!servers?.length || ownChosen || !sameStudio(studioOf(own), DEFAULT_STUDIO);
  const answers: Partial<Record<BridgeUse, string>> = {
    ...(obs?.info ? { obs: `OBS ${obs.result?.version ?? ''}`.trim() } : {}),
    ...(vmix?.info ? { vmix: `vMix ${vmix.info.version}` } : {}),
  };
  const setUp: Partial<Record<BridgeUse, boolean>> = { obs: !!own.obs, vmix: !!own.vmix, ograf: !!own.ograf };
  const ready = offer !== undefined && servers !== null;
  const ask = asking || (ready && !saved && !usesCaspar && offered.length > 1);
  /** On the page: chosen, or without a saved choice CasparCG and what this browser had. */
  const wanted = (use: BridgeUse) => (saved ? saved.includes(use) : use === 'casparcg' || !!setUp[use]);
  /** What connected by itself is shown, chosen or not. */
  const shown = (use: BridgeUse) => !!answers[use] || (offered.includes(use) && (wanted(use) || (use === 'casparcg' && casparAnswered)));
  const marked = (use: BridgeUse) => pressed[use] ?? (saved ? saved.includes(use) : (use === 'casparcg' && usesCaspar) || !!setUp[use] || !!answers[use]);
  const picked = offered.filter(marked);

  const goOn = () => {
    // What this Bridge cannot do was not on the list, so it was not taken away either.
    const uses = [...picked, ...(choice ?? []).filter((use) => !offered.includes(use))];
    savePlayoutSettings({ uses });
    setChoice(uses);
    setAsking(false);
    setPressed({});
    // Started since the page looked, or its server switched on since.
    if (picked.includes('obs') && !obs?.info && !obsBusy) void connectToObs(true);
    if (picked.includes('vmix') && !vmix?.info && !vmixBusy) void connectToVmix(true);
  };

  if (!ready) {
    return (
      <>
        <p className="hint" data-testid="bridge-connect-checking">
          Looking for what you use…
        </p>
        <div className="agent-consent-actions">
          <button onClick={openNoacg} data-testid="bridge-pair-open">
            Open NoaCG
          </button>
        </div>
      </>
    );
  }

  if (ask) {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          goOn();
        }}
        data-testid="bridge-uses"
      >
        <h1 className="bridge-step">What do you want to use NoaCG with?</h1>
        <div className="bridge-uses">
          {offered.map((use) => (
            <label key={use} className="bridge-use">
              <input
                type="checkbox"
                checked={marked(use)}
                onChange={(e) => setPressed((was) => ({ ...was, [use]: e.target.checked }))}
                data-testid={`bridge-use-${use}`}
              />
              <span>
                <strong>{USES[use].name}</strong>
                <span className={answers[use] ? 'status-ok' : 'hint'}>{answers[use] ? `Found ${answers[use]} on this computer` : USES[use].hint}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="agent-consent-actions">
          <button type="button" onClick={openNoacg} data-testid="bridge-pair-open">
            Open NoaCG
          </button>
          <button className="primary" type="submit" disabled={!picked.length} data-testid="bridge-uses-continue">
            Continue
          </button>
        </div>
      </form>
    );
  }

  const cues = deviceCues(offer ?? null);
  return (
    <>
      {shown('casparcg') && (
        <>
      <InfoLine
        as="h1"
        className="bridge-step"
        label="About connecting to CasparCG"
        testId="bridge-connect-line"
        more={
          <p>
            The computer running CasparCG on your studio network, and its AMCP port (5250 unless it
            was changed). Connecting only checks that CasparCG answers: nothing goes on air. NoaCG
            Bridge remembers the server and its channels, so the next browser you pair connects by
            itself and opens with the same setup. To put a production on air, open its Playout
            panel, switch on <strong>CasparCG via Bridge</strong> and press <strong>Publish</strong>, or{' '}
            <strong>Load</strong> if it is already published.
          </p>
        }
      >
        {answers.vmix || answers.obs ? 'Connect a CasparCG server' : 'Enter the IP address of your CasparCG server.'}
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
        <button className={connected ? '' : 'primary'} type="submit" disabled={busy || !host.trim() || !port} data-testid="bridge-connect">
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
      {connected && (
        <p className="status-ok" data-testid="bridge-connected">
          ✓ Connected to CasparCG{connected.version ? ` ${connected.version}` : ''} at {serverAddress(connected.server)}.
          {connected.setup && (
            <span data-testid="bridge-connected-setup">
              {` ${plural(connected.setup.channels, 'channel')}, NoaCG output on `}
              <span className="nowrap">{connected.setup.slot}</span>.
            </span>
          )}
        </p>
      )}
      {connected && <Next>In a production, open <strong>Playout</strong> and switch on <strong>CasparCG via Bridge</strong>.</Next>}
      {failure && (
        <p className="status-bad" data-testid="bridge-connect-error" data-state={failure.state}>
          {failure.detail}
        </p>
      )}
        </>
      )}
      {!shown('casparcg') && <h1 className="bridge-step">Your next step</h1>}
      {shown('vmix') && !vmix && <p className="hint">Looking for vMix…</p>}
      {shown('vmix') && (vmix?.info ? (
        <Part>
          <p className="status-ok" data-testid="bridge-vmix-connected">
            ✓ Connected to vMix {vmix.info.version} on this computer.
          </p>
          <Next>In a production, open <strong>Playout</strong> and switch on <strong>vMix via Bridge</strong>.</Next>
        </Part>
      ) : vmix?.result && (
        <Part>
          <p className="status-bad" data-testid="bridge-vmix-problem">
            {vmix.result.detail}{' '}
            <button type="button" onClick={() => void connectToVmix(true)} disabled={vmixBusy} data-testid="bridge-vmix-retry">
              {vmixBusy ? 'Connecting…' : 'Try again'}
            </button>
          </p>
        </Part>
      ))}
      {shown('obs') && !obs && <p className="hint">Looking for OBS…</p>}
      {shown('obs') && (obs?.info ? (
        <Part>
          <p className="status-ok" data-testid="bridge-obs-connected">
            ✓ Connected to OBS {obs.result?.version} on this computer.
            {obsScene && !obs.info.scenes.includes(obsScene) && (
              <span className="status-bad" data-testid="bridge-obs-missing">{` OBS has no scene “${obsScene}”. Choose one in Playout settings.`}</span>
            )}
          </p>
          <Next>Publish a production, then press <strong>Put on air</strong> in its <strong>Playout</strong> panel.</Next>
        </Part>
      ) : obs?.result && (
        <Part>
          <p className="status-bad" data-testid="bridge-obs-problem" data-setup={obs.setup}>
            {obs.result.detail}{' '}
            <button type="button" onClick={() => void connectToObs(true)} disabled={obsBusy} data-testid="bridge-obs-retry">
              {obsBusy ? 'Connecting…' : 'Try again'}
            </button>
          </p>
        </Part>
      ))}
      {shown('ograf') && (
        <Part>
          <OgrafSettings settings={loadPlayoutSettings()} revision={playoutPairingRevision()} wanted />
          <Next>Once it is connected, press <strong>+ Add</strong> in a rundown and choose <strong>From OGraf server…</strong></Next>
        </Part>
      )}
      {shown('companion') && (
        <Part name="Bitfocus Companion">
          <Next>Press <strong>+ Add</strong> in a rundown and choose <strong>Companion cue</strong>. It asks for Companion’s address.</Next>
        </Part>
      )}
      {shown('devices') && (
        <Part name="Lights and other devices">
          <Next>Press <strong>+ Add</strong> in a rundown and choose {cues.map((cue, i) => (
            <span key={cue}>{i === 0 ? '' : i === cues.length - 1 ? ' or ' : ', '}<strong>{cue} cue</strong></span>
          ))}.</Next>
        </Part>
      )}
      {shown('files') && (
        <Part name="Excel or text file">
          <Next>Select a graphic’s cue in a rundown, press <strong>Connect data…</strong> and choose <strong>Local file…</strong></Next>
        </Part>
      )}
      {offered.length > 1 && (
        <p className="hint bridge-uses-change">
          Using something else too?{' '}
          <button type="button" className="bridge-copy-btn" onClick={() => setAsking(true)} data-testid="bridge-uses-change">
            Choose what to connect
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
        <button className={connected || Object.keys(answers).length || !shown('casparcg') ? 'primary' : ''} onClick={openNoacg} data-testid="bridge-pair-open">
          Open NoaCG
        </button>
      </div>
    </>
  );
}

const openNoacg = () => window.location.assign('/app#/home');

/** One chosen system: what it came to, and the next step in NoaCG. */
function Part({ name, children }: { name?: string; children: ReactNode }) {
  return (
    <div className="bridge-part">
      {name && <p className="bridge-part-name">{name}</p>}
      {children}
    </div>
  );
}

function Next({ children }: { children: ReactNode }) {
  return <p className="hint">{children}</p>;
}
