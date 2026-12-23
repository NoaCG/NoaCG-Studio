import React, { useEffect, useMemo, useRef, useState } from 'react';
import { validate } from '../src/bridge/bridgeApi';
import { defaultData, stressData } from '../src/validation/stressValues';
import { nameStressData } from '../src/validation/adaptiveLayout';
import { boardFields } from '../src/control/showBoard';
import { forDelivery, projectBoard } from './delivery';
import { Frame } from './frames';

// Both the proposal and export dialogs use the bridge's real Studio verdict.
// Previewing another value never edits a field, stages a cue or contacts an agent.
export function useStudioChecks(project, affected) {
  const graphics = affected ? project.graphics.filter((g) => affected.includes(g.id)) : project.graphics;
  const board = useMemo(() => projectBoard(project), [project]);
  const [results, setResults] = useState([]);
  const [progress, setProgress] = useState('');
  const [stopped, setStopped] = useState(false);
  const current = useRef(null);
  function stop() {
    if (current.current) current.current.cancelled = true;
  }
  useEffect(() => stop, []);
  async function run() {
    if (current.current) return;
    const job = { cancelled: false };
    current.current = job;
    setResults([]);
    setStopped(false);
    try {
      for (const [index, g] of graphics.entries()) {
        if (job.cancelled) break;
        setProgress('Checking ' + (index + 1) + ' of ' + graphics.length + ' · ' + g.template.name);
        let row;
        try {
          const template = forDelivery(g.template);
          const result = await validate(template);
          const issues = [...result.merged.errors, ...result.merged.warnings];
          const skipped =
            result.benchSkipped || !result.bench || issues.some((i) => i.rule === 'bench-skipped');
          const ok = !!(result.ok && result.bench?.ok && !skipped);
          const fit = result.readiness.some(
            (r) => ['legibility', 'stress', 'layout'].includes(r.id) && ['warn', 'fail'].includes(r.state),
          );
          const notes = [result.benchSkipped, ...issues.map((i) => i.message)].filter(Boolean);
          row = {
            id: g.id,
            name: g.template.name,
            ok,
            notes,
            template: skipped ? null : template,
            label: skipped
              ? 'Not tested'
              : !ok
                ? 'Check required'
                : fit
                  ? 'Review fit'
                  : notes.length
                    ? 'Review notes'
                    : 'Passed',
          };
        } catch (e) {
          row = { id: g.id, name: g.template.name, ok: false, label: 'Not tested', notes: [e.message] };
        }
        if (!job.cancelled) setResults((old) => [...old, row]);
      }
    } finally {
      current.current = null;
      setProgress('');
      setStopped(job.cancelled);
    }
  }
  return { results, progress, run, stop, stopped, board };
}

