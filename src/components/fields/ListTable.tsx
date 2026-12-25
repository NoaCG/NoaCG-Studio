// A list box as a table (control/listTable.ts), where its title names the columns. The exported
// operator pages draw the same one (control/fieldTablePageJs.ts).

import { useState } from 'react';
import { listEdits } from '../../control/listTable';

export function ListTable({ label, columns, value, onChange, testId }: {
  label: string;
  columns: string[];
  value: string;
  onChange: (value: string) => void;
  testId?: string;
}) {
  const edits = listEdits(columns.length);
  const rows = edits.rows(value);
  // The row being typed in stays, when it and those above it are empty for a moment.
  const [typedIn, setTypedIn] = useState(-1);
  const drawn = [...rows];
  while (drawn.length <= Math.max(rows.length, typedIn)) drawn.push(columns.map(() => ''));
  return (
    <div className="ctl-table ctl-list" role="group" aria-label={label} data-testid={testId}>
      <table>
        <thead>
          <tr>{columns.map((column, i) => <th key={i} scope="col">{column}</th>)}<td /></tr>
        </thead>
        <tbody>
          {/* The last row is empty: typing in it adds one, and it keeps its box while it does. */}
          {drawn.map((cells, row) => (
            <tr key={row} onFocus={() => setTypedIn(row)} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setTypedIn(-1)}>
              {cells.map((cell, col) => (
                <td key={col}>
                  <input
                    type="text"
                    aria-label={`${columns[col]}, row ${row + 1}`}
                    value={cell}
                    onChange={(e) => onChange(edits.set(value, row, col, e.target.value))}
                    onPaste={(e) => {
                      const next = edits.paste(value, row, col, e.clipboardData.getData('text'));
                      if (next === null) return;
                      e.preventDefault();
                      onChange(next);
                    }}
                  />
                </td>
              ))}
              <td className="ctl-list-end">
                {row < rows.length && <button type="button" title="Remove this row" aria-label={`Remove row ${row + 1}`} onClick={() => onChange(edits.remove(value, row))}>✕</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
