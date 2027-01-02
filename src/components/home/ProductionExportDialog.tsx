import { useMemo, useState } from 'react';
import { EXPORT_TARGETS } from '../../export/registry';
import { CONTROLLER_TARGET, downloadShowZipFor, settledLoads } from '../../export/showExport';
import { LAUNCHERS } from '../../export/launcherNames';
import { loadGraphics } from '../../model/library';
import { loadPrefs, savePrefs } from '../../model/prefs';
import { buildPack, packFileName, packLeftOutNote, packMissingParts } from '../../packs/graphicsPack';
import { productionGateFailures } from '../../validation/productionGate';
import { loadShows, type Show } from '../../model/shows';
import { settleProductionForSend } from '../../backend/syncController';
import { flushTeamProduction, teamSettleOwed } from '../../backend/teamProductions';
import { useModalGate } from '../spaceKey';
import { measureExportAppearances } from './exportAppearances';
import { cueAdjusted } from '../../control/exportAppearance';
import { resolveBindings, type JsonObject } from '../../model/productionData';
import { loadLiveData } from '../../model/productionState';
import { fetchProductionData, productionDataKey } from '../../control/productionDataApi';

/**
 * The production's TARGET PICKER (acceptance finding: "I wasn't able to choose the
 * platform" — the door shipped exactly one flavor). Same six registry targets as a single
 * graphic's export; the whole pool packages per target through export/showExport.ts
 * buildShowZipFor. Validation stays the gate (non-negotiable 4): every graphic runs
 * validateTemplate and a package with errors does not download.
 */
/** WHAT DRIVES THE GRAPHICS once the package is unzipped — the one flavour that bundles a
 *  double-click local controller, and the host that owns control in each of the others. Only
 *  the overlay package carries the relay + launchers (export/localControl.ts); saying so here
 *  is what stops someone picking CasparCG and then hunting for a "Start controller.cmd" that
 *  was never in it. */
const CONTROL_NOTE: Record<string, string> = {
  spx: ' Controlled by your SPX rundown.',
  'html-overlay': ` Includes a local controller to double-click: “${LAUNCHERS.cmd}” on Windows or “${LAUNCHERS.command}” on a Mac.`,
  casparcg: ' Controlled by your CasparCG client (no local controller in this package).',
  h2r: ' Controlled by H2R Graphics.',
  ograf: ' Controlled by your OGraf renderer.',
  liveos: ' Controlled by NetOn.Live.',
};

/** The data a production's connected fields show now: published, the server's; else this browser's.
 *  Null when a published production's cannot be read here (no data key, or no answer). */
async function connectedData(show: Show): Promise<JsonObject | null> {
  if (!show.hostedSlug || Object.keys(show.bindings ?? {}).length === 0) return loadLiveData(show.id, show.data);
  const key = await productionDataKey(show.id).catch(() => null);
  const state = key ? await fetchProductionData(key).catch(() => null) : null;
  return state ? (state.data as JsonObject) : null;
}

