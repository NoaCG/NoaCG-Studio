import { useState, type ReactNode } from 'react';
import { ALL_PRESETS } from '../../../blocks/presetRegistry';
import { FONTS } from '../../../model/fonts';
import type { SpxTemplate } from '../../../model/types';
import type { ImportedTemplateResult } from '../../../model/importTemplate';
import { declaredFieldLabels, readForeignPackage } from '../../../model/foreignPackage';
import { resolveShowName, type Show } from '../../../model/shows';
import { librarySaveEffect, type LibraryNameEntry, type LibrarySaveEffect } from '../../../model/library';
import { poolPlacement } from '../../../model/poolIdentity';
import type { ReimportItem } from '../../../templates/importedDesign/reimport';
import { paletteById, type TemplateVariant } from '../../../model/wizard';
import { isRenderConfigured } from '../../../render/config';
import { formatProjectSummary } from '../../../model/projectFormat';
import { draftResolution, type WizardDraft, behaviourSummary } from '../draft';

import { BetaFeedbackButton } from '../../feedback/BetaFeedback';
import WizardConfirm from '../WizardConfirm';

/** The link of a library record the press has not minted yet: no pool copy carries it. */
const NOT_YET_SAVED = 'not-yet-saved';

/**
 * The operator fields `from` carries that `keeping` has no field for, by their TITLES.
 *
 * A cue's values are a flat map by field id and the payload a take sends is exactly that map,
 * so a key the replacement has no field for is ignored on air. Asked twice on this step - of
 * the production's pool copy, and of the library record a save writes over - and it is one
 * question, so it is one function.
 */
function strandedBy(from: { field: string; title?: string }[], keeping: string[]): string[] {
  return from.filter((f) => !keeping.includes(f.field)).map((f) => f.title || f.field);
}

/** Which earlier step a summary row was decided on — the target of its Edit link. Named
 *  rather than numbered because the step INDEX differs by mode (import mode carries an extra
 *  Images step before Template), and only the wizard knows the mode. */
export type SummaryStepKey = 'design' | 'format' | 'fields' | 'look' | 'motion';

/** One "here is what you chose" line — the read-back the branch is taken in view of. */
export interface SummaryRow {
  label: string;
  value: string;
  /** Present when the row can be gone back and changed (re-design/handoff.md §2f). */
  step?: SummaryStepKey;
}

/** Where the production door sends the graphic: an existing production, or a new one.
 *  Defined beside the shared save path (model/templateSet.ts); re-exported here because this
 *  step is the surface every wizard door imports it from. */
import type { ProductionDest } from '../../../model/templateSet';
import { pickedOrDefault } from './pickedOrDefault';
export type { ProductionDest };

