// The box that says who is lit in a list (control/litNames.ts): a name of the list, with − and + to the
// one before and after it. A press offers every name and typing narrows them. The exported operator pages
// draw the same one (control/litNamesPageJs.ts).

import { useEffect, useId, useRef, useState } from 'react';
import { litBoxes, nameMarked, namesShown, type LitNames } from '../../control/litNames';

export function NameBox({ label, names, value, onChange, testId, boxKey = '' }: {
  label: string;
  names: LitNames;
  value: string;
  onChange: (value: string) => void;
  testId?: string;
  /** The cue and the field, as an edit of the list names this box (`withLitName`). */
  boxKey?: string;
}) {
  const id = useId();
  // What is being typed, null between edits: nothing of it is the value before it is a name of the list.
  const [draft, setDraft] = useState<string | null>(null);
  const [marked, setMarked] = useState<number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const open = marked !== null;
  const offers = litBoxes.offers(names.text, names.reading);
  const shown = namesShown(offers, draft);

  useEffect(() => {
    if (open) list.current?.scrollIntoView({ block: 'nearest' });
  }, [open]);
  useEffect(() => {
    if (open) list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [open, marked]);

  const close = () => {
    setDraft(null);
    setMarked(null);
  };
  const write = (next: string | null) => {
    close();
    if (next !== null && next !== value) onChange(next);
  };
  const leave = () => write(draft === null ? null : litBoxes.typed(names.text, draft, names.reading));
  const show = () => setMarked(litBoxes.at(names.text, value, names.reading));
  const step = (dir: number) => write(litBoxes.step(boxKey, names.text, value, dir, names.reading));

  return (
    <div className="ctl-stepper ctl-names">
      <button type="button" className="ctl-step" data-held-runs="" title="Previous name" onClick={() => step(-1)}>−</button>
      <input
        className="ctl-num"
        type="text"
        role="combobox"
        aria-label={label}
        aria-expanded={open && shown.length > 0}
        aria-controls={id}
        aria-activedescendant={open && shown[marked] !== undefined ? `${id}-${marked}` : undefined}
        autoComplete="off"
        spellCheck={false}
        value={draft ?? litBoxes.shown(names.text, value, names.reading)}
        data-testid={testId}
        onClick={(e) => {
          if (draft !== null) return;
          e.currentTarget.select();
          show();
        }}
        onChange={(e) => {
          setDraft(e.target.value);
          setMarked(nameMarked(namesShown(offers, e.target.value), e.target.value, litBoxes.typed(names.text, e.target.value, names.reading)));
        }}
        // Another window in front takes nothing: the edit goes on when this one is back.
        onBlur={(e) => { if (document.activeElement !== e.currentTarget) leave(); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (!open) show();
            else if (shown.length > 0) setMarked(Math.max(0, Math.min(marked + (e.key === 'ArrowDown' ? 1 : -1), shown.length - 1)));
          } else if (e.key === 'Enter' && open) {
            e.preventDefault();
            if (shown[marked] !== undefined) write(shown[marked]);
            else leave();
          } else if (e.key === 'Escape' && open) {
            // It closes the list alone: nothing under it takes the key too.
            e.preventDefault();
            e.stopPropagation();
            close();
          }
        }}
      />
      <button type="button" className="ctl-step" data-held-runs="" title="Next name" onClick={() => step(1)}>+</button>
      {open && shown.length > 0 && (
        // A press here leaves the focus in the box, which would take the edit back first.
        <div ref={list} id={id} className="ctl-names-list" role="listbox" aria-label={label} onMouseDown={(e) => e.preventDefault()}>
          {shown.map((name, i) => (
            <div key={i} id={`${id}-${i}`} role="option" aria-selected={i === marked} onClick={() => write(name)}>{name}</div>
          ))}
        </div>
      )}
    </div>
  );
}
