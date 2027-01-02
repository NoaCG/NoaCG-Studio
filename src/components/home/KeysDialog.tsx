import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { COMMAND } from '../../app/commandKey';
import { backToCues, cueRows, defaultKeys, heard, nameOf, pageRows, rowMatches, type KeyRow } from '../../control/keyList';
import { pressIdentities, shortcutFromPress } from '../../model/cueShortcuts';
import { keysOf, keyTable, MOST_KEYS, myKeys, type KeyAction, type MyKeys } from '../../model/myKeys';
import type { Show } from '../../model/shows';
import { pressesFocused } from '../../control/keyOwner';
import { KEY_WORDS, keysOffCues, meaningOf, useCueShortcutSet, useMyKeys, VERB_KEYS } from '../playoutKeys';
import { typingFocus, useModalGate } from '../spaceKey';
import { tabInside } from '../tabInside';
import ActionKeyDialog from './ActionKeyDialog';
import CueShortcutDialog from './CueShortcutDialog';
import { nameList } from './CueRundown';
import { dialogPress, useDeadKeys } from './KeyWindow';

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
  const [setting, setSetting] = useState<{ action: KeyAction; slot: number } | null>(null);
  const [undo, setUndo] = useState<{ before: MyKeys; after: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const mine = useMyKeys();
  const cues = show.cues ?? NO_CUES;
  const shortcuts = useCueShortcutSet(cues).bindings;
  const page = useMemo(() => pageRows(VERB_KEYS, KEY_WORDS, { command: COMMAND.replace('+', ''), pages, mine: mine.keys }), [pages, mine]);
  const own = useMemo(() => cueRows(cues, VERB_KEYS, KEY_WORDS, mine.keys), [cues, mine]);
  const searching = search.trim();
  const shown = (rows: KeyRow[]) => (searching ? rows.filter((row) => rowMatches(row, searching)) : rows.filter((row) => row.keys.length || row.action || pressed?.rows.includes(row.id)));
  const editing = cueId && write ? cues.find((cue) => cue.id === cueId) : undefined;
  // Focus stays in the window, also when a pressed key takes the row that had it away.
  useEffect(() => { if (!editing && !setting && !panel.current?.contains(document.activeElement)) panel.current?.focus(); });
  const dead = useDeadKeys();

  /** Changes the keys of this browser, and keeps the way back. */
  const change = (edit: (keys: MyKeys) => MyKeys | { refused: string }, back = true): string | null => {
    let before: MyKeys = {};
    const wrong = myKeys.change((keys) => { before = keys; return edit(keys); });
    if (!wrong) setUndo(back ? { before, after: JSON.stringify(myKeys.get().keys) } : null);
    return wrong;
  };
  const say = (said: string) => setPressed({ rows: [], said });
  const backIn = (before: MyKeys) => { const { keys, table } = myKeys.get(); return backToCues(keyTable(before), table, cues, VERB_KEYS, keys) ?? ''; };
  const toDefault = (action: KeyAction) => {
    const before = mine.keys;
    let from: KeyAction[] = [];
    const wrong = change((keys) => { const next = defaultKeys(keys, action); from = next.from; return next.keys; });
    const lost = from.map((one) => `${nameOf(one, KEY_WORDS)}${keysOf(myKeys.get().keys, one).length ? '' : ', which now has no key'}`);
    say(wrong ?? ([from.length && `Taken back from ${nameList(lost)}.`, backIn(before)].filter(Boolean).join(' ') || `${nameOf(action, KEY_WORDS)} has its own key again`));
  };
  const allToDefault = () => {
    const before = mine.keys, good = mine.state === 'ok';
    setAsking(false);
    const wrong = myKeys.reset();
    if (!wrong) setUndo(good ? { before, after: '{}' } : null);
    say(wrong ?? (backIn(before) || 'Every key is as it was at first'));
  };
  const undone = () => {
    const before = mine.keys;
    const wrong = change((keys) => (undo && JSON.stringify(keys) === undo.after ? undo.before : { refused: 'The keys were changed in another window.' }), false);
    say(wrong ?? (backIn(before) || 'Undone'));
  };

  const now = useRef({ shortcuts, cues, rows: page, busy: false, onClose, free: mine.table.free });
  now.current = { shortcuts, cues, rows: [...own, ...page], busy: !!editing || !!setting, onClose, free: mine.table.free };
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const { busy, cues, free, rows, shortcuts } = now.current;
      if (busy || e.isComposing) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (!e.repeat) now.current.onClose(); return; }
      const inside = e.target instanceof Element && !!panel.current?.contains(e.target);
      if (e.key === 'Tab') return tabInside(e, panel.current);
      if (inside && typingFocus(e.target)) return;
      const p = dialogPress(e, dead);
      // A button of this window in focus keeps the two keys that press it, unless one was set.
      if (inside && (e.target as Element).closest('button') && pressesFocused(e, true) && !myKeys.get().table.set[pressIdentities(p)[0]]) return;
      const is = heard({ ...p, meta: e.metaKey }, meaningOf(e, shortcuts), shortcutFromPress(p, keysOffCues(free)), rows, cues, free);
      if (!is) return;
      // What the browser keeps for itself, such as a reload, stays its own.
      if (is.rows.length || is.free) e.preventDefault();
      setSearch('');
      setPressed(is);
    };
    // Before the page, which would hear an Escape that has just closed the window.
    window.addEventListener('keydown', press, true);
    return () => window.removeEventListener('keydown', press, true);
  }, [dead]);
  useEffect(() => { panel.current?.querySelector('[data-pressed]')?.scrollIntoView({ block: 'nearest' }); }, [pressed]);

  const capsOf = (keys: string[]) => keys.map((key, n) => <Fragment key={n}>{n > 0 && '+'}<kbd>{key}</kbd></Fragment>);
  /** An action's own keys are buttons, and so is the place for one more. */
  const line = (row: KeyRow) => {
    const { action } = row;
    if (action) return <li key={row.id} data-testid="keys-row" data-row={row.id} data-pressed={pressed?.rows.includes(row.id) ? '' : undefined}>
      <span className="pd-keys-does">{row.does}</span>
      <span className="pd-keys-caps">
        {row.changed && <button className="pd-keys-default" onClick={() => toDefault(action)} data-testid="keys-default">Default</button>}
        {row.keys.map((keys, i) => i < row.own!
          ? <button key={i} onClick={() => setSetting({ action, slot: i })} title="Change this key" data-testid="keys-change">{capsOf(keys)}</button>
          : <span key={i}>{capsOf(keys)}</span>)}
        {row.own! < MOST_KEYS && <button onClick={() => setSetting({ action, slot: row.own! })} title="Add a key" aria-label={`Add a key to ${nameOf(action, KEY_WORDS)}`} data-testid="keys-add">+</button>}
      </span>
    </li>;
    const keys = <span className={`pd-keys-caps${row.wrong ? ' pd-keys-still' : ''}`}>{row.keys.length
      ? row.keys.map((keys, i) => <span key={i}>{capsOf(keys)}</span>)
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
          <span role="status" data-testid="keys-said">{asking ? 'Every key back to its default?' : pressed?.said ?? mine.wrong ?? 'Press a key to find it'}</span>
          <span className="pd-keys-back">
            {asking ? <>
              <button onClick={allToDefault} data-testid="keys-all-default-yes">All to default</button>
              <button onClick={() => setAsking(false)}>Cancel</button>
            </> : <>
              {undo && undo.after === JSON.stringify(mine.keys) && <button onClick={undone} data-testid="keys-undo">Undo</button>}
              {(mine.state === 'damaged' || Object.keys(mine.keys).length > 0) && mine.state !== 'newer' && <button onClick={() => setAsking(true)} data-testid="keys-all-default">All to default</button>}
            </>}
          </span>
        </div>
        <div className="settings-content">
          {group('This production', shown(own))}
          {group('Every production', shown(page))}
        </div>
      </div>
    </div>
    {setting && <ActionKeyDialog key={`${setting.action}${setting.slot}`} {...setting} cues={cues} change={change} onClose={() => setSetting(null)} />}
    {editing && write && <CueShortcutDialog key={editing.id} show={show} cue={editing} write={write} onClose={() => setCueId(null)} />}
  </>;
}
