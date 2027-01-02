import { useMemo, useRef } from 'react';
import { uniqueAssetPath } from '../../../assets/assetUtils';
import { importImageFile } from '../../../assets/imageImport';
import { headedColumns, listShapeOf } from '../../../control/listShapes';
import { listColumns, listLabel } from '../../../control/listTable';
import { fieldPlanOf, type FieldPlan, type TemplateVariant } from '../../../model/wizard';
import { offeredTypeOptions, setupDefaults, setupFields } from '../../../templates/types/graphicType';
import { typeById } from '../../../templates/types/registry';
import { FieldControl } from '../../fields/FieldControl';
import type { DraftPatch, WizardDraft } from '../draft';

interface Props {
  variant: TemplateVariant;
  draft: WizardDraft;
  onDraft: (patch: DraftPatch) => void;
}

/** Step 3 — the data fields: the visible text lines plus the design's logo slot, offered
 *  EXACTLY as the design's field plan declares (fieldPlanOf, docs/GOALS_ARCHIVE.md "Student
 *  release" step 5): the standard contract adds/removes lines, a fixed contract edits but
 *  never restructures, and a list design gets ONE control over its one source field - a rows
 *  editor when a line is an item, a paste box when the lines have structure across them.
 *  (An imported design never reaches this step: it creates bare from the Design step and
 *  its fields are added in the editor's Data tab as real placed layers.) */
