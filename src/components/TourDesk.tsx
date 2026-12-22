import { useRef, useState } from 'react';
import { canPickFiles } from '../control/fileHandles';
import { pickTour, readTour, refreshTour, validateTour, type Tour } from '../control/tourFeed';
import { displayScore, rankedPlayers, tourRoles, type TourRole, type TourState } from '../control/tour';
import { FieldControl } from './fields/FieldControl';
import './tourDesk.css';

type Link = { name: string; url?: string; handleId?: string };
type Props = {
  state: TourState;
  scope: string;
  active: TourRole | null;
  live: TourRole[];
  changed: TourRole[];
  updateTargets: string[];
  onUpdateAll: () => Promise<void>;
  onSelect: (role: TourRole) => void;
  onAir: (role: TourRole, action: 'take' | 'out') => void;
  onStage: (next: TourState) => Promise<void>;
  readUrl?: (url: string, base: Tour) => Promise<Tour>;
  readOnly?: boolean;
};
function load(key: string): Link | null {
  try {
    const link = JSON.parse(localStorage.getItem(key) || 'null');
    return typeof link?.name === 'string' &&
      (typeof link.url === 'string' || typeof link.handleId === 'string')
      ? link
      : null;
  } catch {
    return null;
  }
}

function differences(a: Tour, b: Tour) {
  const changes: string[] = [];
  for (const p of b.players) {
    const old = a.players.find((o) => o.id === p.id);
    if (!old) changes.push('Added ' + p.name);
    else if (JSON.stringify(old) !== JSON.stringify(p)) {
      const diff = (['name', 'country', 'group', 'thru', 'score'] as const).filter((k) => old[k] !== p[k]);
      changes.push(
        p.name +
          ' · ' +
          diff
            .map((k) =>
              k === 'score'
                ? displayScore(old.score) + ' → ' + displayScore(p.score)
                : k + ' ' + old[k] + ' → ' + p[k],
            )
            .join(', '),
      );
    }
  }
  for (const p of a.players) if (!b.players.some((n) => n.id === p.id)) changes.push('Removed ' + p.name);
  for (const key of ['event', 'venue', 'round', 'hole', 'par', 'distance', 'message'] as const)
    if (a[key] !== b[key]) changes.push(key + ' · ' + b[key]);
  if (a.players.map((p) => p.id).join('\n') !== b.players.map((p) => p.id).join('\n'))
    changes.push('Card order changed');
  return changes;
}

