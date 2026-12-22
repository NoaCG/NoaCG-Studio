import { useState } from 'react';
import { matchDecision, matchRows, type MatchBoardSpec } from '../control/matchBoard';
import './matchBoard.css';

type Values = Record<string, string>;
type Pending = { key: string; side: 'A' | 'B' | ''; snapshot: string };

/** Both surfaces stage a cue edit. Only the disposable test output can follow immediately. */
export function MatchBoard({
  spec,
  values,
  onEdit,
  bound = {},
  follow = false,
}: {
  spec: MatchBoardSpec;
  values: Values;
  onEdit: (patch: Values) => void;
  bound?: Record<string, unknown>;
  follow?: boolean;
}) {
  const rows = matchRows(spec, values);
  const next = rows.find((m) => m.a && m.b && !m.result);
  const complete = rows.filter((m) => m.result);
  const [pending, confirm] = useState<Pending | null>(null);
  const snapshot = JSON.stringify([spec, values]);
  const intent = pending?.snapshot === snapshot ? pending : null;
  const decision = intent && matchDecision(spec, values, intent.key, intent.side);
  const current = rows.find((m) => m.key === intent?.key);
  const locked = rows.some((m) => Object.prototype.hasOwnProperty.call(bound, m.key));
  function choose(key: string, side: 'A' | 'B' | '') {
    const plan = matchDecision(spec, values, key, side);
    if (!plan || locked) return;
    if (values[key] || plan.cleared.length) confirm({ key, side, snapshot });
    else onEdit(plan.patch);
  }
  return (
    <section className="match-board" aria-label={spec.title}>
      <div className="match-head">
        <strong>{spec.title}</strong>
        <span>
          {complete.length} of {rows.filter((m) => m.available).length} decided
        </span>
        <span role="status">
          {locked
            ? 'Results linked to data'
            : next
              ? 'Next · ' + next.name
              : rows.every((m) => !m.available || m.result)
                ? 'Champion · ' + complete[complete.length - 1]?.winner
                : 'Waiting for teams'}
        </span>
      </div>
      {current && decision && intent && !locked && (
        <div className="match-confirm" role="group" aria-label="Review correction">
          <div>
            <strong>
              {current.name} ·{' '}
              {intent.side ? 'Winner → ' + (intent.side === 'A' ? current.a : current.b) : 'Clear result?'}
            </strong>
            {!!decision.cleared.length && <span>Also clears {decision.cleared.join(', ')}</span>}
          </div>
          <button type="button" onClick={() => confirm(null)}>
            Cancel
          </button>
          <button
            type="button"
            className="match-apply"
            onClick={() => {
              confirm(null);
              onEdit(decision.patch);
            }}
          >
            Confirm correction
          </button>
        </div>
      )}
      <div className="match-grid">
        {rows.map((m, i) => (
          <div key={m.key} className={'match-card' + (m === next ? ' match-next' : '')}>
            <div className="match-label">
              <small>{String(i + 1).padStart(2, '0')}</small> {m.name}
            </div>
            {(['A', 'B'] as const).map((side) => {
              const team = side === 'A' ? m.a : m.b;
              const won = m.result === side;
              const label = won ? 'Clear ' + m.name : m.name + ' · ' + team + ' wins';
              return (
                <button
                  type="button"
                  key={side}
                  data-match-action={'winner:' + m.key + ':' + side}
                  disabled={!!intent || locked || !m.a || !m.b}
                  aria-label={label}
                  title={label}
                  aria-pressed={won}
                  onClick={() => choose(m.key, won ? '' : side)}
                >
                  <span>{team || (m.available ? 'TBD' : 'If required')}</span>
                  <b>{won ? '✓' : ''}</b>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <div className="match-note">
        {locked
          ? 'Edit results in the connected source.'
          : follow
            ? 'Select a winner to update test output. Choose another team to correct it.'
            : 'Select a winner to stage a result. Choose another team to correct it.'}
      </div>
    </section>
  );
}
