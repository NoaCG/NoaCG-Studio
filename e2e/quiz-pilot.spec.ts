// covers: src/templates/quiz/**
// covers: src/components/home/{ProductionPage,CueRundown,PlayoutMonitors,ServerCueEditor,RailResizer}.tsx
// covers: src/components/home/CueEditor.tsx
// covers: src/control/playoutSession.ts, src/control/productionDataSession.ts, src/components/home/useStorePart.ts
// covers: src/components/home/CueActions.tsx
// covers: src/control/cueDraft.ts
// covers: src/control/{graphicVerbs,verbView,verbDispatch,airState,takeBlockers}.ts
// covers: src/control/quizSheet.ts, src/control/cueSheet.ts, src/control/sheetCues.ts, src/control/fileSource.ts, src/components/home/useRundownAuthoring.ts
// focus

import { test, expect, type Page } from '@playwright/test';
import { bootstrapGraphic, openProductionWithCurrent } from './_create';
import { expectMachineState } from './_stage';
import { openWorkspace } from './_workspace';
import { settleDurableWrites } from './_durable';
import { parkFocusOffControls } from './_keys';
import JSZip from 'jszip';

// THE QUIZ PILOT (docs/INTERACTIVE_PLAYOUT_PLAN.md Phase 3): the controlled sequence a student
// production runs — question on air, a HIDDEN contestant pick locked without showing, the
// choice revealed as its own beat, the verdict, the audience percentages, and the next
// question loaded from the production's own bank. All from the production dashboard, all
// deliberate; data never airs itself.

async function productionFor(page: Page, name: string): Promise<void> {
  await openProductionWithCurrent(page, name);
}

