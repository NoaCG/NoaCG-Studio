import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { SpxTemplate } from '../../model/types';
import type { EditorSession, Revision } from './session';
import { sameRevision } from './session';
import type { PreviewController } from './PreviewController';
import type { RenderedPart } from './protocol';
import type { EditorOperation } from './operations';
import { arrangementTargets, resizeArtwork, translateArtwork } from './animationAuthoring';

interface Gesture {
  template: SpxTemplate; expected: Revision; parts: RenderedPart[]; selection: string[];
  time: number; cue?: number; sampleData: string; resize: boolean; x: number; y: number;
  keys: Set<string>; operations: EditorOperation[];
}
interface Press { key: string; shift: boolean; resize: boolean }
/** Presses made while the preview still draws the last move. They play as one move when it arrives. */
interface Queue { expected: Revision; selection: string; time: number; cue?: number; sampleData: string; presses: Press[]; keys: Set<string> }
const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
/** Canvas-owned key repeats preview from one immutable snapshot and commit once on release. */
export function useArtworkKeyboard(template: SpxTemplate, session: EditorSession, parts: RenderedPart[], selection: string[], time: number,
  preview: () => PreviewController | null, pause: () => void, failed: boolean) {
  const active = useRef<Gesture | null>(null), queued = useRef<Queue | null>(null);
  const [error, setError] = useState('');
  const cancel = (reason = '') => {
    queued.current = null;
    if (!active.current) return;
    active.current = null; session.cancel(false);
    preview()?.previewTemplate(session.port.read(), 'cancel');
    if (reason) setError(reason);
  };
  const current = (g: Gesture) => {
    const view = session.port.view();
    if (!sameRevision(g.expected, session.version()) || view.time !== g.time || view.cue !== g.cue || JSON.stringify(view.selectedParts) !== JSON.stringify(g.selection) || JSON.stringify(view.sampleData) !== g.sampleData) throw new Error('The source, selection or playhead changed. Release the arrows and inspect the artwork again.');
  };
  /** The artwork is measured, but on the revision before the last move. */
  const behind = () => !failed && selection.length > 0 && selection.every(selector => parts.some(p => p.selector === selector)) &&
    parts.some(p => selection.includes(p.selector) && p.appearance?.revision && !p.appearance.looping && !p.appearance.exiting && !sameRevision(p.appearance.revision, session.version()));
  const fresh = (q: Queue) => {
    const view = session.port.view();
    return sameRevision(q.expected, session.version()) && view.time === q.time && view.cue === q.cue && JSON.stringify(view.selectedParts) === q.selection && JSON.stringify(view.sampleData) === q.sampleData;
  };
  const begin = (resize: boolean) => {
    const expected = session.version(), view = session.port.view();
    const targets = arrangementTargets(template, parts, selection, time, expected, view.cue);
    session.begin(expected);
    active.current = { template, expected, parts: targets, selection: [...selection], time, cue: view.cue,
      sampleData: JSON.stringify(view.sampleData), resize, x: 0, y: 0, keys: new Set(), operations: [] };
    return active.current;
  };
  const move = (g: Gesture, presses: Press[]) => {
    current(g);
    for (const press of presses) {
      const delta = arrows[press.key], step = press.shift ? 10 : 1;
      g.x += delta[0] * step; g.y += delta[1] * step;
    }
    g.operations = g.resize ? resizeArtwork(g.template, g.parts, { x: g.x, y: g.y }, g.time)
      : translateArtwork(g.template, g.parts, g.parts.map(p => ({ selector: p.selector, x: g.x, y: g.y })), g.time);
  };
  const show = (g: Gesture) => {
    preview()?.noteInput('keyboard');
    preview()?.previewTemplate(g.operations.length ? session.preview(g.operations).template : g.template, 'keyboard');
  };
  const commit = (g: Gesture) => {
    current(g);
    if (g.operations.length) {
      preview()?.noteInput('commit');
      session.execute({ documentId: session.documentId, expected: g.expected, transactionId: crypto.randomUUID(), operations: g.operations });
    } else { session.cancel(false); preview()?.previewTemplate(session.port.read(), 'cancel'); }
    active.current = null;
  };
  const fail = (cause: unknown) => { cancel(); setError(cause instanceof Error ? cause.message : String(cause)); };
  /** The keys go elsewhere. A held arrow is dropped; waiting presses are finished ones and still play. */
  const blur = () => { if (queued.current) queued.current.keys.clear(); else cancel(); };
  const down = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && (active.current || queued.current)) { cancel(); return true; }
    if (!arrows[event.key]) {
      if (active.current && !['Control', 'Meta', 'Shift'].includes(event.key)) cancel();
      return false;
    }
    if (event.altKey) { cancel(); return false; }
    const press = { key: event.key, shift: event.shiftKey, resize: event.ctrlKey || event.metaKey };
    try {
      if (queued.current && !fresh(queued.current)) queued.current = null;
      if (!active.current && (queued.current || !event.repeat && behind())) {
        const q = queued.current, view = session.port.view();
        if (!q) { setError(''); queued.current = { expected: session.version(), selection: JSON.stringify(view.selectedParts), time: view.time, cue: view.cue, sampleData: JSON.stringify(view.sampleData), presses: [press], keys: new Set([press.key]) }; }
        else { q.presses.push(press); q.keys.add(press.key); }
        return true;
      }
      if (!active.current) {
        // A canceled hold cannot silently start another gesture on its next OS repeat.
        if (event.repeat) return true;
        pause(); setError('');
        begin(press.resize);
      }
      const g = active.current!; g.keys.add(press.key);
      move(g, [press]); show(g);
    } catch (cause) { fail(cause); }
    return true;
  };
  const up = (event: KeyboardEvent) => {
    if (!arrows[event.key]) return false;
    if (queued.current) { queued.current.keys.delete(event.key); return true; }
    const g = active.current;
    if (!g) return false;
    g.keys.delete(event.key);
    if (g.keys.size) return true;
    try { commit(g); } catch (cause) { fail(cause); }
    return true;
  };
  // The preview has drawn the last move: play the presses made meanwhile, and commit if all are up.
  useEffect(() => {
    const q = queued.current;
    if (!q) return;
    if (failed || !fresh(q)) { queued.current = null; return; }
    if (behind()) return;
    queued.current = null;
    try {
      // A move and a resize are two edits: the second waits for the preview to draw the first.
      const { resize } = q.presses[0], turn = q.presses.findIndex(p => p.resize !== resize), rest = turn < 0 ? [] : q.presses.slice(turn);
      const g = begin(resize); g.keys = q.keys;
      move(g, turn < 0 ? q.presses : q.presses.slice(0, turn));
      if (rest.length) { commit(g); queued.current = { ...q, expected: session.version(), presses: rest }; }
      else if (g.keys.size) show(g); else commit(g);
    } catch (cause) { fail(cause); }
  });
  // Source/view changes invalidate the draft. Do not restore its old selection or old source.
  useEffect(() => {
    const g = active.current;
    if (g) { try { current(g); } catch (cause) { cancel(cause instanceof Error ? cause.message : String(cause)); } }
  });
  useEffect(() => {
    const leave = () => { queued.current = null; if (!active.current) return; active.current = null; session.cancel(false); preview()?.previewTemplate(session.port.read(), 'cancel'); };
    const hide = () => { if (document.hidden) leave(); };
    window.addEventListener('blur', leave); document.addEventListener('visibilitychange', hide);
    return () => { window.removeEventListener('blur', leave); document.removeEventListener('visibilitychange', hide); queued.current = null; if (active.current) { active.current = null; session.cancel(false); } };
  }, [session, preview]);
  return { down, up, blur, cancel, clearError: () => setError(''), error };
}