interface Props {
  /** The graphic's name (`draft.name`), and what an empty field falls back to. */
  name: string;
  namePlaceholder: string;
  onName: (name: string) => void;
  /** The read-back rows — catalog choices, or the AI result's shape. */
  summary: SummaryRow[];
  /** Go back to the step a row was decided on. Absent = the rows are read-only (the AI
   *  result has no configuring steps behind it to return to). */
  onEditStep?: (step: SummaryStepKey) => void;
  /** The saved productions on offer (live list, loaded by the wizard when Finish shows). */
  productions: Show[];
  /** Preselect: the production the wizard was opened FOR (its page's "+ New graphic"),
   *  else null — the picker then defaults to the most recent, else a new one. */
  defaultProductionId: string | null;
  /** THE PRIMARY DOOR (docs/GOALS_ARCHIVE.md "Student release" step 6): create it, save it, pool it
   *  into the production, land on the production page — the road to air. */
  onAddToProduction: (dest: ProductionDest) => void;
  /** Optional canvas refinement of the final document in the new editor, without installing
   *  a cue. There is no door to the old code editor (owner, 2026-09-24). */
  onEditArtwork?: () => void;
  /** Create it, save it to the library, and go straight to the export window. */
  onExport: () => void;
  /** Disabled while there is nothing built to finish, or a question below is unanswered. */
  busy: boolean;
  /** A question the graphic still owes before any door can build it (an imported clock's DST
   *  fold, #1898), shown above the doors. */
  question?: ReactNode;
  /** A stranger's OGraf package: Export gives that package back and nothing else, so its door says so. */
  packageOnly?: boolean;
  /** The library record this stretch of wizard has ALREADY made, when the reader has been here
   *  before (walked back in, or pressed a door twice). It is what every door writes to from
   *  then on, under whatever the name field now says. Null on a first pass. */
  madeId?: string | null;
  /** Every live graphic, reduced to the name question (model/library.ts `graphicNameIndex`).
   *  The wizard re-reads it on every library change while this step is up, so what the step
   *  says and what the save does come from one list at one moment. */
  libraryIndex?: LibraryNameEntry[];
  /** The field ids the graphic about to be created carries. A `reimport` brings its own, because
   *  the save gives every matched layer its earlier id back. Compared against the pool copy
   *  being replaced, so the dialog can name the cue values that stop addressing a field. */
  fields?: string[];
  /** REIMPORT over the graphic this name holds (spec "Reimport", AC-15): the earlier work the new
   *  version cannot carry. Non-empty, the doors save a separate graphic (`separateName`) unless the
   *  reader replaces anyway, which first keeps the earlier one as `copyName`. */
  reimport?: {
    /** The field ids the save writes: a matched layer's earlier id, never a removed one's. */
    fields: string[];
    /** Names this list against its target, so a tick given to one list never carries to another. */
    sig: string;
    unresolved: ReimportItem[];
    /** Actions the earlier graphic answered and this version does not: said, never blocking. */
    silenced?: string[];
    separateName: string;
    copyName: string;
    replace: boolean;
    onReplace: (replace: boolean) => void;
  } | null;
}

/** One unresolved item in the reader's words. */
function reimportWords(u: ReimportItem): string {
  return u.kind === 'key' ? `keys on ${u.label}` : u.label;
}

/**
 * Catalog-shaped read-back: the design, canvas, fields, look and motion the wizard configured.
 * One line of "here is what you chose", so the two doors are taken with the whole graphic in
 * view rather than from memory of four steps ago.
 */
export function catalogSummaryRows(variant: TemplateVariant, draft: WizardDraft): SummaryRow[] {
  const res = draftResolution(draft);
  const palette = draft.customPalette ?? (draft.paletteId ? paletteById(draft.paletteId) : variant.defaultPalette);
  const fontId = draft.fontId ?? variant.defaultFontId;
  const font =
    fontId === 'custom'
      ? draft.customFont?.family ?? 'Imported font'
      : FONTS.find((f) => f.id === fontId)?.family ?? 'The design’s font';
  const presetId = draft.animation.presetId ?? variant.animationPresets[0];
  const preset = ALL_PRESETS.find((p) => p.id === presetId)?.name ?? presetId;
  const outId = draft.animation.outPresetId;
  const outPreset = outId && outId !== presetId ? ALL_PRESETS.find((p) => p.id === outId)?.name ?? outId : null;

  const rows: SummaryRow[] = [
    { label: 'Design', value: variant.name, step: 'design' },
    { label: 'Project format', value: formatProjectSummary(res, draft.fps), step: 'format' },
  ];
  if (draft.lines.length > 0) {
    rows.push({
      label: 'Fields',
      value: `${draft.lines.length} text ${draft.lines.length === 1 ? 'line' : 'lines'}`,
      step: 'fields',
    });
  }
  // An imported SVG's fields are its own text layers, chosen on the mapping step.
  if (draft.designSvg) {
    const on = draft.svgFields.filter((f) => f.on).length;
    // An outlined-text stand-in is a field too (plan §1.A) — a graphic with only those is
    // editable, not fixed.
    const replaced = draft.svgOutlines.filter((f) => f.on && f.box).length;
    const parts = [
      on > 0 ? `${on} editable text layer${on === 1 ? '' : 's'}` : '',
      replaced > 0 ? `${replaced} outlined text replaced by live text` : '',
    ].filter(Boolean);
    rows.push({
      label: 'Fields',
      value: parts.length > 0 ? parts.join(' · ') : 'None, a fixed graphic',
      step: 'fields',
    });
    // TYPEFACES, and the one thing about them that can differ ON AIR. An unresolved family is
    // never a blocker (the designer may know the playout machine has it), but it is the only
    // way a pixel-exact import stops being pixel-exact, and until now it was stated on the
    // mapping step alone — a step "Next" walks straight past. The Finish step, the last screen
    // of the road, is where it has to be readable.
    if (draft.svgFonts.length > 0) {
      const missing = draft.svgFonts.filter((f) => !f.fontId && !f.customFont);
      rows.push({
        label: 'Typefaces',
        value:
          missing.length === 0
            ? `${draft.svgFonts.length} embedded, so the graphic looks the same on every machine`
            : `${draft.svgFonts.length - missing.length} embedded · ${missing.length} not embedded (${missing
                .map((f) => f.family)
                .join(', ')}). Playout falls back unless the machine has ${missing.length === 1 ? 'it' : 'them'}`,
        step: 'fields',
      });
    }
  }
  // WHAT THE GRAPHIC DOES - the one thing that makes an imported board different from a still,
  // and the row the 2026-09-01 walk found missing (docs/SVG_STATES_FROM_ARTWORK.md §5.2).
  if (draft.designSvg) {
    const does = behaviourSummary(draft);
    if (does) rows.push({ label: 'Behaviour', value: does, step: 'fields' });
  }
  // An imported SVG carries its own look — the palette/typeface read-back would describe
  // knobs the artwork does not read.
  if (!draft.designSvg) rows.push({ label: 'Look', value: `${palette.name} · ${font}`, step: 'look' });
  rows.push({ label: 'Motion', value: outPreset ? `${preset} in · ${outPreset} out` : preset, step: 'motion' });
  return rows;
}