test('the hidden-pick quiz sequence: seal, reveal choice, verdict, audience result — then the next question from the bank', async ({ page }) => {
  test.setTimeout(120_000);
  await bootstrapGraphic(page, { name: 'Arena Quiz' });
  await productionFor(page, 'Quiz Night');

  // ── The question bank, authored on the Data tab - which opens in its OWN browser tab now,
  //    so Playout stays up on `page` while the bank is typed on `data`. ──
  const data = await openWorkspace(page, 'data');
  await data.getByTestId('add-dataset').click();
  const dataset = data.locator('.pd-dataset');
  const fill = async (rowIndex: number, cells: string[]) => {
    const row = dataset.locator('tbody tr').nth(rowIndex);
    for (let i = 0; i < cells.length; i++) await row.locator('td input').nth(i).fill(cells[i]);
  };
  await fill(0, ['Which planet is known as the Red Planet?', 'Venus', 'Mars', 'Pluto', 'Titan', 'B']);
  await data.getByTestId('add-row').click();
  await fill(1, ['Which ocean is the largest?', 'Atlantic', 'Indian', 'Pacific', 'Arctic', 'C']);
  // The bank has to be DURABLE before the Playout tab reads it: the workspace tab writes, the
  // durable store announces, and only then does this tab's mirror hold the rows.
  await settleDurableWrites(data);
  await data.close();
  await expect(page.getByTestId('production-verbs')).toBeVisible();

  const chip = page.getByTestId('machine-state-chip');
  const program = page.frameLocator('[data-testid="program-stage"] iframe');

  // Load next row with nothing loaded yet = the bank's FIRST question, into the draft.
  await page.getByTestId('cue-load-next').click();
  await expect(page.getByTestId('cue-field-f0')).toHaveValue('Which planet is known as the Red Planet?');

  // ── On air. ──
  await page.getByTestId('verb-take').click();
  await expectMachineState(page, 'Question');

  // The contestant says "B". The operator records it as DATA — the segmented row under the
  // editor's Advanced, then a live ✎ Update — and NOTHING paints: the pick is in the graphic,
  // invisible.
  await page.getByTestId('cue-advanced-toggle').click();
  await page.getByTestId('cue-field-f6-opt-B').click();
  await page.getByTestId('verb-update').click();
  await expect(program.locator('#f6')).toHaveText('B');
  await expect(program.locator('.quiz-option.quiz-sel')).toHaveCount(0);

  // Lock it — straight from the question. The board shows LOCKED, still not which answer.
  await page.getByTestId('cue-action-lock').click();
  await expect(chip).toHaveText('Locked, choice hidden');
  await expect(program.locator('.quiz')).toHaveClass(/quiz-locked/);
  await expect(program.locator('.quiz-option.quiz-sel')).toHaveCount(0);
  // A late change is structurally impossible: select's arrows leave question/selected only,
  // so every one-press pick option is disabled.
  await expect(page.getByTestId('cue-action-select').getByRole('button')).toHaveCount(4);
  for (const letter of ['A', 'B', 'C', 'D']) await expect(page.getByTestId(`cue-pick-select-${letter}`)).toBeDisabled();

  // Reveal the choice — its own deliberate beat. NOW the pick shows, still locked.
  await page.getByTestId('cue-action-revealChoice').click();
  await expect(chip).toHaveText('Locked in');
  await expect(program.locator('.quiz-option').nth(1)).toHaveClass(/quiz-sel/);
  await expect(program.locator('.quiz')).toHaveClass(/quiz-locked/);

  // The verdict. B is correct — the picked row lights as the winner.
  await page.getByTestId('cue-action-judge').click();
  await expect(chip).toHaveText('Reveal');
  await expect(program.locator('.quiz-option').nth(1)).toHaveClass(/quiz-correct/);

  // Audience result: type the percentages, fire the beat — the chips appear on the rows.
  // The numbers were DATA the whole time; the state is what shows them.
  await page.getByTestId('cue-field-f7').fill('12 | 61 | 18 | 9');
  await page.getByTestId('cue-action-audience').click();
  await expect(chip).toHaveText('Audience result');
  await expect(program.locator('.quiz-aud')).toHaveCount(4);
  await expect(program.locator('.quiz-aud').nth(1)).toHaveText('61%');

  // THE ANSWER KEY IS CORRECTABLE ON AIR, in this state too (acceptance pass, 2026-08-06:
  // "it shows the wrong correct answer"). The audience state repainted its verdict only when
  // one was MISSING, so a corrected letter left the mark on the old row while the field said
  // otherwise. A percentage edit must still leave the verdict alone — that is why the guard
  // exists — so both halves are pinned here.
  await page.getByTestId('cue-field-f5-opt-D').click();
  await page.getByTestId('verb-update').click();
  await expect(program.locator('.quiz-option').nth(3)).toHaveClass(/quiz-correct/);
  await expect(program.locator('.quiz-option.quiz-correct')).toHaveCount(1);
  await expect(program.locator('.quiz-aud').nth(1)).toHaveText('61%');
  await page.getByTestId('cue-field-f7').fill('12 | 55 | 18 | 15');
  await page.getByTestId('verb-update').click();
  await expect(program.locator('.quiz-aud').nth(1)).toHaveText('55%');
  await expect(program.locator('.quiz-option').nth(3)).toHaveClass(/quiz-correct/);
  // Put the key back so the bank walk below starts from the authored answer.
  await page.getByTestId('cue-field-f5-opt-B').click();
  await page.getByTestId('verb-update').click();

  // ── The NEXT question: Load next row loads row 2 into the DRAFT (air untouched), Take airs it
  // clean — a fresh entrance is the reset, both halves at once. ──
  await page.getByTestId('cue-load-next').click();
  await expect(page.getByTestId('cue-field-f0')).toHaveValue('Which ocean is the largest?');
  await expect(program.locator('#f0')).not.toHaveText('Which ocean is the largest?');
  // RE-TAKE, not TAKE: the primary control is a toggle, so on a layer that is already live it
  // means "take it off" (and says so). Airing the next question over a live one is a re-take —
  // it sends the loaded values and replays the entrance, which is the reset both halves need.
  await page.getByTestId('verb-retake').click();
  await expect(program.locator('#f0')).toHaveText('Which ocean is the largest?');
  await expectMachineState(page, 'Question');
  await expect(program.locator('.quiz-option.quiz-correct')).toHaveCount(0);
  await expect(program.locator('.quiz-aud')).toHaveCount(0);
  // The bank is exhausted — Load next row says so instead of wrapping silently.
  await expect(page.getByTestId('cue-load-next')).toBeDisabled();
});

test('the TV-style flow still stands: select paints immediately, lock follows, verdict tells the wrong pick apart', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'House Quiz' });
  await productionFor(page, 'Studio Quiz');

  const chip = page.getByTestId('machine-state-chip');
  const program = page.frameLocator('[data-testid="program-stage"] iframe');
  await page.getByTestId('verb-take').click();
  await expectMachineState(page, 'Question');

  // Select C on air in one press (the millionaire drama: the pick shows the moment it is made)…
  await page.getByTestId('cue-pick-select-C').click();
  await expect(chip).toHaveText('Answer selected');
  await expect(program.locator('.quiz-option').nth(2)).toHaveClass(/quiz-sel/);

  // …lock, judge: C was wrong (B is correct) — the two rows wear different treatments.
  await page.getByTestId('cue-action-lock').click();
  await expect(chip).toHaveText('Locked in');
  await page.getByTestId('cue-action-judge').click();
  await expect(program.locator('.quiz-option').nth(1)).toHaveClass(/quiz-correct/);
  await expect(program.locator('.quiz-option').nth(2)).toHaveClass(/quiz-wrong/);
});

