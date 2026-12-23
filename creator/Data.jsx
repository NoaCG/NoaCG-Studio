import React, { useMemo, useRef, useState } from 'react';
import { checkedBoard, projectTour } from './delivery';
import { allowFile, canPickFiles, loadFileHandle, pickFile, saveFileHandle } from '../src/control/fileHandles';
import {
  applyTables,
  bindable,
  columnLimit,
  importedTable,
  newTable,
  readLocal,
  readJsonFile,
  rowLimit,
  sheetTable,
  suggestLinks,
} from './data';
import './data.css';

const pageSize = 4;
const pageOf = (table) => Math.max(0, Math.floor(table.rows.findIndex((r) => r.id === table.selected) / pageSize));

function reviewData(project, tables) {
  try {
    const next = applyTables(project, tables);
    if (next.board) checkedBoard(next);
    if (next.tour && !projectTour(next))
      throw Error('Keep tournament fields on their dashboard. Unlink the conflicting columns.');
    const changes = next.graphics.flatMap((graphic, i) => {
      const before = project.graphics[i];
      if (graphic === before) return [];
      return graphic.template.fields.flatMap((field, j) => {
        const original = before.template.fields[j];
        if (field === original || String(original.value ?? '') === field.value) return [];
        return [
          {
            graphic: graphic.id,
            name: graphic.template.name,
            field: field.field,
            label: field.title || field.field,
            before: String(original.value ?? ''),
            after: field.value,
          },
        ];
      });
    });
    return { next, changes };
  } catch (e) {
    return { error: e.message, changes: [] };
  }
}

