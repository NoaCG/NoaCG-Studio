// A template's SPX DataFields as field descriptors (./fieldModel.ts). Here and not in control/controlModel.ts,
// which gives them out again, because the merge of two saves reads them too (./rowChoice.ts).

import type { SpxField } from './types';
import type { FieldDescriptor, FieldKind } from './fieldModel';

/** Map an SPX ftype to a control kind. The non-data ftypes carry no control at all.
 *  Exported for the OGraf exporter, which records the kind as a per-property vendor hint so
 *  the standard's 3-way type collapse (string/number/boolean) can be undone on the way back
 *  (control/ografContract.ts) - one mapping, read from both directions. */
export function kindForField(f: SpxField): FieldKind | null {
  switch (f.ftype) {
    case 'textfield':
      return 'text';
    case 'textarea':
      return 'lines'; // our data-driven fields are line lists (ticker items, credits, schedule…)
    case 'number':
      return 'number';
    case 'filelist':
      return 'image';
    case 'dropdown':
      return 'select';
    case 'checkbox':
      return 'toggle';
    case 'color':
      return 'color';
    // An input-only value (a countdown's duration). SPX hides it from the operator, but the
    // Data panel still edits it — see includeHidden below.
    case 'hidden':
      return 'text';
    default:
      return null; // instruction, caption, button, divider, spacer
  }
}

/**
 * The descriptors for a template's editable fields.
 *
 * `includeHidden` is what separates the two SPX surfaces: the operator panels (the Control tab
 * and the exported controlpanel.html) show what SPX shows and so skip `hidden` fields, while
 * the Data panel edits them too — a hidden field carries a real input value (a countdown's
 * duration) that has to be testable in the editor.
 */
export function fieldDescriptors(
  fields: SpxField[],
  { includeHidden = false }: { includeHidden?: boolean } = {},
): FieldDescriptor[] {
  const out: FieldDescriptor[] = [];
  for (const f of fields) {
    if (f.ftype === 'hidden' && !includeHidden) continue;
    const kind = kindForField(f);
    if (!kind) continue;
    out.push({
      key: f.field,
      label: f.title || f.field,
      kind,
      defaultValue: f.value, // the definition default — the per-field Reset target
      options: f.items?.map((it) => ({ label: it.text, value: it.value })),
    });
  }
  return out;
}