function Comparison({ row, onPrepare, pending, board, selected, selectRecord }) {
  const linked = board?.controls.some((c) => c.graphic === row.name);
  const [sample, choose] = useState(linked && selected ? 'Record' : 'Current');
  const template = row.template;
  const names = template && nameStressData(template);
  let values;
  if (sample === 'Long text') values = stressData(template);
  if (sample === 'Long labels') values = names;
  if (template && sample === 'Record')
    values = { ...defaultData(template), ...boardFields({ ...board, selected }, row.name) };
  return (
    <section className="fitComparison" aria-label={'Review ' + row.name}>
      {template && (
        <>
          <div role="group" aria-label="Sample data" className="fitSamples">
            {['Current', 'Long text', ...(names ? ['Long labels'] : [])].map((label) => (
              <button
                key={label}
                aria-pressed={sample === label}
                onClick={() => {
                  choose(label);
                  selectRecord('');
                }}
              >
                {label}
              </button>
            ))}
            {linked && (
              <select
                aria-label="Preview dashboard record"
                value={sample === 'Record' ? selected : ''}
                onChange={(e) => {
                  selectRecord(e.target.value);
                  choose(e.target.value ? 'Record' : 'Current');
                }}
              >
                <option value="">Try a dashboard record…</option>
                {board.records.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            )}
          </div>
          <Frame key={sample + selected} template={template} data={values} />
          <small>
            {sample === 'Current'
              ? 'Current graphic defaults.'
              : sample === 'Record'
                ? 'Preview only. Checks use the graphic defaults and generated data. The dashboard selection stays unchanged.'
                : 'Temporary test values. Your draft stays unchanged.'}
          </small>
        </>
      )}
      {row.notes.length > 0 && (
        <ul>
          {row.notes.map((note, i) => (
            <li key={i}>{note}</li>
          ))}
        </ul>
      )}
      {template && row.notes.length > 0 && (
        <div className="flex wrap">
          <button className="secondary" onClick={() => onPrepare(row)}>
            {pending ? 'Keep draft and prepare message' : 'Prepare agent message'}
          </button>
          <small>Review the message before sending.</small>
        </div>
      )}
    </section>
  );
}

export function StudioChecks({ checks, onPrepare, onRepair, pending = false, disabled = false }) {
  const { results, progress, run, stop, stopped } = checks;
  const [active, select] = useState(null);
  const reviewable = results.filter((r) => r.template);
  const mapped = checks.board?.records.length || 0;
  const [selected, selectRecord] = useState('');
  return (
    <>
      <div className="flex wrap">
        {progress ? (
          <>
            <span className="spacer" role="status">
              {progress}
            </span>
            <button className="secondary" onClick={stop}>
              Stop checks
            </button>
          </>
        ) : (
          <button
            className="secondary"
            disabled={disabled}
            onClick={() => {
              select(null);
              selectRecord('');
              run();
            }}
          >
            Run Studio checks
          </button>
        )}
        {stopped && <small role="status">Checks stopped. Results are incomplete.</small>}
      </div>
      {onRepair && !progress && !stopped && reviewable.length > 0 && (
        <details className="repairOffer">
          <summary>Review layouts with Codex</summary>
          <p>
            Send {reviewable.length} {reviewable.length === 1 ? 'graphic' : 'graphics'} to Codex · ChatGPT for
            visual review and layout fixes. Uses your plan, one request per graphic. You decide what to keep.
          </p>
          {mapped > 0 && (
            <p>
              Includes mapped values for {mapped > 4 ? 'the first 4 of ' + mapped : 'all ' + mapped} dashboard
              records.
            </p>
          )}
          {reviewable.length < results.length && <p>Untested graphics will be skipped.</p>}
          <button
            className="secondary"
            disabled={disabled}
            onClick={() => onRepair(reviewable, checks.board)}
          >
            Review and repair
          </button>
        </details>
      )}
      {!!results.length && (
        <div className="fitResults">
          {results.map((row) => (
            <React.Fragment key={row.id}>
              <button
                className="fitResult"
                aria-expanded={active === row.id}
                onClick={() => select(active === row.id ? null : row.id)}
              >
                <span>{row.name}</span>
                <b data-clean={row.label === 'Passed'}>
                  {row.label}
                  {row.notes.length ? ' (' + row.notes.length + ')' : ''}
                </b>
                <span aria-hidden="true">{active === row.id ? '−' : '+'}</span>
              </button>
              {active === row.id && (
                <Comparison
                  board={checks.board}
                  selected={selected}
                  selectRecord={selectRecord}
                  row={row}
                  onPrepare={onPrepare}
                  pending={pending}
                />
              )}
            </React.Fragment>
          ))}
        </div>
      )}
    </>
  );
}

export function DraftChecks({ proposal, onPrepare, onRepair }) {
  const checks = useStudioChecks(proposal.project, proposal.affected);
  const started = useRef(false);
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      checks.run();
    }
  }, []);
  return (
    <>
      <p>
        Check changed graphics in Studio’s renderer. Open a result to compare the original with longer text.
      </p>
      <StudioChecks checks={checks} onPrepare={onPrepare} onRepair={onRepair} pending />
    </>
  );
}