// This entire dialog is a candidate. Refreshing a file, selecting a row or
// editing a cell never writes to the project until the operator explicitly saves.
export default function Data({ project, onSave, onClose, graphicId }) {
  const { graphics } = project;
  const [target, setTarget] = useState(graphicId);
  const graphic = graphics.find((g) => g.id === target) ?? graphics[0];
  const [tables, setTables] = useState(() => (project.tables?.length ? project.tables : [newTable(graphic)]));
  const [current, setCurrent] = useState(
    () => tables.find((t) => t.links.some((l) => l.graphicId === graphic?.id))?.id ?? tables[0].id,
  );
  const table = tables.find((t) => t.id === current);
  const [page, setPage] = useState(() => pageOf(table));
  const [sheet, setSheet] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pristine, setPristine] = useState(!project.tables?.length);
  const [deleting, setDeleting] = useState(false);
  const fileInput = useRef(null);
  const replacing = useRef(false);
  const pendingHandles = useRef(new Map());
  const fields = bindable(graphic);
  const start = page * pageSize;
  const review = useMemo(() => reviewData(project, tables), [project, tables]);

  function select(t) {
    setCurrent(t.id);
    setSheet(null);
    setPage(pageOf(t));
    setDeleting(false);
    setError('');
  }
  function stage(next) {
    setTables(next);
    setPristine(false);
    setError('');
    setDeleting(false);
  }
  function patch(changes) {
    stage(tables.map((t) => (t === table ? { ...t, ...changes } : t)));
  }
  function insert(next, refresh) {
    const others = pristine ? [] : tables;
    if (refresh) stage(tables.map((t) => (t === table ? next : t)));
    else stage([...others, graphic ? suggestLinks(next, graphic, others) : next]);
    select(next);
  }
  function assign(field, column, graphicId = graphic.id) {
    // A field follows exactly one table, even when the user changes its source.
    stage(
      tables.map((t) => {
        const links = t.links.filter((l) => l.graphicId !== graphicId || l.field !== field);
        if (column && table === t) links.push({ graphicId, field, column });
        return { ...t, links };
      }),
    );
  }
  function addRow() {
    const id = crypto.randomUUID();
    patch({ rows: [...table.rows, { id, values: {} }], selected: id });
    setPage(Math.floor(table.rows.length / pageSize));
  }
  function removeRow(id) {
    const rows = table.rows.filter((r) => r.id !== id);
    patch({ rows, selected: table.selected === id ? '' : table.selected });
    if (rows.length === start) setPage(page - 1);
  }
  function addColumn() {
    const i = table.nextColumn ?? table.columns.length;
    patch({ nextColumn: i + 1, columns: [...table.columns, { key: 'c' + i, label: 'Column ' + (i + 1) }] });
  }
  function removeColumn(column) {
    patch({
      columns: table.columns.filter((c) => c !== column),
      rows: table.rows.map((r) => {
        const values = { ...r.values };
        delete values[column.key];
        return { ...r, values };
      }),
    });
  }
  async function attempt(action) {
    setError('');
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setError(e?.message || 'Could not load this table.');
    } finally {
      setBusy(false);
    }
  }
  async function load(handle, refresh, handleId) {
    const previous = refresh ? table : undefined;
    const next = /\.json$/i.test(handle.name)
      ? await readJsonFile(handle, previous)
      : importedTable(await readLocal(handle), handle.name, previous, handleId);
    if (handleId) pendingHandles.current.set(handleId, handle);
    insert(next, refresh);
  }
  function choose(refresh) {
    replacing.current = refresh;
    fileInput.current.click();
  }
  async function link(refresh) {
    const chosen = await pickFile();
    if (!chosen) return;
    if ('error' in chosen) throw Error(chosen.error);
    await load(chosen.handle, refresh, 'creator-' + crypto.randomUUID());
  }
  async function refresh() {
    const id = table.source.handleId;
    const pending = pendingHandles.current.get(id);
    if (pending) return load(pending, true, id);
    const handle = await loadFileHandle(id);
    if (!handle) throw Error('This browser needs the original file. Choose Reconnect.');
    if (!(await allowFile(id))) throw Error('Read access is required. Choose Reconnect.');
    // Preserve the last accepted copy if any part of the read or mapping fails.
    await load(handle, true, id);
  }
  async function connectSheet(previous) {
    const next = await sheetTable(previous?.source.sheet ?? sheet, previous);
    insert(next, !!previous);
  }
  function save() {
    return attempt(async () => {
      if (review.error) throw Error(review.error);
      const result = await onSave(review.next);
      if (result === false) return;
      for (const { source } of tables) {
        const handle = pendingHandles.current.get(source?.handleId);
        if (handle) await saveFileHandle(source.handleId, handle);
      }
      onClose();
    });
  }

  return (
    <fieldset className="cd-data" disabled={busy}>
      <div className="cd-row">
        <select
          aria-label="Current table"
          value={current}
          onChange={(e) => select(tables.find((t) => t.id === e.target.value))}
        >
          {tables.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <button type="button" onClick={() => insert(newTable(), false)}>
          + Table
        </button>
        <input
          hidden
          ref={fileInput}
          aria-label="Import data file"
          type="file"
          accept=".csv,.tsv,.xlsx,.json"
          onChange={(e) => {
            const file = e.target.files[0];
            e.target.value = '';
            if (file) attempt(() => load({ name: file.name, getFile: async () => file }, replacing.current));
          }}
        />
        <button type="button" onClick={() => choose(false)}>
          Import CSV / Excel / JSON
        </button>
        {canPickFiles() && (
          <button type="button" onClick={() => attempt(() => link(false))}>
            Link local file
          </button>
        )}
        <button type="button" onClick={() => setSheet(sheet === null ? '' : null)}>
          Google Sheets
        </button>
      </div>
      {sheet !== null && (
        <div className="cd-row">
          <input
            aria-label="Public Google Sheets link"
            type="url"
            autoComplete="off"
            placeholder="Public Google Sheets link"
            value={sheet}
            onChange={(e) => setSheet(e.target.value)}
          />
          <button type="button" disabled={!sheet.trim()} onClick={() => attempt(() => connectSheet())}>
            Read sheet
          </button>
          <small>
            Use a public sheet. The tab reference stays in this local project. Without a tab ID the first sheet is used.
          </small>
        </div>
      )}

      <div className="cd-row">
        <input
          placeholder="Table name"
          maxLength={100}
          aria-label="Table name"
          value={table.name}
          onChange={(e) => patch({ name: e.target.value })}
        />
        <small>
          {table.rows.length} {table.rows.length === 1 ? 'row' : 'rows'}
        </small>
        {deleting ? (
          <>
            <button
              type="button"
              onClick={() => {
                const next = tables.filter((t) => t !== table);
                if (!next.length) next.push(newTable());
                stage(next);
                select(next[0]);
              }}
            >
              Remove table and links
            </button>
            <button type="button" onClick={() => setDeleting(false)}>
              Keep
            </button>
          </>
        ) : (
          <button type="button" className="cd-subtle" onClick={() => setDeleting(true)}>
            Remove table
          </button>
        )}
      </div>
      {table.source && (
        <div className="cd-row">
          <small>
            {table.source.handleId || table.source.sheet ? 'Linked' : 'Imported'} · {table.source.name} ·{' '}
            {new Date(table.source.readAt).toLocaleString()}
          </small>
          {table.source.sheet ? (
            <button type="button" onClick={() => attempt(() => connectSheet(table))}>
              Refresh
            </button>
          ) : table.source.handleId && canPickFiles() ? (
            <>
              <button type="button" onClick={() => attempt(refresh)}>
                Refresh
              </button>
              <button type="button" onClick={() => attempt(() => link(true))}>
                Reconnect
              </button>
            </>
          ) : (
            <button type="button" onClick={() => choose(true)}>
              Reload file
            </button>
          )}
          <button type="button" onClick={() => patch({ source: undefined, keyColumn: undefined })}>
            {table.source.studio ? 'Convert to local table' : 'Detach to edit'}
          </button>
        </div>
      )}
      {table.source?.studio ? (
        <small>Linked values keep their Studio paths. Converting to a local table gives them new paths.</small>
      ) : (
        table.source && (
          <div className="cd-row">
            <label htmlFor="cd-key">Match rows on refresh</label>
            <select
              id="cd-key"
              value={table.keyColumn ?? ''}
              onChange={(e) => patch({ keyColumn: e.target.value || undefined })}
            >
              <option value="">Entire row</option>
              {table.columns.map((c) => (
                <option key={c.key} value={c.key}>
                  By {c.label}
                </option>
              ))}
            </select>
            <small>{table.keyColumn ? 'Use a unique, permanent ID.' : 'Changed rows need a new selection.'}</small>
          </div>
        )
      )}
      <div className="cd-grid">
        <table>
          <thead>
            <tr>
              <th>Use</th>
              {table.columns.map((c, i) => (
                <th key={c.key}>
                  <div className="cd-cell">
                    <input
                      aria-label={'Column ' + (i + 1)}
                      value={c.label}
                      readOnly={!!table.source}
                      onChange={(e) =>
                        patch({
                          columns: table.columns.map((col) => (col === c ? { ...c, label: e.target.value } : col)),
                        })
                      }
                    />
                    {!table.source && table.columns.length > 1 && !table.links.some((l) => l.column === c.key) && (
                      <button type="button" aria-label={'Remove column ' + c.label} onClick={() => removeColumn(c)}>
                        ×
                      </button>
                    )}
                  </div>
                </th>
              ))}
              {!table.source && <th />}
            </tr>
          </thead>
          <tbody>
            {table.rows.slice(start, start + pageSize).map((r, at) => (
              <tr key={r.id} className={r.id === table.selected ? 'cd-selected' : ''}>
                <td>
                  <label className="cd-cell">
                    <input
                      type="radio"
                      name="creator-row"
                      aria-label={'Use row ' + (start + at + 1)}
                      checked={table.selected === r.id}
                      onChange={() => patch({ selected: r.id })}
                    />
                    {start + at + 1}
                  </label>
                </td>
                {table.columns.map((c) => (
                  <td key={c.key}>
                    <textarea
                      rows={1}
                      aria-label={c.label + ', row ' + (start + at + 1)}
                      value={r.values[c.key] ?? ''}
                      readOnly={!!table.source}
                      onChange={(e) =>
                        patch({
                          rows: table.rows.map((row) =>
                            row === r ? { ...row, values: { ...row.values, [c.key]: e.target.value } } : row,
                          ),
                        })
                      }
                    />
                  </td>
                ))}
                {!table.source && (
                  <td>
                    <button
                      type="button"
                      aria-label={'Remove row ' + (start + at + 1)}
                      disabled={table.rows.length === 1}
                      onClick={() => removeRow(r.id)}
                    >
                      ×
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="cd-row">
        {!table.source && (
          <>
            <button type="button" disabled={table.rows.length >= rowLimit} onClick={addRow}>
              + Row
            </button>
            <button type="button" disabled={table.columns.length >= columnLimit} onClick={addColumn}>
              + Column
            </button>
          </>
        )}
        {page !== pageOf(table) && table.selected && (
          <button type="button" onClick={() => setPage(pageOf(table))}>
            Show selected row
          </button>
        )}
        {table.rows.length > pageSize && (
          <>
            <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            <small>
              {start + 1}–{Math.min(start + pageSize, table.rows.length)} / {table.rows.length}
            </small>
            <button type="button" disabled={start + pageSize >= table.rows.length} onClick={() => setPage(page + 1)}>
              Next
            </button>
          </>
        )}
      </div>
      {!table.selected && <small className="cd-warn">Choose a row to continue.</small>}

      {graphic && (
        <>
          <div className="cd-row">
            <strong>Fill fields in</strong>
            <select aria-label="Graphic to connect" value={graphic.id} onChange={(e) => setTarget(e.target.value)}>
              {graphics.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.template.name}
                </option>
              ))}
            </select>
            <button type="button" onClick={() => patch({ links: suggestLinks(table, graphic, tables).links })}>
              Match names
            </button>
          </div>
          <div className="cd-links">
            {fields.map((f) => {
              const points = (l) => l.graphicId === graphic.id && l.field === f.key;
              const linked = tables.find((t) => t.links.some(points));
              const column = linked?.links.find(points)?.column;
              const elsewhere = linked && linked !== table;
              return (
                <label key={f.key}>
                  <span>{f.label}</span>
                  <select
                    aria-label={'Column for ' + f.label}
                    value={elsewhere ? 'other' : (column ?? '')}
                    onChange={(e) => assign(f.key, e.target.value)}
                  >
                    {elsewhere && (
                      <option disabled value="other">
                        From {linked.name}
                      </option>
                    )}
                    <option value="">Unlinked</option>
                    {table.columns.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
              );
            })}
            {!fields.length && <small>This graphic has no editable text or numbers.</small>}
          </div>
        </>
      )}

      {review.changes.length > 0 && (
        <details className="cd-review">
          <summary>
            Review {review.changes.length} field {review.changes.length === 1 ? 'change' : 'changes'}
          </summary>
          {review.changes.map((change) => (
            <div className="cd-row" key={change.graphic + '/' + change.field}>
              <div>
                <small>
                  {change.name} · {change.label}
                </small>
                <div>
                  {change.before || '(empty)'} → {change.after || '(empty)'}
                </div>
              </div>
              <button type="button" onClick={() => assign(change.field, '', change.graphic)}>
                Keep current and unlink
              </button>
            </div>
          ))}
        </details>
      )}
      <small>Only linked cells in selected rows go to Studio. Saving changes this draft only.</small>
      {(error || review.error) && (
        <div role="alert" className="cd-warn">
          {error || review.error}
        </div>
      )}
      <div className="cd-row cd-end">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="cd-save" disabled={!!review.error} onClick={save}>
          {busy ? 'Working…' : 'Save data'}
        </button>
      </div>
    </fieldset>
  );
}