export default function FieldsStep({ variant, draft, onDraft }: Props) {
  const lines = draft.lines;
  const plan = fieldPlanOf(variant);
  // The design's SETUP values - the non-line decisions that belong to building the graphic
  // rather than to running it (setupFields derives that from the machine: a field an operator
  // event carries as payload is live state, and nobody has picked one yet). Only a
  // type-compiled design has any; everything else renders exactly what it rendered before.
  const type = variant.typeId ? typeById(variant.typeId) : undefined;
  // A list is a table here as it is in the cue editor, read from the graphic the design builds.
  const setupFieldsHere = useMemo(() => {
    const fields = type ? setupFields(type) : [];
    const built = type && fields.some((f) => f.kind === 'lines') ? variant.create({}) : null;
    return fields.map((f) => {
      const id = built?.fields[type!.fields.indexOf(f)]?.field;
      return { ...f, id, list: (f.kind === 'lines' && built && id && listShapeOf(built, id)) || undefined };
    });
  }, [type, variant]);
  const setupDefault = type ? setupDefaults(type, variant) : {};
  const setupValue = (key: string) => draft.content[key] ?? setupDefault[key];
  const setup = setupFieldsHere.map(({ id: _id, ...f }) => {
    const names = f.list?.headings && setupFieldsHere.find((other) => other.id === f.list!.headings);
    return names ? { ...f, list: { ...f.list!, columns: headedColumns(setupValue(names.key)) } } : f;
  });
  const typeOptions = offeredTypeOptions(type);
  /** Keep only a choice that differs from its default, so off-then-on leaves the draft untouched. */
  const setTypeOption = (key: string, value: boolean, byDefault: boolean) => {
    const { [key]: _old, ...rest } = draft.typeOptions;
    onDraft({ typeOptions: value === byDefault ? rest : { ...rest, [key]: value } });
  };

  const setLine = (i: number, key: 'title' | 'sample', value: string) => {
    onDraft({ lines: lines.map((l, k) => (k === i ? { ...l, [key]: value } : l)) });
  };

  /** The 'list' plan's SOURCE line: the one whose suggested sample is multi-row (the same
   *  code-derived signal the textarea render below always keyed on). */
  const listLineIndex =
    plan.kind === 'list' ? variant.suggestedLines.findIndex((l) => l.sample.includes('\n')) : -1;

  // The logo slot: built-in designs always carry one; optional designs get a toggle.
  // Unset (null) follows "a logo image exists" — the import flow pre-fills it.
  // A chosen brand's mark counts as "a logo image exists" here exactly as it does in
  // `draftToOptions` - otherwise this toggle reads OFF beside a preview that is showing the
  // mark, and the two surfaces disagree about the same graphic.
  const brandMark = variant.imageSlot === 'picture' ? null : draft.brandLogo;
  const logoOn =
    variant.logo === 'built-in' ||
    (draft.logoEnabled ?? variant.defaultLogo ?? (draft.logoAssetPath !== null || brandMark !== null));
  const logoImage =
    draft.importedImages.find((a) => a.path === draft.logoAssetPath) ?? brandMark ?? undefined;

  // A design that opens and closes on two different pictures (a show's logo, then the
  // production company's) asks for both here: this is where a graphic's pictures are added.
  const endLogoImage = variant.openingLogo
    ? draft.importedImages.find((a) => a.path === draft.endLogoAssetPath)
    : undefined;

  /** Upload a custom logo: embed it as a data-URL asset and point the slot at it. */
  const uploadLogo = async (file: File, slot: 'logoAssetPath' | 'endLogoAssetPath') => {
    // Shrunk to the frame at the door (assets/imageImport.ts) - a club crest exported for
    // print is routinely 4000px wide, and every pixel past 1920 costs storage for nothing.
    const dataUrl = (await importImageFile(file)).data;
    const path = uniqueAssetPath(file.name, draft.importedImages);
    onDraft({
      importedImages: [...draft.importedImages, { path, data: dataUrl }],
      [slot]: path,
      logoEnabled: true,
    });
  };

  return (
    <div>
      <div className="panel-section">
        <h3>
          {plan.kind === 'fixed' ? 'Data fields' : 'Text lines'}{' '}
          <span className="muted">
            {plan.kind === 'lines'
              ? `(the design adapts, ${variant.maxLines} max for ${variant.name})`
              : plan.kind === 'list'
                ? plan.editor === 'paste'
                  ? '(paste the whole list and the design builds itself from it)'
                  : '(rows are content and the design builds itself from them)'
                : `(this design's field set is fixed)`}
          </span>
        </h3>
        {lines.map((line, i) => (
          // A row whose value box is a TEXTAREA is top-aligned: the row centres by default, which
          // floats a one-line label in the middle of a twelve-line box's empty space.
          <div
            className={`wz-line-row${isTallValue(variant, plan, listLineIndex, i) ? ' wz-line-row--tall' : ''}`}
            key={i}
          >
            <span className="wz-fid">f{i}</span>
            <input
              placeholder="Label shown to the operator"
              value={line.title}
              onChange={(e) => setLine(i, 'title', e.target.value)}
            />
            {i === listLineIndex && plan.kind === 'list' && plan.editor === 'paste' ? (
              // The whole list as ONE box, because that is how it arrives: pasted out of a
              // document or a spreadsheet, with structure running across the lines. A rows
              // grid cannot take that paste and shows one box per person besides.
              <textarea
                className="grow"
                rows={12}
                data-testid="list-paste-editor"
                placeholder={plan.itemHint}
                value={line.sample}
                onChange={(e) => setLine(i, 'sample', e.target.value)}
              />
            ) : i === listLineIndex && plan.kind === 'list' ? (
              <ListRowsEditor
                value={line.sample}
                itemHint={plan.itemHint}
                maxItems={plan.maxItems}
                onChange={(sample) => setLine(i, 'sample', sample)}
              />
            ) : variant.suggestedLines[i]?.sample.includes('\n') ? (
              <textarea
                rows={5}
                placeholder="One entry per line"
                value={line.sample}
                onChange={(e) => setLine(i, 'sample', e.target.value)}
              />
            ) : (
              <input
                placeholder="Sample text shown in the design"
                value={line.sample}
                onChange={(e) => setLine(i, 'sample', e.target.value)}
              />
            )}
            {plan.kind === 'lines' && (
              <button
                disabled={lines.length <= Math.max(1, plan.min)}
                title="Remove this line"
                onClick={() => onDraft({ lines: lines.filter((_, k) => k !== i) })}
              >
                ✕
              </button>
            )}
          </div>
        ))}
        {plan.kind === 'lines' && lines.length < variant.maxLines && (
          <button
            onClick={() =>
              onDraft({ lines: [...lines, { title: `Line ${lines.length + 1}`, sample: 'More text' }] })
            }
          >
            + Add a line
          </button>
        )}
        {/* Why the structure stops where it does. Prose, not a control - it answers a real
            question without presenting itself as something to do. A rows list has nothing to
            add beyond its heading unless it carries a text format. */}
        {(plan.kind === 'fixed' || (plan.kind === 'list' && (plan.editor === 'paste' || plan.formatNote))) && (
        <p className="hint" style={{ marginTop: 10 }} data-testid="field-plan-hint">
          {plan.kind === 'fixed' && plan.reason}
          {plan.kind === 'list' && plan.editor === 'paste' && (
            <>
              A line ending in a colon is a role, and the lines under it are its names. A tab or
              a <code>|</code> works too. In a list with no colons, a line in CAPITALS is a role.
            </>
          )}
          {/* The list's own TEXT FORMAT, when it has one. A format stated only in docs/ is a
              format nobody uses: this step is where a person decides whether the template
              suits their show. */}
          {plan.kind === 'list' && plan.formatNote && (
            <>
              {' '}
              <span data-testid="list-format-note">{plan.formatNote}</span>
            </>
          )}
        </p>
        )}
      </div>

      {(setup.length > 0 || typeOptions.length > 0) && (
        <div className="panel-section" data-testid="wz-setup">
          <h3>Setup</h3>
          {setup.map((field) => (
            <div className="wz-setup-row" key={field.key}>
              <span className="wz-setup-label">{listColumns(field) ? listLabel(field) : field.label}</span>
              <FieldControl
                descriptor={{
                  key: field.key,
                  label: field.label,
                  kind: field.kind,
                  ...(field.list ? { list: field.list } : {}),
                  defaultValue: setupDefault[field.key],
                  ...(field.options ? { options: field.options } : {}),
                }}
                value={setupValue(field.key)}
                testId={`wz-setup-${field.key}`}
                asText
                onChange={(value) =>
                  onDraft({ content: { ...draft.content, [field.key]: String(value) } })
                }
              />
            </div>
          ))}
          {typeOptions.map((option) => (
            <label className="dlg-check" key={option.key} title={option.hint}>
              <input
                type="checkbox"
                data-testid={`wz-setup-option-${option.key}`}
                checked={draft.typeOptions[option.key] ?? option.default}
                onChange={(e) => setTypeOption(option.key, e.target.checked, option.default)}
              />
              {option.label}
            </label>
          ))}
        </div>
      )}

      {variant.logo !== 'none' && (
        <div className="panel-section">
          <h3>Logo</h3>
          {/* The one checkbox row (re-design/handoff.md §6). */}
          <label className="dlg-check" style={{ cursor: variant.logo === 'built-in' ? 'default' : 'pointer' }}>
            <input
              type="checkbox"
              checked={logoOn}
              disabled={variant.logo === 'built-in'}
              onChange={(e) => onDraft({ logoEnabled: e.target.checked })}
            />
            <span className="dlg-check-text">
              <span className="dlg-check-title">Include a logo slot</span>
              <span className="dlg-check-desc">
                {variant.logo === 'built-in'
                  ? 'This design always carries its logo slot. Upload yours, or pick a file later at playout.'
                  : 'An image field you can swap at playout.'}
              </span>
            </span>
          </label>
          {logoOn && (
            <LogoUpload
              label={variant.openingLogo ? 'Show logo' : undefined}
              image={logoImage}
              onUpload={(file) => void uploadLogo(file, 'logoAssetPath')}
              onClear={() => onDraft({ logoAssetPath: null })}
            />
          )}
          {logoOn && variant.openingLogo && (
            <LogoUpload
              label="Closing logo"
              image={endLogoImage}
              onUpload={(file) => void uploadLogo(file, 'endLogoAssetPath')}
              onClear={() => onDraft({ endLogoAssetPath: null })}
            />
          )}
        </div>
      )}

    </div>
  );
}

