export interface CueFields {
  label: string;
  note: string | null;
  values: Record<string, string>;
}

export interface DraftCommitId {
  stream: string;
  revision: number;
}

export interface DraftCommit {
  cueId: string;
  revision: number;
  text: CueFields;
  submitted: CueFields;
}

export function isCueDraftFields(value: unknown): value is CueFields {
  if (!value || typeof value !== 'object') return false;
  const { label, note, values } = value as Partial<CueFields>;
  return typeof label === 'string' && (note === null || typeof note === 'string')
    && !!values && typeof values === 'object' && !Array.isArray(values)
    && Object.values(values).every(field => typeof field === 'string');
}

/** What a tracked recovery writes over a stored cue whose text is `actual` (as `key` reads a text),
 *  or null to leave it. With no committed save of the typing, only over the text the typing started
 *  from. With one (`prior`), over that save's text, following it; or over a text a write that was not
 *  the typing's own moved a saved text to (`bases` after the first, control/cueDraft.ts `rebased`),
 *  where the typing is written whole, as the page's next save would have written it (#2885).
 *  `recovering` is the text an earlier recovery was writing over the first text as the page went
 *  (#2933). While no save of the typing has landed, whichever of the two the store holds, that text
 *  and what was typed since both stay. */
export function recoveredCueFields(
  edit: { bases: CueFields[]; fields: CueFields; recovering?: CueFields },
  prior: DraftCommit | undefined,
  actual: string,
  key: (text: CueFields) => string,
): CueFields | null {
  if (!prior) {
    const [first] = edit.bases, { recovering } = edit;
    if (!first || ![first, recovering].some(text => text && key(text) === actual)) return null;
    const kept = recovering ? followCueCommit(edit.fields, first, recovering) : edit.fields;
    return key(kept) === actual ? null : kept;
  }
  if (actual === key(edit.fields)) return null;
  if (key(prior.text) === actual) return followCueCommit(edit.fields, prior.submitted, prior.text);
  return edit.bases.slice(1).some(text => key(text) === actual) ? edit.fields : null;
}

/** A newer edit inherits accepted fields unless the operator changed them again. */
export function followCueCommit(fields: CueFields, submitted: CueFields, text: CueFields): CueFields {
  const values = { ...text.values };
  for (const [field, value] of Object.entries(fields.values)) {
    if (submitted.values[field] !== value) values[field] = value;
  }
  return {
    label: fields.label === submitted.label ? text.label : fields.label,
    note: fields.note === submitted.note ? text.note : fields.note,
    values,
  };
}
