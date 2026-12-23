import { useId, useRef, useState } from 'react';
import { readShowBoard, type ShowBoard } from '../control/showBoard';
import './productionBoard.css';

type Props = {
  id?: string;
  board: ShowBoard;
  active: string | null;
  live: string[];
  changed: string[];
  updateTargets: string[];
  onSelect: (graphic: string) => void;
  onAir: (graphic: string, action: 'take' | 'out') => void;
  onStage: (board: ShowBoard) => Promise<void>;
  onUpdateAll: () => Promise<void>;
  readOnly?: boolean;
};

type Proposal = { board: ShowBoard; name: string; base: string; changes: string[] };

// A feed may replace the records only. In particular it cannot remap a button,
// install a new map or choose which record the operator is previewing.
async function reviewFile(file: File, board: ShowBoard, base: string): Promise<Proposal> {
  if (file.size > 2 * 1024 * 1024) throw Error('Choose a JSON file smaller than 2 MB.');
  let records;
  try {
    const data = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
    records = Array.isArray(data) ? data : data?.records;
  } catch {
    throw Error('Could not read the file. Choose a JSON file with a list of records.');
  }
  if (!Array.isArray(records) || !records.length) throw Error('No records found. Check the JSON file.');
  const selected = records.some((item) => item?.id === board.selected) ? board.selected : records[0]?.id;
  const next = readShowBoard({ ...board, records, selected });
  if (!next) throw Error('These records do not match this board. Check their IDs, labels and values.');

  const previous = new Map(board.records.map((r) => [r.id, r]));
  const changes: string[] = [];
  for (const row of next.records) {
    const prior = previous.get(row.id);
    previous.delete(row.id);
    const fields = new Set([...Object.keys(prior?.values ?? {}), ...Object.keys(row.values)]);
    const diff: string[] = [];
    if (!prior) diff.push('Added');
    else if (prior.label !== row.label) diff.push(prior.label + ' → ' + row.label);
    for (const field of fields) {
      const was = prior?.values[field];
      const now = row.values[field];
      if (was !== now) diff.push(field + ' ' + (was || '(empty)') + ' → ' + (now || '(empty)'));
    }
    if (diff.length) changes.push(row.label + ' · ' + diff.join(', '));
  }
  for (const old of previous.values()) changes.push('Removed ' + old.label);
  if (!changes.length && next.records.some((r, i) => board.records[i]?.id !== r.id)) {
    changes.push('Record order changed');
  }
  return { board: next, name: file.name, base, changes };
}