/** One logo picture: upload, and once there, its thumbnail, file name and a remove button. */
function LogoUpload({
  label,
  image,
  onUpload,
  onClear,
}: {
  label?: string;
  image: { path: string; data: unknown } | undefined;
  onUpload: (file: File) => void;
  onClear: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="row" style={{ gap: 8, marginTop: 10, alignItems: 'center' }}>
      {label && <span style={{ minWidth: 96 }}>{label}</span>}
      <input
        ref={input}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={(e) => { if (e.target.files?.[0]) onUpload(e.target.files[0]); e.target.value = ''; }}
      />
      <button onClick={() => input.current?.click()}>⬆ Upload a logo…</button>
      {image && typeof image.data === 'string' && (
        <>
          <img
            src={image.data}
            alt={`${label ?? 'Logo'} preview`}
            style={{ width: 32, height: 32, objectFit: 'contain', borderRadius: 6 }}
          />
          <span className="hint">{image.path.replace('images/', '')}</span>
          <button title="Remove the uploaded logo (the slot keeps its placeholder)" onClick={onClear}>
            ✕
          </button>
        </>
      )}
    </div>
  );
}

/** Does this line's value render as a multi-line box? Mirrors the branch below it, so the row's
 *  alignment and the control it holds cannot disagree. */
function isTallValue(
  variant: TemplateVariant,
  plan: FieldPlan,
  listLineIndex: number,
  i: number,
): boolean {
  if (i === listLineIndex && plan.kind === 'list') return plan.editor === 'paste';
  return !!variant.suggestedLines[i]?.sample.includes('\n');
}

/**
 * The 'list' plan's rows editor: one row input per line of the ONE source field's value.
 * Editing rows edits that value - the design's runtime rebuilds from it, exactly as an
 * operator's update() does on air - so this is a friendlier face on the same field, never
 * a second data model.
 */
function ListRowsEditor({
  value,
  itemHint,
  maxItems,
  onChange,
}: {
  value: string;
  itemHint: string;
  maxItems?: number;
  onChange: (value: string) => void;
}) {
  const rows = value.split('\n');
  const setRow = (i: number, v: string) => onChange(rows.map((r, k) => (k === i ? v : r)).join('\n'));
  const removeRow = (i: number) => onChange(rows.filter((_, k) => k !== i).join('\n'));
  const addRow = () => onChange([...rows, ''].join('\n'));
  return (
    <div className="wz-list-rows" data-testid="list-rows-editor">
      {rows.map((row, i) => (
        <div className="row" style={{ gap: 6, marginBottom: 4 }} key={i}>
          <input
            className="grow"
            placeholder={itemHint}
            value={row}
            onChange={(e) => setRow(i, e.target.value)}
            data-testid={`list-row-${i}`}
          />
          <button disabled={rows.length <= 1} title="Remove this row" onClick={() => removeRow(i)}>
            ✕
          </button>
        </div>
      ))}
      <button
        disabled={maxItems !== undefined && rows.length >= maxItems}
        onClick={addRow}
        data-testid="list-row-add"
      >
        + Add a row
      </button>
    </div>
  );
}