// QUESTIONS FROM A SPREADSHEET (issue #764): the quiz cue's ⋯ takes one file of questions and lays
// them out as one cue each, after it, in file order, as one undoable step. A wrong row refuses the
// whole file and names the row.
test('a spreadsheet of questions becomes one cue per question, a wrong row is refused whole, and one undo takes them back', async ({ page }) => {
  await bootstrapGraphic(page, { name: 'Sticker Quiz' });
  const showId = await openProductionWithCurrent(page, 'Sheet Quiz');
  const labels = () => page.getByTestId('cue-list').locator('.pd-cue .pd-cue-label strong').allTextContents();
  const stored = () => page.evaluate(async (id) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return loadShows().find((s) => s.id === id)!.cues!.map((c) => ({ label: c.label, values: c.values, auto: c.auto }));
  }, showId);
  await expect.poll(labels).toHaveLength(1);
  const [source] = await labels();
  const note = page.getByTestId('rundown-note');
  const importFile = async (name: string, buffer: Buffer) => {
    await page.getByTestId('cue-menu').first().click();
    const item = page.getByTestId('cue-import-questions');
    // The no-header rule, where the item is chosen.
    await expect(item).toHaveAttribute('title', 'One row per question: Question, the answers, the correct letter. A header row is optional and can add Duration, in seconds.');
    const chooser = page.waitForEvent('filechooser');
    await item.click();
    await (await chooser).setFiles({ name, mimeType: 'application/octet-stream', buffer });
  };

  // A header row in plain names, a column the import does not use, a comma inside a question, and
  // a question with three answers. A Duration times its own cue; an empty one leaves it manual, as the
  // source cue is.
  await importFile('quiz.csv', Buffer.from('\ufeffQuestion,Answer A,Answer B,Answer C,Answer D,Correct,Round,Duration\r\n'
    + '"Which planet, by colour, is red?",Venus,Mars,Pluto,Titan,B,1,20\r\n'
    + 'Largest ocean?,Atlantic,Indian,Pacific,,C,1,\r\n'));
  await expect(note).toHaveText('✓ 2 questions added. Ignored column: Round.');
  await expect.poll(labels).toEqual([source, '1. Which planet, by colour, is red?', '2. Largest ocean?']);
  const fields = await page.evaluate(async (id) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const title = Object.fromEntries(loadShows().find((s) => s.id === id)!.graphics[0].template.fields.map((f) => [f.title, f.field]));
    return title as Record<string, string>;
  }, showId);
  const [, red, ocean] = await stored();
  expect([red.values[fields['Question']], red.values[fields['Answer D']], red.values[fields['Correct answer']], red.values[fields['Answers shown']]])
    .toEqual(['Which planet, by colour, is red?', 'Titan', 'B', '4']);
  expect([ocean.values[fields['Answer C']], ocean.values[fields['Answer D']], ocean.values[fields['Correct answer']], ocean.values[fields['Answers shown']]])
    .toEqual(['Pacific', '', 'C', '3']);
  expect([red.auto, ocean.auto]).toEqual([{ after: 20, then: 'out' }, undefined]);
  await expect(page.getByTestId('cue-list').getByTestId('cue-auto')).toHaveText(['0:20 → Out']);
  await page.screenshot({ path: test.info().outputPath('quiz-import.png') });

  // A malformed file is refused with its row, and nothing of it lands.
  await importFile('broken.csv', Buffer.from('Question,A,B,Correct\nFirst?,x,y,A\n,x,y,B\n'));
  await expect(note).toHaveText('Row 3 has no question.');
  await importFile('wide.csv', Buffer.from('Question,A,B,Correct\nOnly?,x,y,C\n'));
  await expect(note).toHaveText('Row 2: the correct answer must be A or B.');
  await importFile('nocorrect.csv', Buffer.from('Question,A,B\nOnly?,x,y\n'));
  await expect(note).toHaveText('The header row has no Correct column.');
  await importFile('clock.csv', Buffer.from('Question,A,B,Correct,Duration\nOnly?,x,y,A,0:30\n'));
  await expect(note).toHaveText('Row 2: Duration must be seconds, from 0.5 to 86400.');
  await importFile('five.csv', Buffer.from('Too many?,a,b,c,d,e,A\n'));
  await expect(note).toHaveText('Row 1 has 5 answers. This graphic shows at most 4.');
  expect(await labels()).toHaveLength(3);

  // An Excel workbook with no header: question, answers, then the correct letter. Excel pads the
  // shorter row to the wider one's width, and each still reads its own key.
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook xmlns:r="r"><sheets><sheet name="Quiz" sheetId="1" r:id="rId1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
  const sheetRow = (r: number, cells: string[]) => `<row r="${r}">`
    + cells.map((t, i) => `<c r="${'ABCDEF'[i]}${r}" t="inlineStr"><is><t>${t}</t></is></c>`).join('') + '</row>';
  zip.file('xl/worksheets/sheet1.xml', '<worksheet><sheetData>'
    + sheetRow(1, ['Yes or no?', 'Yes', 'No', 'B']) + sheetRow(2, ['Primary colour?', 'Pink', 'Grey', 'Blue', 'Teal', 'C'])
    + '</sheetData></worksheet>');
  await page.getByTestId('cue-list').locator('.pd-cue').first().click();
  await importFile('quiz.xlsx', await zip.generateAsync({ type: 'nodebuffer' }));
  await expect(note).toHaveText('✓ 2 questions added.');
  await expect.poll(labels).toEqual([source, '1. Yes or no?', '2. Primary colour?', '1. Which planet, by colour, is red?', '2. Largest ocean?']);
  const [, yes, colour] = await stored();
  expect([yes.values[fields['Correct answer']], yes.values[fields['Answers shown']]]).toEqual(['B', '2']);
  expect([colour.values[fields['Correct answer']], colour.values[fields['Answers shown']]]).toEqual(['C', '4']);

  // One undo takes the whole import back, one redo brings it again.
  await settleDurableWrites(page);
  await parkFocusOffControls(page);
  await page.keyboard.press('Control+z');
  await expect.poll(labels).toEqual([source, '1. Which planet, by colour, is red?', '2. Largest ocean?']);
  await expect(note).toHaveText('✓ Undid: Import questions');
  await settleDurableWrites(page);
  await parkFocusOffControls(page);
  await page.keyboard.press('Control+z');
  await expect.poll(labels).toEqual([source]);
  await settleDurableWrites(page);
  await parkFocusOffControls(page);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(labels).toEqual([source, '1. Which planet, by colour, is red?', '2. Largest ocean?']);
});