/**
 * AI-result read-back: the generated design, its canvas, how many operator fields it declared,
 * and the fact it passed the gate. The template is its own source of truth here — there is no
 * catalog variant behind an AI creation — so the numbers come straight off it.
 */
export function aiSummaryRows(template: SpxTemplate, valid: boolean): SummaryRow[] {
  const rows: SummaryRow[] = [
    { label: 'Design', value: template.name },
    {
      label: 'Project format',
      value: formatProjectSummary(template.resolution, template.fps),
    },
  ];
  const fieldCount = template.fields.length;
  if (fieldCount > 0) {
    rows.push({
      label: 'Fields',
      value: `${fieldCount} data ${fieldCount === 1 ? 'field' : 'fields'}`,
    });
  }
  // Only ever shown once the result already passed the gate (the door here is unreachable
  // otherwise), so this states what happened rather than claiming a bench that never ran.
  rows.push({ label: 'Checks', value: valid ? 'Passed validation' : 'Some checks are failing' });
  return rows;
}

/**
 * Imported-file read-back: a template somebody else's tool wrote. It reports what was FOUND,
 * never what was configured — nothing here was chosen in this wizard — and leads with the
 * operator fields, because those are what decides whether the file is usable on air or just
 * a picture that plays.
 */
export function importedSummaryRows(imported: ImportedTemplateResult): SummaryRow[] {
  const { template, detection } = imported;
  const count = template.fields.length;
  const foreign = readForeignPackage(template);
  if (foreign.status === 'ok') {
    const fields = declaredFieldLabels(template);
    return [
      { label: 'Template', value: template.name },
      { label: 'Project format', value: `${formatProjectSummary(template.resolution, template.fps)}${detection.certain ? '' : ' (assumed)'}` },
      { label: 'Operator fields', value: fields.length > 0 ? `${fields.length}: ${fields.join(', ')}` : 'None declared' },
      { label: 'Package', value: `OGraf ${foreign.record.id}${foreign.record.version ? ` ${foreign.record.version}` : ''}, kept byte for byte` },
    ];
  }
  return [
    { label: 'Template', value: template.name },
    {
      label: 'Project format',
      value: `${formatProjectSummary(template.resolution, template.fps)}${detection.certain ? '' : ' (assumed)'}`,
    },
    {
      label: 'Operator fields',
      value: count > 0 ? `${count}: ${template.fields.map((f) => f.title || f.field).join(', ')}` : 'None found',
    },
    { label: 'Code', value: 'Kept exactly as written' },
  ];
}

