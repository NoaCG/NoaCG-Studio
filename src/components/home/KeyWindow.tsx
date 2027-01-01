import { useEffect, useRef, useState } from 'react';
import { COMMAND } from '../../app/commandKey';
import { deadKeyLabel, type DialogPress } from '../../model/cueShortcuts';
import { useModalGate } from '../spaceKey';
import { tabInside } from '../tabInside';

export interface PressedKey {
  value: string;
  caps: string[];
  /** Who has it, as the window says it. */
  by?: string;
}
export interface KeySaid { tone: 'ok' | 'bad'; text: string }

/** What is printed on a dead key, where the browser can tell (Chrome, Edge). A press never waits for it. */
export function useDeadKeys(): (code: string) => string | null {
  const layout = useRef<ReadonlyMap<string, string> | null>(null);
  useEffect(() => {
    const keyboard = (navigator as { keyboard?: { getLayoutMap?: () => Promise<ReadonlyMap<string, string>> } }).keyboard;
    keyboard?.getLayoutMap?.().then((map) => { layout.current = map; }, () => undefined);
  }, []);
  return useRef((code: string) => deadKeyLabel(layout.current, code)).current;
}

/** A press as the key windows judge it. */
export const dialogPress = (e: KeyboardEvent, dead: (code: string) => string | null): DialogPress => ({
  code: e.code, key: e.key, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey, mac: COMMAND === '⌘',
  altGraph: e.getModifierState('AltGraph'), numLock: e.getModifierState('NumLock'), dead: dead(e.code),
});

/**
 * A key's own window: THE KEY YOU PRESS IS THE ASSIGNMENT (docs/work-specs/playout-workflow-simplification AC-11,
 * D13). It is saved at once and works at once; a key that cannot be had says why in one line; a key that somebody has
 * offers "Move it here". Tab, Enter and Escape keep their dialog meanings, so the window stays usable from the keyboard.
 */
export default function KeyWindow({ title, label, caps, ask, save, onClose }: {
  title: string;
  label: string;
  /** The key it has, as keycaps. */
  caps: string[] | null;
  /** What a press gives, or why it cannot; null where it is no answer. */
  ask: (p: DialogPress, e: KeyboardEvent) => PressedKey | { refused: string } | null;
  /** Saves the last asked key, or removes it. Throws what went wrong. */
  save: (key: PressedKey | null, move: boolean) => Promise<KeySaid | null>;
  onClose: () => void;
}) {
  useModalGate();
  const capture = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(caps);
  const [said, setSaid] = useState<KeySaid | null>(null);
  const [taken, setTaken] = useState<PressedKey | null>(null);
  const [busy, setBusy] = useState(false);
  const dead = useDeadKeys();
  useEffect(() => capture.current?.focus(), []);

  const keep = async (key: PressedKey | null, move = false) => {
    setBusy(true);
    try {
      const done = await save(key, move);
      setShown(key?.caps ?? null);
      setTaken(null);
      setSaid(done);
    } catch (e) {
      setSaid({ tone: 'bad', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
      capture.current?.focus();
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
      e.preventDefault();
      onClose();
      return;
    }
    const answer = ask(dialogPress(e.nativeEvent, dead), e.nativeEvent);
    if (!answer) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat || e.nativeEvent.isComposing || busy) return;
    if ('refused' in answer) {
      setTaken(null);
      setSaid({ tone: 'bad', text: answer.refused });
    } else if (answer.by) {
      setShown(answer.caps);
      setSaid(null);
      setTaken(answer);
    } else void keep(answer);
  };

  return (
    <div className="gallery-backdrop" onMouseDown={(e) => { if (!(e.target as Element).closest('button, [tabindex]')) e.preventDefault(); }}>
      <section className="wz-modal pd-shortcut-dialog" onKeyDown={(e) => { if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) tabInside(e, e.currentTarget); }} role="dialog" aria-modal="true" aria-label={label}>
        <header className="gallery-header">
          <h2>{title}</h2>
          <button className="gallery-close" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>
        <div className="gallery-body pd-shortcut-body">
          <div
            ref={capture}
            className="pd-shortcut-keys"
            role="textbox"
            aria-label="Shortcut"
            aria-readonly="true"
            tabIndex={0}
            onKeyDown={onKeyDown}
            data-testid="shortcut-capture"
          >
            {shown ? (
              shown.map((part, i) => (
                <span key={i} className="pd-shortcut-part">
                  {i > 0 && <span className="pd-shortcut-plus">+</span>}
                  <kbd>{part}</kbd>
                </span>
              ))
            ) : (
              <span className="pd-shortcut-placeholder">Press a key</span>
            )}
          </div>
          {taken ? (
            <p className="pd-shortcut-line" data-testid="shortcut-taken">
              Used by {taken.by}
              <button onClick={() => void keep(taken, true)} disabled={busy} data-testid="shortcut-move">
                Move it here
              </button>
            </p>
          ) : (
            said && (
              <p className={`pd-shortcut-line ${said.tone === 'ok' ? 'status-ok' : 'status-bad'}`} role={said.tone === 'bad' ? 'alert' : 'status'} data-testid="shortcut-said">
                {said.text}
              </p>
            )
          )}
        </div>
        <footer className="dlg-foot">
          <button disabled={busy || !caps} onClick={() => void keep(null)} data-testid="shortcut-remove">
            Remove
          </button>
        </footer>
      </section>
    </div>
  );
}
