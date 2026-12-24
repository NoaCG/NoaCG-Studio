import { useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react';
import { atemKeyView, createAtemKey, type AtemState, type AtemView } from '../../control/atemKey';
import { atemIo, bridgePaired, loadPlayoutSettings, watchPlayoutSettings } from '../../control/playoutLink';
import { storePart } from '../../control/storePart';
import { Dot } from './PlayoutPanel';
import { useStorePart } from './useStorePart';

/**
 * THE ATEM'S GRAPHICS KEY on the production page (docs/work-specs/bridge-atem-key): a badge beside the
 * playout status while the key is off or cannot be read, and a row in the Playout panel with its one
 * button. Nothing at all until a key is chosen in Playout settings. What is read, sent and said is
 * control/atemKey.ts; this draws it.
 */

export interface AtemKey {
  view: AtemView;
  keyer: number;
  busy: boolean;
  press: (on: boolean) => void;
}

const IDLE = storePart<AtemState>({ busy: false });

/** What decides which mixer and key are watched, as one comparable value; '' while none is. */
function atemKeyOf(): string {
  const s = loadPlayoutSettings();
  return s.atem?.dsk && bridgePaired(s) ? JSON.stringify([s.agentUrl, s.agentToken, s.atem]) : '';
}

export function useAtemKey(): AtemKey | null {
  const key = useSyncExternalStore(watchPlayoutSettings, atemKeyOf);
  const [made, setMade] = useState<{ key: string; row: ReturnType<typeof createAtemKey> } | null>(null);
  const start = useEffectEvent(() => {
    const s = loadPlayoutSettings();
    return key && s.atem ? createAtemKey(atemIo(s, s.atem)) : null;
  });
  useEffect(() => {
    const row = start();
    setMade(row && { key, row });
    return () => row?.stop();
  }, [key]);
  // Until the watch for this setup exists, nothing read for another one is drawn or pressed.
  const live = made?.key === key ? made.row : null;
  const held = useStorePart(live?.part ?? IDLE);
  const dsk = key ? loadPlayoutSettings().atem?.dsk : undefined;
  if (!dsk) return null;
  return { view: atemKeyView(held, dsk), keyer: dsk.keyer, busy: held.busy || !live, press: (on) => void live?.press(on) };
}

export function AtemBadge({ atem, open, onOpen }: { atem: AtemKey; open: boolean; onOpen: () => void }) {
  if (!atem.view.badge) return null;
  return (
    <button type="button" className="pd-atem-badge" title={`ATEM DSK ${atem.keyer}: ${atem.view.state}`} aria-expanded={open} onClick={onOpen} data-testid="atem-badge">
      {atem.view.badge}
    </button>
  );
}

export function AtemRow({ atem: { view, keyer, busy, press } }: { atem: AtemKey }) {
  return (
    <section className="pd-pp-section">
      <div className={`pd-pp-row pd-pp-row--${view.tone}`} data-testid="atem-key" data-tone={view.tone}>
        <Dot tone={view.tone} />
        <span className="pd-pp-name">ATEM · DSK {keyer}</span>
        <span className="pd-pp-state" data-testid="atem-key-state">{view.state}</span>
        {view.press && (
          <button type="button" onClick={() => press(view.press === 'on')} disabled={busy} data-testid="atem-key-press">
            {view.press === 'on' ? 'Put on air' : 'Take off'}
          </button>
        )}
        {view.notes.map((note) => (
          <span key={note} className="pd-pp-advice pd-pp-advice--row" data-testid="atem-key-note">{note}</span>
        ))}
      </div>
    </section>
  );
}
