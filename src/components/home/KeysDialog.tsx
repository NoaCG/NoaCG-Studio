import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { COMMAND } from '../../app/commandKey';
import { cueRows, heard, pageRows, rowMatches, type KeyRow } from '../../control/keyList';
import { verbWords } from '../../control/panelFeedback';
import { deadKeyLabel, shortcutFromPress } from '../../model/cueShortcuts';
import type { Show } from '../../model/shows';
import { pressesFocused } from '../../control/keyOwner';
import { meaningOf, useCueShortcutSet, VERB_KEYS, type PlayoutVerb } from '../playoutKeys';
import { typingFocus, useModalGate } from '../spaceKey';
import { tabInside } from '../tabInside';
import CueShortcutDialog from './CueShortcutDialog';

const DOES: Record<PlayoutVerb, string> = {
  take: 'Take, or take off', retake: verbWords('retake'), update: verbWords('update'), next: verbWords('next'), out: verbWords('out'),
  'select-prev': verbWords('select-prev'), 'select-next': verbWords('select-next'),
  pause: verbWords('pause'), resume: verbWords('resume'), 'pause-toggle': 'Pause or resume the clip', hold: 'Hold or resume a countdown',
  'folder-new': 'New folder', 'folder-toggle': 'Open or close the folder', 'all-out': verbWords('all-out'),
  'select-cue': verbWords('select-cue'), 'take-cue': verbWords('take-cue'), 'trigger-cue': verbWords('trigger-cue'),
  copy: 'Copy', cut: 'Cut', paste: 'Paste', 'select-clear': 'Clear the selection',
  'extend-prev': 'Select the cue above too', 'extend-next': 'Select the cue below too', find: 'Find in the rundown',
};
const NO_CUES: NonNullable<Show['cues']> = [];

/**
 * Every key of the production page in one list (Setup › Keyboard shortcuts). Nothing goes on air while it is open, so
 * a key pressed here shows its row: that is how a keypad is tried out. A cue's row opens its own key.
 */
export default function KeysDialog({ show, pages, write, onClose }: {
  show: Show;
  /** Whether the production has a dashboard, whose pages two keys turn. */
  pages: boolean;
  /** The rundown's own write, for a cue's key. Absent where the production is not edited. */
  write?: (mutation: () => { shows: Show[]; error: string | null }) => Promise<boolean>;
  onClose: () => void;
}) {
  useModalGate();
  const panel = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState('');
  const [pressed, setPressed] = useState<{ rows: string[]; said: string } | null>(null);
  const [cueId, setCueId] = useState<string | null>(null);
  const cues = show.cues ?? NO_CUES;
  const shortcuts = useCueShortcutSet(cues).bindings;
  const page = useMemo(() => pageRows(VERB_KEYS, DOES, { command: COMMAND.replace('+', ''), pages }), [pages]);
  const own = useMemo(() => cueRows(cues, VERB_KEYS, DOES), [cues]);
  const searching = search.trim();
  const shown = (rows: KeyRow[]) => (searching ? rows.filter((row) => rowMatches(row, searching)) : rows.filter((row) => row.keys.length || pressed?.rows.includes(row.id)));
  const editing = cueId && write ? cues.find((cue) => cue.id === cueId) : undefined;
  // Focus stays in the window, also when a pressed key takes the row that had it away.
  useEffect(() => { if (!editing && !panel.current?.contains(document.activeElement)) panel.current?.focus(); });
  const layout = useRef<ReadonlyMap<string, string> | null>(null);
  useEffect(() => {
    const keyboard = (navigator as { keyboard?: { getLayoutMap?: () => Promise<ReadonlyMap<string, string>> } }).keyboard;
    keyboard?.getLayoutMap?.().then((map) => { layout.current = map; }, () => undefined);
  }, []);

  const now = useRef({ shortcuts, cues, rows: page, busy: false, onClose });
  now.current = { shortcuts, cues, rows: [...own, ...page], busy: !!editing, onClose };
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const { busy, cues, rows, shortcuts } = now.current;
      if (busy || e.isComposing) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (!e.repeat) now.current.onClose(); return; }
      const inside = e.target instanceof Element && !!panel.current?.contains(e.target);
      if (e.key === 'Tab') return tabInside(e, panel.current);
      if (inside && typingFocus(e.target)) return;
      const p = { code: e.code, key: e.key, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey };
      // A button of this window in focus keeps the two keys that press it.
      if (inside && (e.target as Element).closest('button') && pressesFocused(e, true)) return;
      const is = heard(p, meaningOf(e, shortcuts), shortcutFromPress({ ...p, altGraph: e.getModifierState('AltGraph'), numLock: e.getModifierState('NumLock'), dead: deadKeyLabel(layout.current, e.code) }), rows, cues);
      if (!is) return;
      // What the browser keeps for itself, such as a reload, stays its own.
      if (is.rows.length || is.free) e.preventDefault();
      setSearch('');
      setPressed(is);
    };
    // Before the page, which would hear an Escape that has just closed the window.
    window.addEventListener('keydown', press, true);
    return () => window.removeEventListener('keydown', press, true);
  }, []);
  useEffect(() => { panel.current?.querySelector('[data-pressed]')?.scrollIntoView({ block: 'nearest' }); }, [pressed]);

  const line = (row: KeyRow) => {
    const keys = <span className="pd-keys-caps">{row.keys.length
      ? row.keys.map((keys, i) => <span key={i}>{keys.map((key, n) => <Fragment key={n}>{n > 0 && '+'}<kbd>{key}</kbd></Fragment>)}</span>)
      : <span className="pd-keys-none">Set a key</span>}</span>;
    const words = <span className="pd-keys-does">{row.does}{row.wrong && <span className="status-bad"> {row.wrong}</span>}</span>;
    return <li key={row.id} data-testid="keys-row" data-row={row.id} data-pressed={pressed?.rows.includes(row.id) ? '' : undefined}>
      {row.cue && write ? <button onClick={() => setCueId(row.cue!)}>{words}{keys}</button> : <>{words}{row.keys.length > 0 && keys}</>}
    </li>;
  };
  const group = (title: string, rows: KeyRow[]) => rows.length > 0 && <section><h3>{title}</h3><ul>{rows.map(line)}</ul></section>;

  return <>
    <div className="gallery-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) e.preventDefault(); }}>
      <div ref={panel} className="wz-modal settings-modal pd-keys" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" tabIndex={-1} data-testid="keys-dialog">
        <div className="wz-header">
          <h2>Keyboard shortcuts</h2>
          <button className="gallery-close" onClick={onClose} title="Close" data-testid="keys-close">✕</button>
        </div>
        <div className="pd-keys-bar">
          <input type="search" value={search} onChange={(e) => { setSearch(e.target.value); setPressed(null); }} placeholder="Search" aria-label="Search the shortcuts" data-testid="keys-search" />
          <span role="status" data-testid="keys-said">{pressed?.said ?? 'Press a key to find it'}</span>
        </div>
        <div className="settings-content">
          {group('This production', shown(own))}
          {group('Every production', shown(page))}
        </div>
      </div>
    </div>
    {editing && write && <CueShortcutDialog key={editing.id} show={show} cue={editing} write={write} onClose={() => setCueId(null)} />}
  </>;
}
