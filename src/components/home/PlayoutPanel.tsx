import { useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import { MAX_EXPECTED_OUTPUTS, TONE_DOT, type OutputLine, type ReadyTone } from '../../control/readiness';
import type { StatusCheck } from '../../control/playoutStatus';
import { actObs, bridgePaired, obsSourceName, readObsScene, type ObsSceneReading, type PlayoutResult, type PlayoutSettings } from '../../control/playoutLink';
import { observeVmixOutput, readVmixOutput, sameVmixOutputSetup, type VmixManualOutputCommand, type VmixOutputReading, type VmixReplace } from '../../control/vmixSetup';
import { DOWNLOADS_BRIDGE_URL } from '../../downloads/links';
import { obsWords, type SceneRow } from '../../control/obsSceneRows';
import { NO_SCENES_YET } from './ObsScenesSettings';

/**
 * THE PLAYOUT PANEL'S SECTIONS (docs/work-specs/playout-workflow-simplification AC-3), opened from
 * the header's one status: the reporting outputs, the browser source, and the Bridge switches with
 * the selected adapter's controls and Playout settings. Labels, states and actions only; a longer reason sits
 * in a row's tooltip, and only real errors are spelled out. Read-only with respect to the page:
 * everything is drawn from props and every press calls back.
 */

/** A state's dot, in its tone's colour: the panel's rows and its status line. */
export function Dot({ tone }: { tone: ReadyTone }) {
  return (
    <span className={`pd-pp-dot pd-pp-dot--${tone}`} aria-hidden="true">
      {TONE_DOT[tone]}
    </span>
  );
}

function Section({ title, testId, aside, children }: { title?: string; testId: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="pd-pp-section" data-testid={testId}>
      {(title || aside) && (
        <div className="pd-pp-head">
          {title && <h3 className="pd-pp-title">{title}</h3>}
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

/** The checks that say what went wrong and live in no row of their own: a Take that reached no
 *  output, server files, cue settings, a failed publish. */
export function PanelProblems({ checks }: { checks: readonly (Pick<StatusCheck, 'tone' | 'label' | 'advice'> & { key: string })[] }) {
  if (checks.length === 0) return null;
  return (
    <ul className="pd-pp-problems" data-testid="playout-panel-problems">
      {checks.map((c) => (
        <li key={c.key} className={`pd-pp-problem pd-pp-problem--${c.tone}`} data-testid={`status-check-${c.key}`} data-tone={c.tone}>
          <Dot tone={c.tone} />
          <span>
            {c.label}
            {c.advice && <span className="pd-pp-advice">{c.advice}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** One row per output as it reports, its state in the plan's words; the longer account in the
 *  tooltip. A gone output can be dismissed. "Check now" asks every output again. */
export function RendererRows({
  outputs,
  onDismiss,
  onCheck,
  waiting = false,
  checking,
  checked,
  paths = {},
  unwatched = 0,
  emptyText,
}: {
  outputs: readonly OutputLine[];
  onDismiss: (id: string) => void;
  onCheck?: () => void;
  checking: boolean;
  /** Check now waits for something else first (new graphics being added). */
  waiting?: boolean;
  /** "Checked 14:02": when the last check finished. */
  checked?: string;
  /** Each output's command path from the last check ("110 ms", "Commands late"), by output id. */
  paths?: Record<string, { text: string; tone: ReadyTone }>;
  /** Outputs present that the remembered list has no room for (obs-scenes OS3 M9). */
  unwatched?: number;
  /** What the empty list says instead of "None yet" (every output is an OBS scene row). */
  emptyText?: string;
}) {
  return (
    <Section
      title="Outputs"
      testId="playout-panel-outputs"
      aside={
        <span className="pd-pp-head-aside">
          {checked && !checking && (
            <span className="pd-pp-state" data-testid="playout-checked">
              {checked}
            </span>
          )}
          {onCheck && (
            <button type="button" className="pd-pp-link" onClick={onCheck} disabled={checking || waiting} title={waiting ? 'Waits while new graphics are added to the outputs' : undefined} data-testid="playout-check-now">
              {checking ? 'Checking…' : 'Check now'}
            </button>
          )}
        </span>
      }
    >
      {outputs.length === 0 ? (
        <div className="pd-pp-row pd-pp-row--quiet" data-testid="playout-no-outputs">
          <Dot tone="idle" />
          <span className="pd-pp-name">{emptyText ?? 'None yet'}</span>
        </div>
      ) : (
        outputs.map((line) => (
          <div
            key={line.id}
            className={`pd-pp-row pd-pp-row--${line.tone}`}
            data-testid="ready-output"
            data-tone={line.tone}
            title={line.detail.join('\n')}
          >
            <Dot tone={line.tone} />
            <span className="pd-pp-name">{line.name}</span>
            <span className="pd-pp-state" data-testid="ready-state">
              {line.gone ? (line.tone === 'bad' ? 'Lost' : 'Reconnecting…') : line.state}
            </span>
            {paths[line.id] && !line.gone && (
              <span className={`pd-pp-state pd-pp-path pd-pp-path--${paths[line.id].tone}`} data-testid="ready-path" title="Command path, from the last check">
                {paths[line.id].text}
              </span>
            )}
            {line.gone && (
              <button type="button" className="pd-pp-icon" aria-label={`Dismiss ${line.name}`} title="Dismiss" onClick={() => onDismiss(line.id)} data-testid="ready-forget">
                ✕
              </button>
            )}
          </div>
        ))
      )}
      {unwatched > 0 && (
        <p className="pd-pp-advice" data-testid="playout-too-many-outputs">
          More than {MAX_EXPECTED_OUTPUTS} outputs: NoaCG watches {MAX_EXPECTED_OUTPUTS}, so {unwatched === 1 ? 'one more' : `${unwatched} more`} going away would not be reported. Forget an output you no longer use.
        </p>
      )}
    </Section>
  );
}

/** One row per OBS scene under its switch (obs-scenes OS3 M2 to M5): the load state, where OBS has
 *  the source, and the walk-through's tick. The longer account sits in the row's tooltip. */
export function ObsSceneRows({ rows, onDismiss }: { rows: readonly SceneRow[]; onDismiss: (row: SceneRow) => void }) {
  if (rows.length === 0) {
    return (
      <div className="pd-pp-row pd-pp-row--quiet" data-testid="obs-scene-none">
        <Dot tone="idle" />
        <span className="pd-pp-name">{NO_SCENES_YET}</span>
      </div>
    );
  }
  return (
    <>
      {rows.map((row) => (
        <div
          key={row.id}
          className={`pd-pp-row pd-pp-row--${row.tone}`}
          data-testid="obs-scene-row"
          data-scene={row.id}
          data-tone={row.tone}
          title={row.detail.join('\n')}
        >
          <Dot tone={row.tone} />
          <span className="pd-pp-name">{row.name}</span>
          <span className="pd-pp-state" data-testid="obs-scene-state">{row.state}</span>
          {row.obs && <span className="pd-pp-state" data-testid="obs-scene-obs">{obsWords(row.obs)}</span>}
          {row.lost && (
            <button type="button" className="pd-pp-icon" aria-label={`Dismiss ${row.name}`} title="Dismiss" onClick={() => onDismiss(row)} data-testid="obs-scene-forget">
              ✕
            </button>
          )}
          <span className="pd-pp-advice pd-pp-advice--row" data-testid="obs-scene-seen">
            {row.seen.length > 0 ? `Seen in OBS scene ${row.seen.map((n) => `“${n}”`).join(', ')}` : 'Not yet seen'}
          </span>
        </div>
      ))}
    </>
  );
}

/** The live output as a URL and as a template file: the same output in two forms. */
export function BrowserSourceRow({
  url,
  copied,
  onCopy,
  onTemplate,
}: {
  url: string | null;
  copied: boolean;
  onCopy: () => void;
  onTemplate: () => void;
}) {
  return (
    <Section title="Browser source" testId="playout-panel-browser">
      <div className="pd-pp-url-row">
        <code className="pd-pp-url" data-testid="output-url">{url ?? 'Available after publishing'}</code>
        <button type="button" onClick={onCopy} disabled={!url} data-testid="copy-output-url">
          {copied ? 'Link copied' : 'Copy'}
        </button>
        <button
          type="button"
          onClick={onTemplate}
          disabled={!url}
          title="The same output as an HTML template file, for a playout system that loads files instead of links"
          data-testid="download-output-embed"
        >
          Template file
        </button>
      </div>
    </Section>
  );
}

function BridgeSwitch({ label, testId, on, locked, onToggle }: {
  label: string;
  testId: string;
  on: boolean;
  locked?: boolean;
  onToggle: (on: boolean) => void;
}) {
  return (
    <label className="pd-pp-switch-row">
      <span className="pd-pp-switch-label">{label}</span>
      <input
        type="checkbox"
        role="switch"
        className="pd-pp-switch"
        checked={on}
        disabled={locked}
        onChange={event => onToggle(event.target.checked)}
        data-testid={testId}
      />
    </label>
  );
}

export function BridgeSection({ vmixOn, casparOn, obsScenesOn, obsScenesLoaded = 0, locked, onVmix, onCaspar, onObsScenes, onSettings, children }: {
  vmixOn: boolean;
  casparOn: boolean;
  /** The OBS scenes switch (docs/work-specs/obs-scenes/spec.md D1): folders may be OBS scenes. */
  obsScenesOn: boolean;
  /** How many OBS scenes have a link loaded now; null when this page cannot know (OS3 M8). */
  obsScenesLoaded?: number | null;
  locked?: boolean;
  onVmix: (on: boolean) => void;
  onCaspar: (on: boolean) => void;
  onObsScenes: (on: boolean) => void;
  onSettings: () => void;
  children: ReactNode;
}) {
  // Switching OBS scenes off empties every scene link at the next publish, so with links loaded (or
  // when this page cannot see) it asks first (#2454).
  const [askOff, setAskOff] = useState(false);
  const toggleObsScenes = (on: boolean) => {
    if (!on && obsScenesLoaded !== 0) setAskOff(true);
    else {
      setAskOff(false);
      onObsScenes(on);
    }
  };
  return (
    <Section testId="playout-panel-bridge">
      <div className="pd-pp-switches">
        <BridgeSwitch label="vMix via Bridge" testId="vmix-switch" on={vmixOn} locked={locked} onToggle={onVmix} />
        <BridgeSwitch label="CasparCG via Bridge" testId="caspar-switch" on={casparOn} locked={locked} onToggle={onCaspar} />
        <BridgeSwitch label="OBS scenes" testId="obs-scenes-switch" on={obsScenesOn && !askOff} locked={locked} onToggle={toggleObsScenes} />
      </div>
      {obsScenesOn && askOff && (
        <div className="pd-pp-confirm" role="alertdialog" aria-label="Switch OBS scenes off" data-testid="obs-scenes-off-ask">
          <span>
            {obsScenesLoaded == null
              ? 'Switch OBS scenes off? NoaCG cannot see right now whether scene links are loaded. Every scene link goes empty at the next publish.'
              : `Switch OBS scenes off? ${obsScenesLoaded === 1 ? '1 OBS scene goes' : `${obsScenesLoaded} OBS scenes go`} empty at the next publish.`}
          </span>
          <button type="button" className="pd-pp-link" onClick={() => setAskOff(false)} data-testid="obs-scenes-off-cancel">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              setAskOff(false);
              onObsScenes(false);
            }}
            data-testid="obs-scenes-off-confirm"
          >
            Switch off
          </button>
        </div>
      )}
      {children}
      {/* Always available because Playout settings also holds the rundown colours (D9). */}
      <div className="pd-pp-actions">
        <button type="button" onClick={onSettings} data-testid="panel-playout-settings">
          Playout settings…
        </button>
      </div>
    </Section>
  );
}

export interface CasparFacts {
  /** The switch. */
  on: boolean;
  /** Nobody may change it now (account editing paused). */
  locked?: boolean;
  /** The Bridge as last heard: state words, tone, and the host it reaches. */
  bridge: { tone: ReadyTone; text: string; detail?: string; host?: string } | null;
  /** Bridge pairing is not set up in this browser. */
  unpaired: boolean;
  /** The NoaCG output's slot, once published and read. */
  slot: { where: string; tone: ReadyTone; text: string; detail?: string; canLoad: boolean; canUnload: boolean } | null;
  /** Another production is on the slot and Load waits for a decision. */
  replaceAsk: { where: string } | null;
  busy: boolean;
}

/** The CasparCG Bridge, output slot and replacement confirmation. */
export function CasparRows({
  facts,
  onLoad,
  onUnload,
  onReplace,
  onCancelReplace,
  onPair,
}: {
  facts: CasparFacts;
  onLoad: () => void;
  onUnload: () => void;
  onReplace: () => void;
  onCancelReplace: () => void;
  onPair: () => void;
}) {
  const { on, bridge, slot, replaceAsk } = facts;
  return (
    <>
      {on && facts.unpaired && (
        <div className="pd-pp-row" data-testid="caspar-bridge">
          <Dot tone="idle" />
          <span className="pd-pp-name">NoaCG Bridge</span>
          <a className="pd-pp-button-link" href={DOWNLOADS_BRIDGE_URL} target="_blank" rel="noopener" data-testid="bridge-download">
            Download
          </a>
          <button type="button" onClick={onPair} data-testid="bridge-pair">
            Pair
          </button>
        </div>
      )}
      {on && !facts.unpaired && bridge && (
        <div className={`pd-pp-row pd-pp-row--${bridge.tone}`} data-testid="caspar-bridge" data-tone={bridge.tone}>
          <Dot tone={bridge.tone} />
          <span className="pd-pp-name">{bridge.text}</span>
          {bridge.host && <span className="pd-pp-state">{bridge.host}</span>}
          {bridge.detail && <span className="pd-pp-advice pd-pp-advice--row">{bridge.detail}</span>}
        </div>
      )}
      {on && slot && (
        <div className={`pd-pp-row pd-pp-row--${slot.tone}`} data-testid="caspar-slot" data-tone={slot.tone}>
          <Dot tone={slot.tone} />
          <span className="pd-pp-name">Output slot {slot.where}</span>
          <span className="pd-pp-state">{slot.text}</span>
          {slot.canLoad && (
            <button type="button" onClick={onLoad} disabled={facts.busy} data-testid="caspar-put-on-air">
              Load
            </button>
          )}
          {slot.canUnload && (
            <button type="button" onClick={onUnload} disabled={facts.busy} data-testid="caspar-take-off-air">
              Unload
            </button>
          )}
          {slot.detail && <span className="pd-pp-advice pd-pp-advice--row">{slot.detail}</span>}
        </div>
      )}
      {on && replaceAsk && (
        <div className="pd-pp-confirm" role="alertdialog" aria-label="Replace the production on the slot" data-testid="caspar-replace">
          <span>Replace the other production on {replaceAsk.where}?</span>
          <button type="button" className="pd-pp-link" onClick={onCancelReplace} data-testid="caspar-replace-cancel">
            Cancel
          </button>
          <button type="button" onClick={onReplace} data-testid="caspar-replace-confirm">
            Replace
          </button>
        </div>
      )}
    </>
  );
}

/** What is due, all of it: the header carries only the first. */
export function DueActions({ children }: { children: ReactNode }) {
  return (
    <Section testId="playout-panel-actions">
      <div className="pd-pp-actions">{children}</div>
    </Section>
  );
}

/** The overlay row reads the Bridge while this panel is open. Its poll updates only this section. */
export function VmixRows({
  on, settings, url, busy, replace, onPair, onAction, onCancelReplace,
}: {
  on: boolean;
  settings: PlayoutSettings;
  url: string | null;
  busy: boolean;
  replace?: VmixReplace;
  onPair: () => void;
  onAction: (command: VmixManualOutputCommand) => void;
  onCancelReplace: () => void;
}) {
  const paired = bridgePaired(settings);
  const { agentUrl, agentToken } = settings;
  const configuredOverlay = settings.vmix?.overlay;
  const [observed, setObserved] = useState<{ settings: PlayoutSettings; url: string | null; reading: VmixOutputReading }>();
  // Each poll and its result use the same snapshot until this effect restarts.
  const startObservation = useEffectEvent(() =>
    observeVmixOutput(() => readVmixOutput(settings, url), reading => setObserved({ settings, url, reading })));
  useEffect(() => {
    if (!on || !paired || busy) return;
    return startObservation();
  }, [on, paired, busy, agentUrl, agentToken, configuredOverlay, url]);
  const setup = { settings, url };
  const currentObservation = !busy && observed && sameVmixOutputSetup(observed, setup) ? observed : undefined;
  const reading = currentObservation?.reading;
  const connection = reading?.connection;
  const update = connection && !connection.keyed && (connection.supported || !connection.result || connection.result.state === 'outdated');
  const status = connection?.info ? `vMix ${connection.info.version}` : 'NoaCG Bridge';
  const loadProblem = reading?.loadProblem;
  const problem = update ? undefined : loadProblem ?? reading?.detail ?? (connection?.result?.state === 'ok' ? undefined : connection?.result?.detail);
  const row = reading?.overlay;
  const displayed = row && currentObservation?.url ? {
    settings: { agentUrl: currentObservation.settings.agentUrl, agentToken: currentObservation.settings.agentToken },
    url: currentObservation.url,
    overlay: row.overlay,
  } : undefined;
  const activeReplace = !loadProblem && row && !row.ownsOutput && replace?.overlay === row.overlay &&
    replace.input.key === row.input?.key && sameVmixOutputSetup(replace.choice, setup) ? replace : undefined;
  const matched = row?.ownsOutput ? row.input : undefined;
  const tone = loadProblem && !matched ? 'bad' : row?.input ? 'warn' : 'idle';
  return (
    <>
      {on && (
        <div className="pd-pp-row" data-testid="vmix-bridge">
          <Dot tone={problem ? 'bad' : update ? 'warn' : connection?.info ? 'ok' : 'idle'} />
          <span className="pd-pp-name">{status}</span>
          {!paired || update ? (
            <a className="pd-pp-button-link" href={DOWNLOADS_BRIDGE_URL} target="_blank" rel="noopener" data-testid="vmix-bridge-download">
              {update ? 'Update' : 'Download'}
            </a>
          ) : null}
          {!paired && <button type="button" onClick={onPair}>Pair</button>}
          {problem && <span className="pd-pp-advice pd-pp-advice--row">{problem}</span>}
        </div>
      )}
      {on && row && displayed && (
        <div className={`pd-pp-row pd-pp-row--${tone}`} data-testid="vmix-output" data-tone={tone}>
          <Dot tone={tone} />
          <span className="pd-pp-name">Output on Overlay {row.overlay}</span>
          <span className="pd-pp-state">{matched ? 'Source unverified' : row.input?.title ?? 'Off'}</span>
          {matched ? (
            <button type="button" onClick={() => onAction({ verb: 'out', observed: displayed, inputKey: matched.key })} data-testid="vmix-unload">Unload</button>
          ) : (
            <button type="button" onClick={() => onAction({ verb: 'take', observed: displayed })} disabled={!!activeReplace || !!loadProblem} data-testid="vmix-load">Load</button>
          )}
        </div>
      )}
      {on && displayed && activeReplace && (
        <div className="pd-pp-confirm" role="alertdialog" aria-label="Replace the input on the overlay" data-testid="vmix-replace">
          <span>Replace “{activeReplace.input.title}” on Overlay {activeReplace.overlay}?</span>
          <button type="button" className="pd-pp-link" onClick={onCancelReplace}>Cancel</button>
          <button type="button" onClick={() => onAction({ verb: 'take', observed: displayed, confirmed: activeReplace })}>Replace</button>
        </div>
      )}
    </>
  );
}

/** How often the OBS row reads its scene while the panel is open. */
const OBS_READ_MS = 3000;

/**
 * THE PRODUCTION OUTPUT IN OBS (docs/work-specs/bridge-obs-adapter, Setup step 4), beside the vMix
 * and CasparCG rows: one row for the browser source in the scene Playout settings names, with Put
 * on air (the source is made or reused and shown) and Take off (hidden). Shown once OBS is set up
 * (`settings.obs`). It reads the scene while the panel is open; "On air" needs the source shown,
 * with this production's output, in the scene on program.
 */
export function ObsRows({ settings, url, outputSlug }: { settings: PlayoutSettings; url: string | null; outputSlug: string | null }) {
  const scene = settings.obs?.scene;
  const source = scene && outputSlug ? obsSourceName(settings, outputSlug) : null;
  const paired = bridgePaired(settings);
  const { agentUrl, agentToken } = settings;
  const key = JSON.stringify([agentUrl, agentToken, scene, source, url]);
  const [read, setRead] = useState<{ key: string; at: number; result: PlayoutResult; reading?: ObsSceneReading }>();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ key: string; at: number; result: PlayoutResult }>();
  const [tick, setTick] = useState(0);
  const readNow = useEffectEvent(() => (scene && source ? readObsScene(settings, scene, source) : null));
  useEffect(() => {
    if (!paired || !scene || !source || busy) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      const reply = await readNow();
      if (!alive || !reply) return;
      setRead({ key, at: Date.now(), ...reply });
      timer = setTimeout(() => void run(), OBS_READ_MS);
    };
    void run();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [paired, scene, source, busy, key, tick]);
  if (!paired || !scene) return null;
  const current = read?.key === key ? read : undefined;
  const slot = current?.reading?.slot;
  const ours = !!slot && !!url && slot.page === url;
  const shown = ours && slot.shown;
  const onAir = shown && !!current?.reading?.onProgram;
  const state = !current ? '…' : current.result.state !== 'ok' ? 'Not answering' : !slot ? 'Off' : !ours ? 'Another page' : !slot.shown ? 'Off' : onAir ? 'On air' : 'Scene not on program';
  // A refused press stays said until the next one. An unanswered one is said only until a reading
  // after it shows what OBS has.
  const unanswered = sent?.result.uncertain && current && current.result.state === 'ok' && (read?.at ?? 0) > sent.at;
  const problem = (sent?.key === key && sent.result.state !== 'ok' && !unanswered ? sent.result.detail : undefined) ??
    (current && current.result.state !== 'ok' ? current.result.detail : undefined);
  const tone: ReadyTone = problem ? 'bad' : onAir ? 'ok' : shown || (slot && !ours) ? 'warn' : 'idle';
  const press = async (verb: 'take' | 'out') => {
    if (!url || !source) return;
    setBusy(true);
    try {
      const result = await actObs(settings, { adapter: 'obs', scene, source }, verb, url);
      setSent({ key, at: Date.now(), result });
    } finally {
      setBusy(false);
      setTick(n => n + 1);
    }
  };
  return (
    <div className={`pd-pp-row pd-pp-row--${tone}`} data-testid="obs-output" data-tone={tone} title={source ? `“${source}” in “${scene}”` : undefined}>
      <Dot tone={tone} />
      <span className="pd-pp-name">OBS · {scene}</span>
      <span className="pd-pp-state" data-testid="obs-output-state">{url ? state : 'Available after publishing'}</span>
      {shown ? (
        <button type="button" onClick={() => void press('out')} disabled={busy} data-testid="obs-take-off">Take off</button>
      ) : (
        <button type="button" onClick={() => void press('take')} disabled={busy || !url || !source} data-testid="obs-put-on-air">Put on air</button>
      )}
      {problem && <span className="pd-pp-advice pd-pp-advice--row" data-testid="obs-output-problem">{problem}</span>}
    </div>
  );
}