/**
 * The Finish step — the wizard's one branch point, shared by every creation mode. Everything
 * before it configures the graphic; this step names it and asks the only question left:
 * where does it go?
 *
 * THE PRIMARY DOOR is a production (docs/GOALS_ARCHIVE.md "Student release" step 6) — the wizard's
 * whole promise ends on air, so the door that leads there leads. "Export" stays for the
 * download-and-run-locally workflow. "Edit this graphic" opens the new canvas editor
 * (#/editor-foundation) where the mode supplies it. No door leads to the old code editor.
 */
export default function FinishStep({
  name,
  namePlaceholder,
  onName,
  summary,
  onEditStep,
  productions,
  defaultProductionId,
  onAddToProduction,
  onEditArtwork,
  onExport,
  busy,
  question,
  packageOnly = false,
  madeId = null,
  libraryIndex = [],
  fields: builtFields = [],
  reimport = null,
}: Props) {
  // The picker's selection: an existing production's id, or 'new'. Preselect the context
  // production (opened FOR one, or walked back into), else the first saved one (the list comes
  // newest first), else a new one named after the graphic. DERIVED from the live list until the
  // reader picks: the wizard re-reads the list while Finish shows, so a production made in
  // another tab becomes the preselection, while a pick of the reader's own holds unless that
  // production is deleted (#3488).
  const [picked, setDest] = useState<string | null>(null);
  const dest = pickedOrDefault(picked, productions, () =>
    defaultProductionId && productions.some((p) => p.id === defaultProductionId)
      ? defaultProductionId
      : productions[0]?.id ?? 'new',
  );
  const [newName, setNewName] = useState('');
  // AN EMPTY PRODUCTION BOX IS NOT THE GRAPHIC'S NAME. It used to be, and on the commonest
  // first run there is nothing else on screen: an empty library preselects "New production"
  // above, both boxes start empty, and one press made a graphic called "Imported SVG design"
  // sitting in a production also called "Imported SVG design" - which the confirmation below
  // then printed back, twice, in two sentences (e2e/import-svg.spec.ts, "an unnamed production
  // is not named after the graphic").
  // A show holding one strap is not called "Interview strap". `resolveShowName` is the same
  // function the write itself goes through, asked early - the dialog below has to PRINT the
  // production a press is about to create, and at that moment there is no record to read the
  // name off. Sharing the function rather than the constant is what keeps the sentence on
  // screen and the row on disk one answer.
  const resolvedDest = (): ProductionDest =>
    dest === 'new'
      ? { kind: 'new', name: resolveShowName(newName) }
      : { kind: 'existing', id: dest };

  // THE DESTINATION, HELD FOR ONE QUESTION. The primary door does two irreversible-feeling
  // things at once — the graphic joins a rundown picked in a dropdown, and the wizard is left
  // behind — and until now it did both silently while the door beside it opened a window and
  // asked. The owner pressed it by mistake for exactly that reason (walk, 2026-09-02: "It needs
  // to verify: are you sure you want to add it to this playout and go there?"). Holding the
  // resolved destination here rather than a bare `true` is what lets the dialog PRINT it: the
  // value is stating back the production he skipped, not asking "are you sure".
  const [pendingDest, setPendingDest] = useState<ProductionDest | null>(null);
  const pendingShow =
    pendingDest?.kind === 'existing' ? productions.find((p) => p.id === pendingDest.id) : undefined;
  const graphicName = name.trim() || namePlaceholder;
  const fields = reimport?.fields ?? builtFields;
  // The LIBRARY half of the question below, and the production picked cannot answer it: walking
  // back in and then picking a DIFFERENT production still writes to the record the first pass
  // made, and a name the library already holds is that graphic whoever made it and whenever.
  // ONE call (model/library.ts `librarySaveEffect`) answers it, and the save makes the same
  // call, so the sentences below cannot promise something the write does not do.
  const named = librarySaveEffect(libraryIndex, graphicName, madeId);
  // A REIMPORT that cannot carry everything never writes over by default (walkState.ts
  // saveBuiltGraphic): the doors save a separate graphic, and replacing is the reader's choice.
  // Shown whatever the effect: the save reconciles this walk's own record too.
  const unresolved = reimport?.unresolved ?? [];
  const [choice, setChoice] = useState<{ sig: string; replace: boolean } | null>(null);
  const replace = choice && choice.sig === reimport?.sig ? choice.replace : reimport?.replace ?? false;
  // That separate graphic is a NEW record under a free name, so every sentence below, the
  // production's included, is asked about that one and not about the graphic the name holds.
  const separate = unresolved.length > 0 && !replace ? reimport!.separateName : null;
  const effect: LibrarySaveEffect = separate ? { kind: 'mint', targetId: null } : named;
  const savedAs = separate ?? graphicName;
  // WHERE THE PRESS PUTS IT IN THE PRODUCTION, asked of the rule the write itself uses
  // (model/poolIdentity.ts `poolPlacement`, through shows.ts `addGraphicToShow`), so the dialog
  // cannot predict a different pool than the press makes. Usually it REPLACES the copy the
  // production already holds (anyone who walked back in to change one thing), and the pool
  // entry's id stays so its cues survive. The production's own picture graphic is never replaced
  // by a same-named graphic: it moves to a free name and this one is added beside it (#1323).
  // Every door saves to the library first, so the copy always carries a link: the record being
  // written, or one not minted yet, which no pool copy can hold.
  const target = effect.targetId;
  const placement = pendingShow
    ? poolPlacement(pendingShow.graphics, { name: savedAs, type: 'blank', graphicId: target ?? NOT_YET_SAVED })
    : null;
  const replacedCopy = placement && placement.replace >= 0 ? pendingShow?.graphics[placement.replace] : undefined;
  const replacing = !!replacedCopy;
  // The name the production keeps for it: a replaced copy keeps its own, which differs from the
  // field after the walk renamed its record; a name another graphic holds there takes a free one.
  const pooledAs = placement?.name ?? savedAs;
  // The production's own picture graphic, moved aside so this one can take the name.
  const movedAside = placement?.rename ?? null;
  // A record ALREADY UNDER THIS NAME is replaced: the walk's own on a second press, or the one
  // the name means when this walk has made nothing. A rename is neither - it moves the walk's
  // record and leaves every other graphic alone.
  const savingOver = effect.kind === 'over' || (effect.kind === 'update' && !effect.renamedFrom);
  const renamingTo = effect.kind === 'update' && !!effect.renamedFrom;
  // A DIFFERENT graphic already carries this name and is NOT the one being written. Nothing of
  // it is lost, but the two become hard to tell apart on Home.
  const sharesNameWith = effect.kind === 'update' ? effect.sharesWith : null;
  // WHAT THE REPLACED LIBRARY RECORD STOPS CARRYING - the same question as the pool copy's
  // below, one layer up: any production pooling that record has cues whose values address its
  // fields, and this version has no field for these.
  const strandedInLibrary = effect.kind === 'over' ? strandedBy(effect.holder.fields, fields) : [];
  // WHAT BOTH DOOR FACES SAY ABOUT THE LIBRARY: one sentence, because neither door's title
  // says it saves. Written out per case rather than assembled, because these sentences are the
  // product and a reader should be able to edit one.
  const librarySentence = renamingTo
    ? `Renames the graphic you just saved to ${graphicName} first.`
    : savingOver
      ? `Saves over ${graphicName} in your library first.`
      : separate
        ? `Saved to your library as ${separate} first.`
        : 'Saved to your library first.';
  // WHAT THE REPLACEMENT DOES TO THE CUES ALREADY PREPARED. A cue's values are a flat map by
  // field id, and the payload a take sends is exactly that map: a key the new version has no
  // field for is ignored on air, and a field it adds starts from its own default. So the cues
  // survive - and are partially addressed - and a student who is told only that they "stay"
  // would find out on air. Named, because a count is not something anyone can act on.
  const strandedFields = strandedBy(replacedCopy?.template.fields ?? [], fields);

  return (
    <div className="wz-finish">
      <div className="panel-section">
        <h3>Name this graphic</h3>
        <input
          className="wz-finish-name"
          value={name}
          placeholder={namePlaceholder}
          data-suggest={namePlaceholder}
          onChange={(e) => onName(e.target.value)}
          data-testid="wz-finish-name"
          aria-label="Graphic name"
        />
        {/* No line under the box: the heading asks for a name and the placeholder shows what an
            empty one falls back to. (On the export branch the name also slugs the zip and the
            SPX and CasparCG template FOLDER, which the operator meets there by itself.) */}
        {/* WHAT THIS NAME ALREADY MEANS. Every door below saves under it, and only the
            production one raises a dialog that can say so - the export door saves and leaves
            for the export window without asking anything. So the fact belongs on the field all
            three share, stated once, blocking nobody: the reader who meant a second graphic is
            one keystroke from one, and the reader iterating on their own artwork reads a
            sentence and presses the door they were going to press. */}
        {/* A GRAPHIC THIS WALK NEVER OPENED is about to be replaced. The one case that costs
            somebody work, so it is the one that is styled as a warning - and it names the cue
            values the replacement strands, because every production pooling that record is
            about to address a template that has no field for them. */}
        {unresolved.length > 0 && reimport && (
          <p className="status-warn" data-testid="wz-finish-reimport">
            Your library already has a graphic called <strong>{graphicName}</strong>. Not carried
            over to this version: {unresolved.map(reimportWords).join(', ')}.{' '}
            {replace
              ? `Finishing saves over it and keeps the earlier one as ${reimport.copyName}.`
              : `Finishing saves this one as ${reimport.separateName} and leaves ${graphicName} as it is.`}
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={replace}
                onChange={(e) => {
                  setChoice({ sig: reimport.sig, replace: e.target.checked });
                  reimport.onReplace(e.target.checked);
                }}
                data-testid="wz-finish-reimport-replace"
              />
              Replace anyway
            </label>
          </p>
        )}
        {!!reimport?.silenced?.length && (
          <p className="hint" data-testid="wz-finish-reimport-events">
            No longer answers: {reimport.silenced.join(', ')}.
          </p>
        )}
        {effect.kind === 'over' && unresolved.length === 0 && (
          <p className="status-warn" data-testid="wz-finish-name-taken">
            Your library already has a graphic called <strong>{graphicName}</strong>. Finishing
            saves over it. Change the name above to keep both.
            {strandedInLibrary.length > 0 && (
              <>
                {' '}Cue values for {strandedInLibrary.join(', ')} no longer match a field in this
                version and are ignored on air.
              </>
            )}
          </p>
        )}
        {/* A NAME TWO GRAPHICS WOULD SHARE. Nothing is lost - the record this walk made is the
            one that moves - but the two become hard to tell apart on Home. Said whether this
            press CREATES the sharing or a previous one already did.
            THE POOL CONSEQUENCE IS NOT SAID HERE: a production that holds the name would follow
            this graphic instead, and only the production door can do that. It is stated in that
            door's confirmation, which is where the production is chosen, rather than costing
            every reader a fourth line about a door they may not press. */}
        {sharesNameWith && (
          <p className="status-warn" data-testid="wz-finish-name-twin">
            A different graphic in your library is already called <strong>{graphicName}</strong>.{' '}
            {renamingTo
              ? 'Finishing leaves its artwork alone and renames the one you just saved to match, so two graphics share the name.'
              : 'Its artwork is not touched, and two graphics already share the name.'}{' '}
            Change the name above to keep them apart.
          </p>
        )}
        {/* And the ordinary second press: your own graphic, updated. Stated calmly, because
            nothing here is at risk - the alternative would be a second row of your own work. */}
        {effect.kind === 'update' && !sharesNameWith && unresolved.length === 0 && (
          <p className="hint" data-testid="wz-finish-name-yours">
            {effect.renamedFrom
              ? `Finishing renames the graphic you just saved from ${effect.renamedFrom} to ${graphicName}.`
              : `Finishing saves over ${graphicName}, the graphic you just saved.`}
          </p>
        )}
      </div>

      <div className="panel-section">
        <h3>What you built</h3>
        <dl className="wz-finish-summary">
          {summary.map((r) => (
            <div key={r.label}>
              <dt>{r.label}</dt>
              <dd>{r.value}</dd>
              {/* Each decision is one click from the step it was made on — a read-back you
                  cannot act on makes the reader walk Back through four steps to change one
                  line (re-design/handoff.md §2f). */}
              {r.step && onEditStep && (
                <button className="wz-finish-edit" onClick={() => onEditStep(r.step!)}>Edit</button>
              )}
            </div>
          ))}
        </dl>
      </div>

      {question}

      {/* Where the graphic joins a show: the primary door's one decision. */}
      <div className="panel-section" data-testid="wz-finish-production-pick">
        <h3>Production</h3>
        <div className="row" style={{ gap: 8 }}>
          <select
            className="grow"
            value={dest}
            onChange={(e) => setDest(e.target.value)}
            data-testid="wz-finish-production"
            aria-label="Which production this graphic joins"
          >
            {productions.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.graphics.length} graphic{p.graphics.length === 1 ? '' : 's'})
              </option>
            ))}
            <option value="new">＋ New production…</option>
          </select>
          {dest === 'new' && (
            <input
              className="grow"
              /* THE PLACEHOLDER IS THE FALLBACK, which is the rule the graphic's own name box
                 twenty lines up already follows: the field SHOWS what an empty box falls back
                 to, so nothing has to be read anywhere else. It used to promise the graphic's
                 name and the example both, in a string too long to finish reading in a `grow`
                 input; the example now sits in the line under this row, where it has room. */
              placeholder={resolveShowName('')}
              data-suggest={resolveShowName('')}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              data-testid="wz-finish-production-name"
            />
          )}
        </div>
        {/* The one mistake worth a line: naming the SHOW after this graphic. */}
        {dest === 'new' && (
          <p className="hint">Name it for the show, like Friday Show or Class Quiz, not for this graphic.</p>
        )}
      </div>

      {/* Each door wears the shared card anatomy: a title row, then a short description block.
          At 1366x768 the pair used to sit BELOW THE FOLD — the primary door's title was cut
          through the middle on the one step whose whole job is to offer a choice — so every
          block above them says its piece in fewer lines and the doors' own copy is one line of
          what happens, not a paragraph about where it leads. They stay side by side (the
          measured decision above `.wz-finish-doors`); stacking them costs more height than it
          buys. */}
      <div className="wz-finish-doors">
        <button
          className="wz-entry-card wz-entry-card--primary"
          onClick={() => setPendingDest(resolvedDest())}
          disabled={busy}
          data-testid="wz-finish-production-go"
        >
          <span className="wz-entry-head">
            <span className="wz-entry-icon">▶</span>
            <strong>Add to the production</strong>
          </span>
          <span className="hint">{librarySentence}</span>
        </button>
        <button
          className="wz-entry-card"
          onClick={onExport}
          disabled={busy}
          data-testid="wz-finish-export"
        >
          <span className="wz-entry-head">
            <span className="wz-entry-icon">⬇</span>
            <strong>Export it</strong>
          </span>
          <span className="hint">
            {packageOnly ? 'The OGraf package, exactly as it came in.' : <>
            Just the files: OGraf, CasparCG, SPX, LiveOS, an OBS/vMix overlay
            {isRenderConfigured() ? ', or a rendered video' : ''}.</>}{' '}
            {/* This door asks NOTHING before it writes - it saves and opens the export window -
                so the one place the save can be described accurately is the door's own face. */}
            {librarySentence}
          </span>
        </button>
        {onEditArtwork && <button className="wz-entry-card" onClick={onEditArtwork} disabled={busy} data-testid="wz-finish-edit-artwork">
          <span className="wz-entry-head"><strong>Edit this graphic <span className="wz-beta-tag">Alpha</span></strong></span>
          <span className="hint">Move and scale artwork, or add text and shapes.</span>
        </button>}
      </div>

      <div className="panel-section" style={{ marginTop: 24, paddingTop: 16, borderTop: '1px solid var(--border-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ fontSize: '13px' }}>
          {/* --text, not --fg: there has never been a `--fg` token, so this line rendered in
              whatever colour it inherited rather than the brightest one it asked for. */}
          <strong style={{ display: 'block', color: 'var(--text)' }}>How did we do?</strong>
        </div>
        <BetaFeedbackButton area="wizard" />
      </div>

      {pendingDest && (
        <WizardConfirm
          title={
            replacing
              ? 'Replace it in this production?'
              : savingOver
              ? `Save over ${graphicName} and add it here?`
              : 'Add it to this production?'
          }
          confirmLabel={
            replacing
              ? 'Replace it and go there'
              : savingOver
              ? 'Save over it and go there'
              : 'Add it and go there'
          }
          cancelLabel="Cancel"
          onConfirm={() => {
            setPendingDest(null);
            onAddToProduction(pendingDest);
          }}
          onCancel={() => setPendingDest(null)}
          testid="wz-finish-production-confirm"
        >
          <p className="wz-confirm-lead">
            <strong>{savedAs}</strong> {replacing ? 'goes back into' : 'goes into'} this production
            {pooledAs !== savedAs && <> as <strong>{pooledAs}</strong></>}:
          </p>
          {/* THE PART THAT EARNS THE DIALOG. The dropdown above can be walked past without
              being read; this cannot. */}
          <div className="wz-confirm-dest" data-testid="wz-finish-production-confirm-dest">
            <span className="wz-confirm-dest-name">
              {pendingShow ? pendingShow.name : pendingDest.kind === 'new' ? pendingDest.name : 'This production'}
            </span>
            <p className="hint">
              {replacing
                ? `Already holds a graphic called ${pooledAs}. This one takes its place.`
                : pendingShow
                ? `Already has ${pendingShow.graphics.length} graphic${pendingShow.graphics.length === 1 ? '' : 's'}.`
                : 'A new production. This is its first graphic.'}
            </p>
          </div>
          <ul>
            <li>
              {renamingTo
                ? `The graphic you just saved is renamed to ${graphicName}. Its data rows stay.`
                : savingOver
                ? `${graphicName} is saved over the version in your library. Its data rows stay.`
                : `${savedAs} is saved to your library.`}
              {separate && <> {graphicName} and its cues stay as they are.</>}
              {unresolved.length > 0 && replace && <> The earlier one is kept as {reimport!.copyName}.</>}
            </li>
            <li>
              {replacing
                ? 'The copy in the production is replaced. Its cues and its playout layer stay.'
                : 'A copy joins the production, with its first cue ready to take.'}
              {movedAside && <> Its picture graphic is renamed {movedAside.name}.</>}
              {replacing && strandedFields.length > 0 && (
                <>
                  {' '}
                  Cue values for {strandedFields.join(', ')} no longer match a field in this
                  version and are ignored on air; new fields start from their defaults.
                </>
              )}
              {/* A copy with no library link is matched by NAME, so replacing it also moves the
                  production's link onto this graphic. Worth saying only when another graphic
                  carries the name, because that is when the link moves OFF something. A copy
                  already linked to this graphic moves nothing. */}
              {replacing && !replacedCopy?.graphicId && sharesNameWith && (
                <>
                  {' '}
                  This production points at this graphic from now on, not at the other one called{' '}
                  {graphicName}.
                </>
              )}
            </li>
          </ul>
          {savingOver && (
            <p className="hint">Meant a separate graphic? Cancel and give it its own name.</p>
          )}
          {separate && (
            <p className="hint">Meant to replace {graphicName}? Cancel and tick Replace anyway.</p>
          )}
        </WizardConfirm>
      )}
    </div>
  );
}