function RecordMap({
  board,
  disabled,
  choose,
}: {
  board: ShowBoard;
  disabled: boolean;
  choose: (id: string) => void;
}) {
  const map = board.map;
  if (!map) return null;
  const labels = new Map(board.records.map((r) => [r.id, r.label]));
  // Only geometry and text from the checked board reach the DOM.
  return (
    <svg
      className="pb-map"
      role="group"
      aria-label={board.selector + ' map'}
      viewBox={`0 0 ${map.width} ${map.height}`}
    >
      {map.regions.map(({ id, path, x, y, short }) => {
        const label = labels.get(id);
        const blocked = disabled || !label;
        return (
          <g
            key={id}
            role="button"
            aria-label={'Map · ' + (label || short)}
            data-region={id}
            aria-pressed={id === board.selected}
            aria-disabled={blocked}
            tabIndex={blocked ? -1 : 0}
            onClick={() => {
              if (!blocked) choose(id);
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== ' ') return;
              e.preventDefault();
              e.stopPropagation();
              if (!e.repeat && !blocked) choose(id);
            }}
          >
            <title>{label || short}</title>
            <path d={path} vectorEffect="non-scaling-stroke" />
            <text
              x={x}
              y={y}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={Math.min(map.width / 22, map.height / 12)}
            >
              {short}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function ProductionBoard({
  id,
  board,
  active,
  live,
  changed,
  updateTargets,
  onSelect,
  onAir,
  onStage,
  onUpdateAll,
  readOnly,
}: Props) {
  const file = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const targetsId = useId();
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const base = JSON.stringify(board);
  const selected = board.records.find((row) => row.id === board.selected);
  const stale = proposal && proposal.base !== base;
  const locked = busy || !!readOnly;
  const editing = locked || !!proposal;
  const groups = new Map<string, ShowBoard['controls']>();
  for (const control of board.controls) {
    const items = groups.get(control.group);
    if (items) items.push(control);
    else groups.set(control.group, [control]);
  }
  async function run(work: () => Promise<void>) {
    if (pending.current || readOnly) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The board could not be updated.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  function choose(id: string) {
    if (editing || board.selected === id) return;
    void run(() => onStage({ ...board, selected: id }));
  }
  return (
    <section
      id={id}
      className="production-board"
      aria-label={board.title}
      onKeyDown={(event) => {
        // Holding Return must never take a graphic and immediately toggle it back off.
        if (event.repeat && event.key === 'Enter') event.preventDefault();
      }}
    >
      <div className="pb-head">
        <strong>{board.title}</strong>
        <span role="status">
          {busy ? 'Working…' : readOnly ? 'Keep the draft to edit.' : 'Staged · ' + selected?.label}
        </span>
        <button
          type="button"
          disabled={editing}
          onClick={() => file.current?.click()}
          title="Review a local JSON file"
        >
          Import JSON
        </button>
        <input
          hidden
          ref={file}
          type="file"
          accept=".json,application/json"
          aria-label="Results file"
          disabled={editing}
          onChange={(e) => {
            const chosen = e.target.files?.[0];
            e.target.value = '';
            if (chosen) void run(async () => setProposal(await reviewFile(chosen, board, base)));
          }}
        />
      </div>
      {proposal && (
        <div className="pb-review" role="group" aria-label="Review results">
          <div className="pb-head">
            <b>{proposal.name}</b>
            <span>{proposal.board.records.length} records</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setProposal(null);
                setError('');
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="pb-stage"
              disabled={locked || !!stale || !proposal.changes.length}
              onClick={() =>
                run(async () => {
                  await onStage(proposal.board);
                  setProposal(null);
                })
              }
            >
              Stage results
            </button>
          </div>
          {stale ? (
            <div role="alert">The board changed. Cancel and review the file again.</div>
          ) : (
            <>
              {board.selected !== proposal.board.selected && (
                <div>The selection was removed. Staging selects {proposal.board.records[0].label}.</div>
              )}
              <div className="pb-diff">
                {proposal.changes.map((change, i) => (
                  <div key={i}>{change}</div>
                ))}
                {!proposal.changes.length && 'These results match the current board.'}
              </div>
            </>
          )}
        </div>
      )}
      {error && <div role="alert">{error}</div>}
      <div className="pb-body" data-map={!!board.map}>
        <RecordMap board={board} disabled={editing} choose={choose} />
        <div className="pb-panel">
          <div className="pb-records" role="group" aria-label={board.selector}>
            <span>{board.selector}</span>
            {board.records.map((row) => (
              <button
                type="button"
                key={row.id}
                disabled={!!readOnly || !!proposal}
                aria-disabled={editing}
                aria-pressed={row.id === board.selected}
                onClick={() => choose(row.id)}
              >
                {row.label}
              </button>
            ))}
          </div>
          {[...groups].map(([group, items]) => (
            <div className="pb-group" role="group" aria-label={group || 'Graphics'} key={group}>
              {group && <span>{group}</span>}
              <div className="pb-grid">
                {items.map(({ graphic, label }) => {
                  const air = live.includes(graphic);
                  const edited = air && changed.includes(graphic);
                  return (
                    <div className="pb-control" data-air={air} data-edited={edited} key={graphic}>
                      <button
                        type="button"
                        aria-label={'Preview ' + label}
                        title={'Preview ' + graphic}
                        aria-description={edited ? 'Changed since Take' : undefined}
                        aria-pressed={active === graphic}
                        onClick={() => onSelect(graphic)}
                      >
                        {label}
                        {edited && <i title="Update required" aria-label="Edited" />}
                      </button>
                      <button
                        type="button"
                        aria-label={(air ? 'Out ' : 'Take ') + label}
                        disabled={!air && (busy || !!proposal)}
                        onClick={() => onAir(graphic, air ? 'out' : 'take')}
                      >
                        {air ? 'Out' : 'Take'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
      {updateTargets.length > 1 ? (
        <div className="pb-batch">
          <button
            type="button"
            disabled={editing}
            aria-describedby={targetsId}
            onClick={() => run(onUpdateAll)}
          >
            Update all ({updateTargets.length})
          </button>
          <span id={targetsId}>{updateTargets.join(' · ')}</span>
        </div>
      ) : (
        changed.some((name) => live.includes(name)) && <small>Preview a marked graphic to update it.</small>
      )}
    </section>
  );
}