export function TourDesk({
  state,
  scope,
  active,
  live,
  changed,
  updateTargets,
  onUpdateAll,
  onSelect,
  onAir,
  onStage,
  readUrl = readTour,
  readOnly,
}: Props) {
  const t = state.tour;
  const sorted = rankedPlayers(t);
  const player = sorted.find((p) => p.id === state.selected)!;
  const groups = [...new Set(t.players.map((p) => p.group))];
  const key = 'noacg-tour-link-' + scope;
  const [link, setLink] = useState(() => load(key));
  const [url, setUrl] = useState(link?.url ?? '');
  const [source, setSource] = useState(false);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [proposal, setProposal] = useState<{
    tour: Tour;
    name: string;
    link: Link | null;
    base: string;
  } | null>(null);
  const [draft, setDraft] = useState<{ values: Record<string, string>; base: string } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const base = JSON.stringify(state);
  const locked = busy || !!readOnly;
  const editing = locked || !!proposal || !!draft;
  async function run(fn: () => Promise<void>) {
    if (pending.current || readOnly) return;
    pending.current = true;
    setBusy(true);
    setProblem('');
    try {
      await fn();
    } catch (err) {
      setProblem((err as Error).message || 'Cannot stage this scorecard.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  function remember(next: Link | null) {
    setLink(next);
    try {
      if (next) localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
    } catch {
      setProblem('Connection available for this session only.');
    }
  }
  function offer(tour: Tour, name: string, link: Link | null = null) {
    setProposal({ tour, name, link, base });
    setSource(false);
  }
  function fetchLink(next: Link) {
    return run(async () =>
      offer(next.url ? await readUrl(next.url, t) : await refreshTour(next.handleId!, t), next.name, next),
    );
  }
  function stage(tour: Tour, selected = state.selected) {
    return onStage({ ...state, tour: validateTour(tour), selected });
  }
  function adjust(delta: number) {
    return run(() =>
      stage({
        ...t,
        players: t.players.map((p) => (p.id === player.id ? { ...p, score: p.score + delta } : p)),
      }),
    );
  }
  const input = (key: string, label: string, value: string, set: (v: string) => void) => (
    <label key={key}>
      {label}
      <FieldControl
        descriptor={{ kind: 'text', key, label, defaultValue: '' }}
        value={value}
        onChange={(v) => set(String(v))}
      />
    </label>
  );
  const fields = [
    'name',
    'country',
    'score',
    'thru',
    'group',
    'event',
    'round',
    'hole',
    'par',
    'distance',
    'venue',
    'message',
  ] as const;
  const selection = proposal?.tour.players.find((p) => p.id === state.selected) ?? proposal?.tour.players[0];
  return (
    <section className="tour-desk" aria-label="Disc golf dashboard">
      <div className="td-row">
        <strong>{t.event}</strong>
        <span>
          Round {t.round} · Hole {t.hole} / Par {t.par}
        </span>
        <div className="td-space" />
        {link && (
          <button disabled={editing} title={link.name} onClick={() => fetchLink(link)}>
            Refresh
          </button>
        )}
        <button
          disabled={editing}
          aria-expanded={source}
          onClick={() => {
            setProblem('');
            setSource(!source);
          }}
        >
          Data source
        </button>
        <button
          disabled={editing}
          onClick={() => {
            setSource(false);
            setProblem('');
            setDraft({
              values: Object.fromEntries(
                fields.map((k) => [
                  k,
                  String(k in player ? player[k as keyof typeof player] : t[k as keyof Tour]),
                ]),
              ),
              base,
            });
          }}
        >
          Edit card
        </button>
      </div>
      {source && (
        <div className="td-panel">
          <div className="td-row">
            <button disabled={locked} onClick={() => file.current?.click()}>
              Import file
            </button>
            <input
              hidden
              ref={file}
              type="file"
              aria-label="Scorecard file"
              accept=".xlsx,.json,.csv,.tsv"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void run(async () => offer(await readTour(f, t), f.name));
              }}
            />
            {canPickFiles() && (
              <button
                disabled={locked}
                onClick={() =>
                  run(async () => {
                    const result = await pickTour(t);
                    if (result)
                      offer(result.tour, result.name + (result.persisted ? '' : ' · session only'), {
                        handleId: result.handleId,
                        name: result.name,
                      });
                  })
                }
              >
                Link file
              </button>
            )}
            <span>Excel, CSV, TSV or JSON</span>
            {link && (
              <button
                disabled={locked}
                onClick={() => {
                  remember(null);
                  setUrl('');
                }}
              >
                Disconnect {link.name}
              </button>
            )}
          </div>
          <div className="td-row">
            {input('url', 'Public JSON URL', url, setUrl)}
            <button
              disabled={locked || !url.trim()}
              onClick={() => fetchLink({ url: url.trim(), name: 'JSON feed' })}
            >
              Read feed
            </button>
          </div>
          <small>
            Use a public address without secrets. Linked sources stay in this browser. Refresh reads a new
            copy.
          </small>
        </div>
      )}
      {proposal && (
        <div className="td-panel">
          <div className="td-row">
            <b>{proposal.name}</b> {proposal.tour.players.length} players <div className="td-space" />
            <button
              disabled={locked}
              onClick={() => {
                setProposal(null);
                setProblem('');
              }}
            >
              Cancel
            </button>
            <button
              className="td-primary"
              disabled={locked || proposal.base !== base}
              onClick={() =>
                run(async () => {
                  await stage(proposal.tour, selection!.id);
                  remember(proposal.link);
                  setProposal(null);
                })
              }
            >
              Stage scores
            </button>
          </div>
          <div className="td-changes">
            {differences(t, proposal.tour).join('   •   ') || 'Scores match the current card.'}
            {selection?.id !== state.selected && ' Selecting ' + selection?.name + '.'}
          </div>
        </div>
      )}
      {draft && (
        <div className="td-panel">
          <div className="td-fields">
            {fields.map((k) =>
              input(k, k, draft.values[k], (v) =>
                setDraft({ ...draft, values: { ...draft.values, [k]: v } }),
              ),
            )}
          </div>
          <div className="td-row">
            Broadcast copy only
            <div className="td-space" />
            <button
              disabled={locked}
              onClick={() => {
                setDraft(null);
                setProblem('');
              }}
            >
              Cancel
            </button>
            <button
              className="td-primary"
              disabled={locked || draft.base !== base}
              onClick={() =>
                run(async () => {
                  const { name, country, score, thru, group, ...event } = draft.values;
                  await stage(
                    validateTour({
                      ...event,
                      players: t.players.map((p) =>
                        p.id === player.id ? { id: p.id, name, country, score, thru, group } : p,
                      ),
                    }),
                  );
                  setDraft(null);
                })
              }
            >
              Stage edits
            </button>
          </div>
        </div>
      )}
      {(draft || proposal) && (draft || proposal)?.base !== base && (
        <div role="alert">Card changed. Cancel and try again.</div>
      )}
      {problem && <div role="alert">{problem}</div>}
      <div className="td-row td-players">
        <select
          aria-label="Playing group"
          disabled={editing}
          value={player.group}
          onChange={(e) => {
            const group = e.target.value;
            void run(() => stage(t, t.players.find((p) => p.group === group)!.id));
          }}
        >
          {groups.map((g) => (
            <option key={g} value={g}>
              Card {g}
            </option>
          ))}
        </select>
        {t.players
          .filter((p) => p.group === player.group)
          .map((p) => {
            const entry = sorted.find((r) => r.id === p.id)!;
            return (
              <button
                key={p.id}
                disabled={editing}
                aria-pressed={p.id === player.id}
                onClick={() => run(() => stage(t, p.id))}
              >
                <span>{entry.rank}</span>
                {p.name}
                <b>{entry.total}</b>
              </button>
            );
          })}
        <button
          disabled={editing}
          title="Subtract one stroke from the broadcast copy"
          onClick={() => adjust(-1)}
        >
          −1
        </button>
        <button disabled={editing} title="Add one stroke to the broadcast copy" onClick={() => adjust(1)}>
          +1
        </button>
      </div>
      <div className="td-grid">
        {tourRoles.map((role) => {
          const name = state.roles[role],
            air = live.includes(role);
          return (
            <div key={role} data-air={air} data-edited={air && changed.includes(role)}>
              <button title={'Preview ' + name} aria-pressed={role === active} onClick={() => onSelect(role)}>
                {name}
                {air && changed.includes(role) && (
                  <span title="Update required" aria-label="Edited" className="td-edited" />
                )}
              </button>
              <button
                disabled={busy}
                aria-label={(air ? 'Out ' : 'Take ') + name}
                onClick={() => onAir(role, air ? 'out' : 'take')}
              >
                {air ? 'Out' : 'Take'}
              </button>
            </div>
          );
        })}
      </div>
      {updateTargets.length > 1 && (
        <div className="td-row td-batch">
          <button
            className="td-update"
            disabled={editing}
            onClick={() => run(onUpdateAll)}
            aria-describedby={'td-targets-' + scope}
          >
            Update all ({updateTargets.length})
          </button>
          <span id={'td-targets-' + scope}>Scorecard changes only · {updateTargets.join(' + ')}</span>
        </div>
      )}
      <small aria-live="polite">
        {busy
          ? 'Working…'
          : readOnly
            ? 'Keep this draft to edit scores.'
            : (changed.length
                ? 'Select a marked graphic to update it separately. '
                : 'Changes stay in preview until you Take or Update. ') +
              (link ? 'Linked to ' + link.name + ' · manual refresh' : '')}
        {t.players.filter((p) => p.group === player.group).length > 4 &&
          ' Lead card shows the first four players.'}
      </small>
    </section>
  );
}