// Any other graphic takes a file whose columns are named after its fields: twenty guests are twenty
// lower-third cues without typing one.
test('a guest list becomes one lower-third cue per row, a file it cannot match is refused, and one undo takes it back', async ({ page }) => {
  await bootstrapGraphic(page, 'Hairline');
  const showId = await openProductionWithCurrent(page, 'Guest list');
  const labels = () => page.getByTestId('cue-list').locator('.pd-cue .pd-cue-label strong').allTextContents();
  const note = page.getByTestId('rundown-note');
  await expect.poll(labels).toHaveLength(1);
  const [source] = await labels();
  const importFile = async (text: string) => {
    await page.getByTestId('cue-menu').first().click();
    await expect(page.getByTestId('cue-actions-menu')).toBeVisible();
    await expect(page.getByTestId('cue-import-questions')).toHaveCount(0);
    const chooser = page.waitForEvent('filechooser');
    await page.getByTestId('cue-import-cues').click();
    await (await chooser).setFiles({ name: 'guests.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });
  };

  await importFile('Anna Berg,Host\nBo Lind,Chef\n');
  await expect(note).toHaveText("The first row must name columns after this graphic's fields: Name, Title.");
  expect(await labels()).toEqual([source]);

  await importFile('Table,Name,Title,Duration\n4,Anna Berg,Host,8\n5,Bo Lind,,\n');
  await expect(note).toHaveText('✓ 2 cues added. Ignored column: Table.');
  await expect.poll(labels).toEqual([source, 'Anna Berg', 'Bo Lind']);
  const cues = await page.evaluate(async (id) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    const show = loadShows().find((s) => s.id === id)!;
    const key = (title: string) => show.graphics[0].template.fields.find((f) => f.title === title)!.field;
    return show.cues!.slice(1).map((c) => [c.values[key('Name')], c.values[key('Title')], c.auto]);
  }, showId);
  expect(cues).toEqual([['Anna Berg', 'Host', { after: 8, then: 'out' }], ['Bo Lind', '', undefined]]);
  await page.screenshot({ path: test.info().outputPath('guest-import.png') });

  await settleDurableWrites(page);
  await parkFocusOffControls(page);
  await page.keyboard.press('Control+z');
  await expect.poll(labels).toEqual([source]);
  await expect(note).toHaveText('✓ Undid: Import cues');

  // An All together folder takes one cue of a graphic, so from a cue in one the guests land after it.
  await page.evaluate(async (id) => {
    const { addFolderFromSelection, loadShows, setFolderMode } = await __noacgImport('/src/model/shows.ts');
    addFolderFromSelection(id, [loadShows().find((s) => s.id === id)!.cues![0].id]);
    setFolderMode(id, loadShows().find((s) => s.id === id)!.folders![0].id, 'together');
  }, showId);
  await settleDurableWrites(page);
  await importFile('Name\nAnna Berg\n');
  await expect(note).toHaveText('✓ 1 cue added.');
  expect(await page.evaluate(async (id) => {
    const { loadShows } = await __noacgImport('/src/model/shows.ts');
    return loadShows().find((s) => s.id === id)!.cues!.map((c) => !!c.folderId);
  }, showId)).toEqual([true, false]);
});
