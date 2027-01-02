import { useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import { MAX_EXPECTED_OUTPUTS, TONE_DOT, type OutputLine, type ReadyTone } from '../../control/readiness';
import type { StatusCheck } from '../../control/playoutStatus';
import { bridgePaired, loadPlayoutSettings, obsOutputIo, obsSourceName, type PlayoutSettings } from '../../control/playoutLink';
import { createObsOutput, obsOutputsSeen, obsOutputView, type ObsOutput, type ObsOutputState, type OutputsHeard } from '../../control/obsOutput';
import { storePart } from '../../control/storePart';
import { useStorePart } from './useStorePart';
import BridgeWindow from '../BridgeWindow';
import { observeVmixOutput, readVmixOutput, sameVmixOutputSetup, type VmixManualOutputCommand, type VmixOutputReading, type VmixReplace } from '../../control/vmixSetup';
import { DOWNLOADS_BRIDGE_URL } from '../../downloads/links';
import { obsWords, type SceneRow } from '../../control/obsSceneRows';
import { NO_SCENES_YET, OBS_SCENES_GUIDE_URL } from './ObsScenesSettings';
import { OutputLinkRow } from './OutputLinkRow';
import InfoTip from './InfoTip';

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

function Section({ title, testId, aside, info, className, children }: {
  title?: string;
  testId: string;
  aside?: ReactNode;
  /** A small (i) right after the title. */
  info?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`pd-pp-section${className ? ` ${className}` : ''}`} data-testid={testId}>
      {(title || aside) && (
        <div className="pd-pp-head">
          {title && <h3 className="pd-pp-title">{title}</h3>}
          {info}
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
  /** Each output's command path from the last check ("Commands reach it", "Commands late"), by output id. */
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
            {paths[line.id] && !line.gone && !line.retired && (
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
 *  the source, and the walk-through's tick. The longer account sits in the row's tooltip. Each
 *  copies its own link, and the Live dock's link and the multiview's have rows under them
 *  (obs-scene-operations AC-10). */
export function ObsSceneRows({ rows, onDismiss, copied, onCopy, onCopyDock, multiview, operate, onCopyMultiview }: {
  rows: readonly SceneRow[];
  onDismiss: (row: SceneRow) => void;
  /** What was copied last (`scene:<id>`, `dock`). */
  copied: string | null;
  /** Copy a scene's link; null before the first publish. */
  onCopy: ((row: SceneRow) => void) | null;
  onCopyDock: () => void;
  /** The multiview tab's address, opened from its row. */
  multiview: string;
  /** Operate's address. */
  operate: string;
  onCopyMultiview: () => void;
}) {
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
          <button
            type="button"
            className="pd-pp-link"
            disabled={!onCopy}
            title={onCopy ? `Copy the link of ${row.name}` : 'Available after publishing'}
            onClick={() => onCopy?.(row)}
            data-testid="obs-scene-copy"
          >
            {copied === `scene:${row.id}` ? 'Copied' : 'Copy link'}
          </button>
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
      <div className="pd-pp-row pd-pp-row--quiet" data-testid="obs-dock-row">
        <Dot tone="idle" />
        <span className="pd-pp-name">Live dock</span>
        <button type="button" className="pd-pp-link" title="OBS: Docks, Custom Browser Docks" onClick={onCopyDock} data-testid="obs-dock-copy">
          {copied === 'dock' ? 'Copied' : 'Copy'}
        </button>
      </div>
      <div className="pd-pp-row pd-pp-row--quiet" data-testid="obs-multiview-row">
        <Dot tone="idle" />
        <span className="pd-pp-name">Multiview</span>
        <a className="pd-pp-link" href={operate} target="_blank" rel="noopener" title="Every scene with Take and Out, in a tab of its own" data-testid="obs-operate-open">
          Operate
        </a>
        <a className="pd-pp-link" href={multiview} target="_blank" rel="noopener" title="Every scene in a tab of its own, view only" data-testid="obs-multiview-open">
          Watch
        </a>
        <button type="button" className="pd-pp-link" onClick={onCopyMultiview} data-testid="obs-multiview-copy">
          {copied === 'multiview' ? 'Copied' : 'Copy Watch link'}
        </button>
      </div>
    </>
  );
}

function StepsToggle({ open, onToggle, testId }: { open: boolean; onToggle: () => void; testId: string }) {
  return (
    <button type="button" className="pd-pp-link" aria-expanded={open} onClick={onToggle} data-testid={testId}>
      {open ? 'Steps for OBS ▾' : 'Steps for OBS ▸'}
    </button>
  );
}

/**
 * The live output's row in the panel: the whole production's link, which in OBS is ONE overlay above
 * every scene (docs/work-specs/obs-overlay-default/spec.md D1, D2, AC-1). Its steps open from one
 * quiet control on the heading's line, so the folded panel is no taller than the bare row; the Live
 * dock gives Take and Out inside OBS (AC-8).
 */
export function BrowserSourceRow({ dockCopied, onCopyDock, stepsOpen = false, ...link }: {
  url: string | null;
  copied: boolean;
  onCopy: () => void;
  onTemplate: () => void;
  dockCopied: boolean;
  onCopyDock: () => void;
  /** The steps for OBS stand open at first. */
  stepsOpen?: boolean;
}) {
  const [steps, setSteps] = useState(stepsOpen);
  return (
    <Section
      title="Browser source"
      testId="playout-panel-browser"
      aside={<StepsToggle open={steps} onToggle={() => setSteps((open) => !open)} testId="obs-overlay-toggle" />}
    >
      <OutputLinkRow {...link} />
      {steps && (
        <div className="pd-pp-steps" data-testid="obs-overlay-steps">
          <ol>
            <li>
              In OBS, make a scene “NoaCG overlay” and add a Browser source with this link, at the production's size, with “Shutdown source when not visible” and
              “Refresh browser when scene becomes active” off.
            </li>
            <li>In every other scene, Add Existing and pick that source, or add the overlay scene as a Scene source.</li>
            <li>Keep it at the top of each scene's source list.</li>
            <li>To press Take and Out inside OBS, open Docks, Custom Browser Docks and add the Live dock link below.</li>
          </ol>
          <div className="pd-pp-row pd-pp-row--quiet" data-testid="overlay-dock-row">
            <span className="pd-pp-name">Take and Out in OBS: Live dock</span>
            <button type="button" className="pd-pp-link" title="OBS: Docks, Custom Browser Docks" onClick={onCopyDock} data-testid="overlay-dock-copy">
              {dockCopied ? 'Copied' : 'Copy'}
            </button>
            <a className="pd-pp-link" href={OBS_SCENES_GUIDE_URL} target="_blank" rel="noopener" data-testid="obs-overlay-guide">
              Guide
            </a>
          </div>
        </div>
      )}
    </Section>
  );
}

function PanelSwitch({ label, testId, on, locked, onToggle }: {
  label: string;
  testId: string;
  on: boolean;
  locked?: boolean;
  onToggle: (on: boolean) => void;
}) {
  return (
    <label className="pd-pp-switch-row">
      <span>{label}</span>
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

/**
 * OBS SCENES (docs/work-specs/obs-scenes/spec.md D1): the switch that gives folders a link of their
 * own, with the scenes' rows. It is a choice about the browser source's link and needs no Bridge, so
 * it stands with that link and never among the Bridge's switches, where it read as a second OBS
 * connection.
 */
export function ObsScenesSection({ on, loaded = 0, locked, alone, onToggle, children }: {
  on: boolean;
  /** How many OBS scenes have a link loaded now; null when this page cannot know (OS3 M8). */
  loaded?: number | null;
  locked?: boolean;
  /** The Browser source row is not shown (a scene exists), so this section carries its title. */
  alone: boolean;
  onToggle: (on: boolean) => void;
  children?: ReactNode;
}) {
  // Switching OBS scenes off empties every scene link at the next publish, so with links loaded (or
  // when this page cannot see) it asks first (#2454).
  const [askOff, setAskOff] = useState(false);
  const [steps, setSteps] = useState(false);
  const toggle = (next: boolean) => {
    if (!next && loaded !== 0) setAskOff(true);
    else {
      setAskOff(false);
      onToggle(next);
    }
  };
  return (
    <Section
      title={alone ? 'Browser source' : undefined}
      testId="playout-panel-scenes"
      className={alone ? undefined : 'pd-pp-section--joined'}
      aside={alone && <StepsToggle open={steps} onToggle={() => setSteps((open) => !open)} testId="obs-scene-steps-toggle" />}
    >
      <div className="pd-pp-switches">
        <PanelSwitch label="One link per OBS scene" testId="obs-scenes-switch" on={on && !askOff} locked={locked} onToggle={toggle} />
        <InfoTip label="About one link per OBS scene" testid="obs-scenes-info">
          <p><strong>Off:</strong> one link for the whole production, added to every scene in OBS. Right for most shows.</p>
          <p><strong>On:</strong> an OBS scene can have a link of its own, so its graphics come and go when you cut in OBS. Each scene is a folder in the rundown.</p>
          <p>The price: OBS keeps the last picture of a scene that is off air. A score changed meanwhile shows its old figure for a moment after a Cut. Steps for OBS says how to avoid it.</p>
        </InfoTip>
      </div>
      {on && askOff && (
        <div className="pd-pp-confirm" role="alertdialog" aria-label="Switch OBS scenes off" data-testid="obs-scenes-off-ask">
          <span>
            {loaded == null
              ? 'Switch OBS scenes off? NoaCG cannot see right now whether scene links are loaded. Every scene link goes empty at the next publish.'
              : `Switch OBS scenes off? ${loaded === 1 ? '1 OBS scene goes' : `${loaded} OBS scenes go`} empty at the next publish.`}
          </span>
          <button type="button" className="pd-pp-link" onClick={() => setAskOff(false)} data-testid="obs-scenes-off-cancel">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              setAskOff(false);
              onToggle(false);
            }}
            data-testid="obs-scenes-off-confirm"
          >
            Switch off
          </button>
        </div>
      )}
      {alone && steps && (
        <div className="pd-pp-steps" data-testid="obs-scene-steps">
          <ol>
            <li>
              In each OBS scene, add a Browser source with that scene's link, at the production's size, with “Shutdown source when not visible” and “Refresh browser
              when scene becomes active” off.
            </li>
            <li>
              If a graphic changes while its scene is off air, such as a score, use Add Existing to put the same source in your other OBS scenes too. There, place it
              wholly outside the picture: Edit, Transform, Edit Transform, and a position past the canvas width.
            </li>
            <li>Without step 2, a Cut can show the old picture first. Going through Studio Mode's preview avoids it too.</li>
          </ol>
          <a className="pd-pp-link" href={OBS_SCENES_GUIDE_URL} target="_blank" rel="noopener" data-testid="obs-scene-steps-guide">
            Guide
          </a>
        </div>
      )}
      {children}
    </Section>
  );
}

export function BridgeSection({ vmixOn, casparOn, obsOutput, locked, onVmix, onCaspar, onSettings, children }: {
  vmixOn: boolean;
  casparOn: boolean;
  /** The production output's OBS row; absent until OBS is set up. `busy`: a press of it is on the wire. */
  obsOutput?: { on: boolean; busy: boolean; onToggle: (on: boolean) => void };
  locked?: boolean;
  onVmix: (on: boolean) => void;
  onCaspar: (on: boolean) => void;
  /** Absent while no playout system is on: the dialog would hold nothing (#2302). */
  onSettings?: () => void;
  children: ReactNode;
}) {
  const bridge = loadPlayoutSettings();
  return (
    <Section
      title="NoaCG Bridge"
      testId="playout-panel-bridge"
      info={
        <InfoTip label="About NoaCG Bridge" testid="bridge-info">
          <p>NoaCG Bridge is a small program on your computer. It puts the graphics into your playout program for you, so you need not add the link yourself.</p>
          <p><strong>vMix, CasparCG:</strong> loads them there. One of the two at a time.</p>
          {obsOutput && <p><strong>OBS:</strong> adds them to one OBS scene and shows Put on air and Take off here. Switching it off only hides these buttons.</p>}
        </InfoTip>
      }
    >
      {bridgePaired(bridge) && <BridgeWindow address={bridge.agentUrl} className="pd-pp-row" />}
      <div className="pd-pp-switches">
        <PanelSwitch label="vMix" testId="vmix-switch" on={vmixOn} locked={locked} onToggle={onVmix} />
        <PanelSwitch label="CasparCG" testId="caspar-switch" on={casparOn} locked={locked} onToggle={onCaspar} />
        {obsOutput && <PanelSwitch label="OBS" testId="obs-output-switch" on={obsOutput.on} locked={obsOutput.busy} onToggle={obsOutput.onToggle} />}
      </div>
      {children}
      {onSettings && (
        <div className="pd-pp-actions">
          <button type="button" onClick={onSettings} data-testid="panel-playout-settings">
            Playout settings…
          </button>
        </div>
      )}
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
  /** The NoaCG output's slot, once published and read. `where` names its channel and layer for the
   *  tooltip only: the row says CasparCG, as vMix's says its overlay (#2125). */
  slot: { where: string; tone: ReadyTone; text: string; detail?: string; canLoad: boolean; canUnload: boolean } | null;
  /** Another production is on the slot and Load waits for a decision. */
  replaceAsk: boolean;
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
          <span className="pd-pp-name" title={slot.where}>CasparCG output</span>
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
          <span>Replace the other production on CasparCG?</span>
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

const IDLE_OBS = storePart<ObsOutputState>({ busy: false });
/** The outputs this page may have shown in OBS, across panels opened and closed. */
const HELD_IN_OBS = new Set<string>();

/**
 * THE PRODUCTION OUTPUT IN OBS (docs/work-specs/bridge-obs-adapter, Setup step 4), beside the vMix
 * and CasparCG rows: one row for the browser source in the scene Playout settings names, with Put
 * on air and Take off. Shown once OBS is set up (`settings.obs`), unless its switch is off. What it reads and sends, and when,
 * is control/obsOutput.ts; this draws it.
 */
export function ObsRows({ settings, url, outputSlug, outputs, onBusy }: {
  settings: PlayoutSettings; url: string | null; outputSlug: string | null;
  /** What the page hears from the production's outputs: whether OBS has loaded this one. */
  outputs: OutputsHeard;
  /** A press is on the wire: its answer is said here, so the row must stay until it comes. */
  onBusy: (busy: boolean) => void;
}) {
  const seen = useEffectEvent(() => obsOutputsSeen(outputs, Date.now()));
  const scene = settings.obsOutputOff ? undefined : settings.obs?.scene;
  const source = scene && outputSlug ? obsSourceName(settings, outputSlug) : null;
  const paired = bridgePaired(settings);
  const key = JSON.stringify([settings.agentUrl, settings.agentToken, scene, source, url]);
  const [output, setOutput] = useState<{ key: string; row: ObsOutput } | null>(null);
  const start = useEffectEvent(() => (paired && scene && source ? createObsOutput({ id: JSON.stringify([outputSlug, scene, source]), scene, source, url }, { ...obsOutputIo(settings), outputs: seen, held: HELD_IN_OBS }) : null));
  useEffect(() => {
    const made = start();
    setOutput(made && { key, row: made });
    return () => made?.stop();
  }, [key]);
  // Until the row for this target exists, nothing read for another one is drawn or pressed.
  const live = output?.key === key ? output.row : null;
  const held = useStorePart(live?.part ?? IDLE_OBS);
  const { busy } = held;
  const tellBusy = useEffectEvent(onBusy);
  useEffect(() => {
    if (!busy) return;
    tellBusy(true);
    return () => tellBusy(false);
  }, [busy]);
  if (!paired || !scene) return null;
  const view = obsOutputView(held, url);
  return (
    <div className={`pd-pp-row pd-pp-row--${view.tone}`} data-testid="obs-output" data-tone={view.tone} title={source ? `“${source}” in “${scene}”` : undefined}>
      <Dot tone={view.tone} />
      <span className="pd-pp-name">OBS · {scene}</span>
      <span className="pd-pp-state" data-testid="obs-output-state">{view.state}</span>
      {view.shown ? (
        <button type="button" onClick={() => void live?.press('out')} disabled={held.busy || !live} data-testid="obs-take-off">Take off</button>
      ) : (
        <button type="button" onClick={() => void live?.press('take')} disabled={held.busy || !url || !live} data-testid="obs-put-on-air">Put on air</button>
      )}
      {view.problem && <span className="pd-pp-advice pd-pp-advice--row" data-testid="obs-output-problem">{view.problem}</span>}
      {view.advice && <span className="pd-pp-advice pd-pp-advice--row" data-testid="obs-output-advice">{view.advice}</span>}
    </div>
  );
}