export default function ProductionExportDialog({ show, onClose }: { show: Show; onClose: () => void }) {
  useModalGate(true);
  const [targetId, setTargetId] = useState(
    () => loadPrefs().defaultExportTarget || EXPORT_TARGETS[0].id,
  );
  const [busy, setBusy] = useState(false);
  /** OBS scenes' offline fallback (obs-scenes OS3 M11): offered on the overlay package while the
   *  production's switch is on, ticked by default. */
  const [settled, setSettled] = useState(true);
  const offerSettled = targetId === CONTROLLER_TARGET && !!show.obsScenes;
  const [note, setNote] = useState<string | null>(null);

  // The export gate, per pool graphic, over the LIVE library template (what actually ships) -
  // THE SAME gate buildShowZipFor enforces (validation/productionGate.ts), so the dialog's
  // verdict and the builder's refusal can never disagree.
  const blocked = useMemo(() => productionGateFailures(show.graphics, loadGraphics(), targetId), [show, targetId]);

  const download = async () => {
    setBusy(true);
    setNote(null);
    try {
      savePrefs({ defaultExportTarget: targetId });
      // Place and size are measured as the package will load each graphic, then baked.
      const sent = await settledForExport();
      const notices = new Set<string>();
      const settledScenes = offerSettled && settled;
      const tree = settledScenes ? await connectedData(sent) : null;
      if (settledScenes && !tree) notices.add('The connected values could not be read, so the settled files show each cue’s own text.');
      const bound = tree ? resolveBindings(tree, sent.bindings) : undefined;
      await downloadShowZipFor(sent, targetId, {
        appearances: await measureExportAppearances(sent, targetId, settledScenes ? settledLoads(sent, loadGraphics(), bound) : undefined),
        settledScenes,
        bound,
        onNotice: (line) => notices.add(line),
      });
      const label = EXPORT_TARGETS.find((t) => t.id === targetId)?.label ?? targetId;
      setNote([`✓ Exported the production as ${label}.`, ...notices].join(' '));
    } catch (e) {
      setNote(`Export failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  // A file leaves like a send (live-publishing G1 section 3): a team production goes up first, which
  // settles it, and a personal one is settled against the cloud's record. Offline, the copies go
  // as stored, which is what this browser's monitors show.
  const settledForExport = async (): Promise<Show> => {
    if (show.teamId) {
      const flushError = await flushTeamProduction(show.id);
      if (flushError && teamSettleOwed(show.id)) throw new Error(flushError);
    } else {
      const unsettled = await settleProductionForSend(show.id);
      if (unsettled) throw new Error(unsettled);
    }
    return loadShows().find((s) => s.id === show.id) ?? show;
  };

  // The ROUND-TRIP file (src/packs/graphicsPack.ts): not a playout package - the whole
  // production as one re-importable .noacgpack.json graphics pack, rundown included.
  const downloadPack = async () => {
    setBusy(true);
    setNote(null);
    try {
      let leftOut: string[] = [];
      const exported = await settledForExport();
      const pack = await buildPack(exported, (lines) => { leftOut = lines; });
      const blob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = packFileName(show.name);
      a.click();
      URL.revokeObjectURL(url);
      setNote(['✓ Saved the graphics pack.', packLeftOutNote(leftOut, packMissingParts(exported))].filter(Boolean).join(' '));
    } catch (e) {
      setNote(`Export failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gallery-backdrop" onClick={onClose}>
      <div className="wz-modal save-dialog prod-export" onClick={(e) => e.stopPropagation()} data-testid="production-export-dialog">
        <div className="wz-header">
          <h2>Export production — {show.name}</h2>
          <button className="gallery-close" onClick={onClose} title="Close">✕</button>
        </div>
        <div className="prod-export-body">
          {EXPORT_TARGETS.map((t) => (
            <label className="issue prod-export-target" key={t.id}>
              <input
                type="radio"
                name="prod-export-target"
                checked={targetId === t.id}
                onChange={() => setTargetId(t.id)}
                data-testid={`prod-target-${t.id}`}
              />
              <span>
                <strong>{t.label}</strong>
                <span className="hint"> {t.description}</span>
                {/* WHO CONTROLS IT is the question the acceptance round asked out loud ("there
                    is no Start controller.cmd — I don't know how to steer the graphics"), and
                    the answer belongs at the moment of choosing, not only inside the zip. */}
                <span className="hint prod-export-control">{CONTROL_NOTE[t.id] ?? ''}</span>
              </span>
            </label>
          ))}
          {offerSettled && (
            <label className="issue" data-testid="prod-export-settled">
              <input type="checkbox" checked={settled} onChange={(e) => setSettled(e.target.checked)} data-testid="prod-export-settled-box" />
              <span>
                <strong>Settled</strong>
                <span className="hint"> OBS scene graphics are drawn at rest from load, for a hidden fallback group per scene.</span>
              </span>
            </label>
          )}
          {/* PLACE AND SIZE (playout adjustments, phase 1b): every package carries each graphic's
              own; a cue's exception needs a controller that sends it, which only the overlay
              package has, so the other targets say what they leave out before one is chosen. */}
          {targetId !== CONTROLLER_TARGET && (show.cues ?? []).some(cueAdjusted) && (
            <p className="status-warn" data-testid="prod-export-adjust">
              A cue’s own place and size travels only in the HTML overlay package. This one carries each graphic’s.
            </p>
          )}
          <p className="hint">
            Every package also carries <strong>FIELDS.md</strong> — each graphic's fields with the
            ID a playout client sends them under (<code>f0</code>, <code>f1</code>, …).
          </p>
          {/* A package is an OFFLINE copy, and SPX is the target most likely to be picked while
              actually wanting the live production - the two arrive as folders of HTML and look
              alike. Naming the other door here is cheaper than discovering the difference on air. */}
          <p className="hint">
            A package is a self-contained copy, driven by the playout host. To put this
            <strong> live</strong> production into SPX instead - cued from here, from the control
            page or from a phone - use <strong>Template file</strong> in the production's Playout panel.
          </p>
          <p className="hint">
            To <strong>share or back up</strong> this production for NoaCG itself — graphics,
            layers and the cue rundown in one re-importable file — download it as a graphics
            pack. Import it from Home → Productions.
          </p>
          <button
            disabled={busy}
            onClick={() => void downloadPack()}
            data-testid="prod-export-pack"
          >
            ⬇ Graphics pack (.noacgpack.json)
          </button>

          {blocked.length > 0 && (
            <div className="status-bad" data-testid="prod-export-blocked">
              Export is blocked — fix these first (validation is the gate):
              <ul>
                {blocked.map((g, i) => (
                  <li key={`${g.name}-${i}`}>
                    <strong>{g.name}</strong>: {g.errors[0]?.message ?? 'validation error'}
                    {g.errors.length > 1 ? ` (+${g.errors.length - 1} more)` : ''}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {note && <p className={note.startsWith('✓') ? 'status-ok' : 'status-bad'} data-testid="prod-export-note">{note}</p>}
        </div>
        <div className="wz-footer">
          <button onClick={onClose}>Close</button>
          <button
            className="primary"
            disabled={busy || blocked.length > 0 || show.graphics.length === 0}
            onClick={() => void download()}
            data-testid="prod-export-download"
          >
            {busy ? 'Packaging…' : 'Validate & download'}
          </button>
        </div>
      </div>
    </div>
  );
}
