import { useEffect, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { Dashboard as DashboardRecord, DashboardTile } from '../../model/profile';
import { matchRecords, sameTile, tileId, type AddOption, type ChoiceTile, type TileKey } from '../../control/dashboard';
import './Dashboard.css';

/** A key whose action just changed takes no press this long: a second tap meant for Take must not
 *  land on the Out that replaced it. */
const SETTLE_MS = 700;
/** Above this many records a choice gets a find box. */
const FIND_ABOVE = 16;

export type TileView =
  | { kind: 'key'; tile: DashboardTile; key: TileKey; mark: string; shortcut: string | null; canOpen: boolean; /** Up on this page only: the production is not published. */ here: boolean }
  | { kind: 'live'; tile: DashboardTile; name: string; gone: string | null; block: ReactNode }
  | { kind: 'choice'; tile: DashboardTile; name: string; choice: ChoiceTile; here: boolean };

/**
 * AN OPERATOR DASHBOARD (docs/work-specs/operator-dashboards/spec.md): the production's own cues,
 * folders, live controls and choices, arranged as keys. Props only: what a key offers is
 * control/dashboard.ts, and what a press does is the page's (the rundown's own paths), so no key
 * moves the rundown's place. It opens locked. Arrange is a deliberate switch, and while it is on
 * no key airs anything.
 */
export default function Dashboard({ dashboard, all, tiles, options, rundown, editor, beside, readOnly, onPick, onPress, onOpen, onChoose, onUpdateAll, onChange, onNew, onDelete, onDrawn }: {
  dashboard: DashboardRecord;
  all: readonly DashboardRecord[];
  /** Each group's tiles, as the production stands. */
  tiles: readonly (readonly TileView[])[];
  options: readonly AddOption[];
  /** The rundown's own place, whatever is open. */
  rundown: { at: string; next: string | null; place: string; onPrev: () => void; onNext: () => void } | null;
  /** The cue editor in the rundown's column. */
  editor: { open: boolean; toggle: () => void };
  /** The rundown beside the board. */
  beside: { open: boolean; toggle: () => void };
  readOnly: boolean;
  onPick: (id: string) => void;
  onPress: (tile: DashboardTile, action: 'take' | 'out') => void;
  /** Put a cue on PREVIEW with its text open, keeping the rundown's place. */
  onOpen: (cueId: string) => void;
  onChoose: (tile: DashboardTile, key: (string | number)[]) => void;
  onUpdateAll: (tile: DashboardTile) => void;
  onChange: (next: DashboardRecord) => void;
  onNew: () => void;
  onDelete: () => void;
  /** After each draw: the page settles the presses whose air is now what they asked for. */
  onDrawn: () => void;
}) {
  useEffect(onDrawn);
  const [arranging, setArranging] = useState(false);
  /** The choice whose long list is open in the rundown's column. */
  const [listOf, setListOf] = useState<string | null>(null);
  useEffect(() => { setArranging(false); setListOf(null); }, [dashboard.id]);
  // An empty dashboard has nothing to run, so it opens ready to be filled.
  const arrange = !readOnly && (arranging || dashboard.groups.every((g) => g.tiles.length === 0));
  const groups = (next: DashboardRecord['groups']) => {
    setArranging(true); // the first thing put on an empty dashboard does not end the arranging
    onChange({ ...dashboard, groups: next });
  };
  const drag = useRef<{ group: number; tile: number } | null>(null);
  const move = (from: { group: number; tile: number }, to: { group: number; tile: number }) => {
    const next = dashboard.groups.map((g) => ({ ...g, tiles: [...g.tiles] }));
    const [moved] = next[from.group].tiles.splice(from.tile, 1);
    if (!moved || !next[to.group]) return;
    next[to.group].tiles.splice(to.tile, 0, moved);
    groups(next);
  };
  const remove = (group: number, tile: number) => groups(dashboard.groups.map((g, i) => (i === group ? { ...g, tiles: g.tiles.filter((_, j) => j !== tile) } : g)));

  return (
    <section className={`pd-board${arrange ? ' arranging' : ''}`} aria-label={`Dashboard ${dashboard.name}`} data-testid="dashboard" data-id={dashboard.id}>
      <header className="pd-board-head">
        {arrange ? (
          <CommittedInput value={dashboard.name} label="Dashboard name" testid="dashboard-name" onCommit={(name) => onChange({ ...dashboard, name })} />
        ) : all.length > 1 ? (
          <div className="pd-board-tabs" role="tablist" aria-label="Dashboards">
            {all.map((d) => (
              <button key={d.id} type="button" role="tab" aria-selected={d.id === dashboard.id} onClick={() => onPick(d.id)} data-testid="dashboard-tab">
                {d.name || 'Untitled'}
              </button>
            ))}
          </div>
        ) : (
          <h2>{dashboard.name || 'Untitled'}</h2>
        )}
        <div className="pd-board-spacer" />
        {!arrange && rundown && (
          <div className="pd-board-at" data-testid="dashboard-rundown">
            <button type="button" onClick={rundown.onPrev} aria-label="Previous cue in the rundown" title="Previous cue (↑)">↑</button>
            <button type="button" onClick={rundown.onNext} disabled={!rundown.next} aria-label="Next cue in the rundown" title="Next cue (↓)" data-testid="dashboard-next">↓</button>
            <span className="pd-board-place">{rundown.place}</span>
            <strong title={rundown.next ? `${rundown.at}. Next: ${rundown.next}` : rundown.at} data-testid="dashboard-at">{rundown.at}</strong>
          </div>
        )}
        {!arrange && <button type="button" aria-pressed={editor.open} onClick={() => { setListOf(null); editor.toggle(); }} data-testid="dashboard-edit">Edit cue</button>}
        {arrange && <button type="button" onClick={onNew} data-testid="dashboard-new">New dashboard</button>}
        {arrange && <ArmedDelete onDelete={onDelete} />}
        {!readOnly && (
          <button type="button" aria-pressed={arrange} onClick={() => setArranging((a) => !a)} data-testid="dashboard-arrange">
            {arrange ? 'Done' : 'Arrange'}
          </button>
        )}
        <button type="button" className="pd-board-fold" aria-pressed={beside.open} onClick={beside.toggle} title={beside.open ? 'Hide the rundown' : 'Show the rundown'} data-testid="dashboard-fold">Rundown {beside.open ? '›' : '‹'}</button>
      </header>

      <div className="pd-board-body">
        {dashboard.groups.map((group, g) => (
          <div
            key={g}
            className="pd-board-group"
            style={{ '--pd-keys': (tiles[g] ?? []).every((t) => t.kind === 'key') ? Math.max(1, group.tiles.length) : 99 } as CSSProperties}
            data-testid="dashboard-group"
            onDragOver={arrange ? (e) => e.preventDefault() : undefined}
            onDrop={arrange ? (e) => dropOn(e, () => drag.current && move(drag.current, { group: g, tile: group.tiles.length })) : undefined}
          >
            {arrange ? (
              <div className="pd-board-group-head">
                <CommittedInput value={group.name} label="Group name" testid="group-name" onCommit={(name) => groups(dashboard.groups.map((x, i) => (i === g ? { ...x, name } : x)))} />
                <AddTile options={options.filter((o) => !group.tiles.some((t) => sameTile(t, o.tile)))} onAdd={(tile) => groups(dashboard.groups.map((x, i) => (i === g ? { ...x, tiles: [...x.tiles, tile] } : x)))} />
                <button type="button" disabled={g === 0} onClick={() => groups(swap(dashboard.groups, g, g - 1))} aria-label="Move group up" title="Move group up">↑</button>
                <button type="button" onClick={() => groups(dashboard.groups.filter((_, i) => i !== g))} aria-label="Remove group" title="Remove group" data-testid="group-remove">✕</button>
              </div>
            ) : (
              group.name && <h3>{group.name}</h3>
            )}
            <div className="pd-board-tiles">
              {(tiles[g] ?? []).map((view, t) => {
                const body =
                  view.kind === 'key' ? (
                    <Key view={view} still={arrange} onPress={(action) => onPress(view.tile, action)} onOpen={view.canOpen && view.tile.kind === 'cue' ? () => { setListOf(null); onOpen((view.tile as { id: string }).id); } : null} />
                  ) : view.kind === 'live' ? (
                    <div className="pd-board-live" inert={arrange} data-testid="dashboard-live">
                      {view.gone ? <p className="pd-board-gone">{view.gone}</p> : (view.block ?? <p className="pd-board-gone">{view.name} has no live controls.</p>)}
                    </div>
                  ) : (
                    <Choice view={view} still={arrange} open={listOf === tileId(view.tile)} onOpen={(open) => setListOf(open ? tileId(view.tile) : null)} onChoose={(key) => onChoose(view.tile, key)} onUpdateAll={() => onUpdateAll(view.tile)} />
                  );
                return (
                  <div
                    key={tileId(view.tile)}
                    className={`pd-board-tile pd-board-tile--${view.kind}`}
                    data-tile={tileId(view.tile)}
                    draggable={arrange}
                    tabIndex={arrange ? 0 : undefined}
                    onDragStart={arrange ? (e) => { drag.current = { group: g, tile: t }; e.dataTransfer.effectAllowed = 'move'; e.stopPropagation(); } : undefined}
                    onDragEnd={() => (drag.current = null)}
                    onDragOver={arrange ? (e) => e.preventDefault() : undefined}
                    onDrop={arrange ? (e) => dropOn(e, () => drag.current && move(drag.current, { group: g, tile: t })) : undefined}
                    onKeyDown={arrange ? (e: KeyboardEvent) => {
                      if (e.target !== e.currentTarget) return;
                      const by = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
                      if (e.key === 'Delete') remove(g, t);
                      else if (by && t + by >= 0 && t + by < group.tiles.length) move({ group: g, tile: t }, { group: g, tile: t + by });
                      else return;
                      e.preventDefault();
                      e.stopPropagation();
                    } : undefined}
                  >
                    {body}
                    {arrange && (
                      <button type="button" className="pd-board-remove" onClick={() => remove(g, t)} aria-label="Remove from dashboard" title="Remove from dashboard" data-testid="tile-remove">✕</button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
        {arrange && (
          <button type="button" className="pd-board-addgroup" onClick={() => groups([...dashboard.groups, { name: '', tiles: [] }])} data-testid="group-add">
            + Group
          </button>
        )}
      </div>
    </section>
  );
}

const dropOn = (e: DragEvent, run: () => void) => {
  e.preventDefault();
  e.stopPropagation();
  run();
};
const swap = <T,>(list: readonly T[], a: number, b: number): T[] => {
  const next = [...list];
  [next[a], next[b]] = [next[b], next[a]];
  return next;
};

/** One cue or folder as one key: its name on lines that never change its size, its state, and the
 *  press it takes now. */
function Key({ view, still, onPress, onOpen }: { view: Extract<TileView, { kind: 'key' }>; still: boolean; onPress: (action: 'take' | 'out') => void; onOpen: (() => void) | null }) {
  const { chip, action, word, note } = view.key;
  const changedAt = useRef(0);
  const shown = useRef(action);
  useEffect(() => {
    if (shown.current === action) return;
    // Sending in between is part of the same change.
    if (action !== null) changedAt.current = performance.now();
    shown.current = action;
  }, [action]);
  return (
    <div className={`pd-key${chip.live ? (view.here ? ' here' : ' live') : ''}${chip.gone ? ' gone' : ''}${note && !chip.gone ? ' noted' : ''}`} data-live={chip.live || undefined}>
      <button
        type="button"
        className="pd-key-press"
        disabled={still || !action}
        onClick={() => {
          if (!action || performance.now() - changedAt.current < SETTLE_MS) return;
          onPress(action);
        }}
        title={note ?? undefined}
        aria-label={action ? `${word} ${chip.name}` : `${chip.name}: ${note ?? word}`}
        data-testid="dashboard-key"
        data-action={action ?? 'none'}
        data-sends-first
      >
        <span className="pd-key-name">{chip.name}</span>
        {/* A gone target's name already says what happened to it. */}
        {!chip.gone && <span className="pd-key-foot">
          {chip.live && <span className="pd-key-air">● {view.here ? 'UP' : 'ON AIR'}</span>}
          <span className="pd-key-word">{note && !action ? note : action ? '' : word}</span>
          {view.shortcut ? <kbd>{view.shortcut}</kbd> : !chip.live && <span className="pd-key-mark">{view.mark}</span>}
        </span>}
      </button>
      {onOpen && !chip.gone && !still && (
        <button type="button" className="pd-key-open" onClick={onOpen} aria-label={`Preview and edit ${chip.name}`} title="Preview and edit" data-testid="dashboard-open">✎</button>
      )}
    </div>
  );
}

/** The records several graphics share: one press stages one for all of them, Update all airs it. A
 *  short list stands on the board. A long one opens over the rundown's column, so it moves no key. */
function Choice({ view, still, open, onOpen, onChoose, onUpdateAll }: { view: Extract<TileView, { kind: 'choice' }>; still: boolean; open: boolean; onOpen: (open: boolean) => void; onChoose: (key: (string | number)[]) => void; onUpdateAll: () => void }) {
  const { choice, name } = view;
  const [query, setQuery] = useState('');
  const records = matchRecords(choice.records, query);
  const waits = choice.waiting.length;
  const long = choice.records.length > FIND_ABOVE;
  const staged = choice.records.find((r) => r.staged);
  const close = () => { setQuery(''); onOpen(false); };
  const list = (
    <div className="pd-choice-list">
      {records.map((r) => (
        <button
          key={r.id}
          type="button"
          className={`pd-choice-item${r.staged ? ' staged' : ''}${r.aired ? ' aired' : ''}`}
          aria-pressed={r.staged}
          disabled={still}
          onClick={() => { onChoose(r.key); if (long) close(); }}
          data-testid="choice-item"
          data-aired={r.aired || undefined}
        >
          <span>{r.label}</span>
          {r.aired ? <small>{view.here ? 'UP' : 'ON AIR'}</small> : r.staged ? <small>READY</small> : null}
        </button>
      ))}
      {records.length === 0 && <p className="pd-board-gone">Nothing matches.</p>}
    </div>
  );
  return (
    <div className="pd-choice" data-testid="dashboard-choice">
      <div className="pd-choice-head">
        <strong>{name}</strong>
        {long && <button type="button" className="pd-choice-now" disabled={still} aria-expanded={open} onClick={() => (open ? close() : onOpen(true))} data-testid="choice-open">{staged?.label ?? 'Choose'}{staged?.aired ? ` ● ${view.here ? 'UP' : 'ON AIR'}` : ''} ▾</button>}
        {long && (
          <input
            type="search"
            value={query}
            disabled={still}
            placeholder="Find"
            aria-label={`Find in ${name}`}
            onFocus={(e) => { e.currentTarget.select(); onOpen(true); }}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') { close(); e.currentTarget.blur(); }
              // Enter stages the first match, as it selects one in the rundown's find. It airs nothing.
              if (e.key === 'Enter' && query.trim() && records[0]) { onChoose(records[0].key); close(); e.currentTarget.blur(); }
            }}
            data-testid="choice-find"
          />
        )}
        <button type="button" className={`pd-choice-update${waits ? ' due' : ''}`} disabled={still || waits === 0} onClick={onUpdateAll} title={waits ? choice.waiting.map((c) => c.label).join(', ') : undefined} data-testid="choice-update" data-sends-first>
          Update all{waits > 0 ? ` (${waits})` : ''}
        </button>
      </div>
      {choice.problem ? (
        <p className="pd-board-gone">{choice.problem}</p>
      ) : !long ? list : open && !still && (
        <div className="pd-choice-side" data-testid="choice-side">
          <div className="pd-board-editor-head"><strong>{name}</strong><button type="button" onClick={close}>Close</button></div>
          {list}
        </div>
      )}
    </div>
  );
}

/** A name box saved when it is left or on Enter; Escape puts the saved name back. */
function CommittedInput({ value, label, testid, onCommit }: { value: string; label: string; testid: string; onCommit: (value: string) => void }) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    if (text !== null && text.trim() !== value) onCommit(text.trim());
    setText(null);
  };
  return (
    <input
      className="pd-board-input"
      value={text ?? value}
      placeholder={label}
      aria-label={label}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') setText(null);
      }}
      data-testid={testid}
    />
  );
}

function ArmedDelete({ onDelete }: { onDelete: () => void }) {
  const [armed, setArmed] = useState(false);
  return (
    <button type="button" onClick={() => (armed ? onDelete() : setArmed(true))} onBlur={() => setArmed(false)} data-testid="dashboard-delete">
      {armed ? 'Delete dashboard?' : 'Delete'}
    </button>
  );
}

/** What a group can still take, found by typing. */
function AddTile({ options, onAdd }: { options: readonly AddOption[]; onAdd: (tile: DashboardTile) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const host = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!host.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);
  const words = query.trim().toLowerCase();
  const shown = options.filter((o) => `${o.label} ${o.group}`.toLowerCase().includes(words));
  return (
    <span className="pd-board-add" ref={host}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} data-testid="tile-add">+ Add</button>
      {open && (
        <div className="pd-board-addlist" data-testid="tile-options">
          <input type="search" autoFocus value={query} placeholder="Find" aria-label="Find something to add" onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } }} />
          <div>
            {(['Choices', 'Live controls', 'Folders', 'Cues'] as const).map((group) => {
              const rows = shown.filter((o) => o.group === group);
              return rows.length === 0 ? null : (
                <div key={group}>
                  <h4>{group}</h4>
                  {rows.map((o) => (
                    <button key={tileId(o.tile)} type="button" onClick={() => onAdd(o.tile)} data-testid="tile-option">{o.label}</button>
                  ))}
                </div>
              );
            })}
            {shown.length === 0 && <p className="pd-board-gone">Nothing more to add.</p>}
          </div>
        </div>
      )}
    </span>
  );
}
