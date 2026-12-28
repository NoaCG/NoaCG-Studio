// `controls-missing-live` (docs/work-specs/pinned-live-controls/spec.md AC-9): a live operation the
// graphic DECLARES and leaves unmet. Only on that evidence: a number or a few-option field with no
// control is preparation by design (a quiz show's Answers shown, a clock's duration) and numbers
// already get their stepper, so a field alone is never a finding. A warning, never a block.
//
// Types and a module without imports only, so Node reads this file directly (cli/test/unit.test.mjs).

import { plainLabel } from '../blocks/controlLabels.ts';
import type { AnimMachine } from '../blocks/animData';
import type { SpxField } from '../model/types';
import type { ValidationIssue } from './validateTemplate';

export const CONTROLS_MISSING_LIVE = 'controls-missing-live';

export function missingLiveControls(machine: AnimMachine, fieldIds: ReadonlySet<string>): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const declared = new Set((machine.controls ?? []).map((c) => c.event));
  const reported = new Set<string>();
  for (const group of machine.groups) {
    for (const t of group.transitions) {
      // `next` is the transport's own Next, never a declared button.
      if (t.trigger !== 'operator' || !t.event || t.event === 'next' || declared.has(t.event) || reported.has(t.event)) continue;
      reported.add(t.event);
      issues.push({
        rule: CONTROLS_MISSING_LIVE,
        message: `The machine has an operator arrow "${t.event}" but no machine.controls entry for it: give it a label and the field it sets, adjusts or carries.`,
      });
    }
  }
  for (const control of machine.controls ?? []) {
    for (const [verb, keys] of [['sets', control.set], ['adjusts', control.adjust]] as const) {
      for (const key of Object.keys(keys ?? {})) {
        if (!fieldIds.has(key)) issues.push({ rule: CONTROLS_MISSING_LIVE, message: `Machine controls: "${control.event}" ${verb} "${key}", but no field has that id.` });
      }
    }
  }
  return issues;
}

export const CONTROLS_NAME_TEAMS = 'controls-name-teams';
export const CONTROLS_NO_START = 'controls-no-start';

type CheckedField = Pick<SpxField, 'field' | 'title' | 'ftype' | 'value'>;

/** Buttons that name the two teams in more than one way ("Goal A" beside "-1 Home"), or by the name that is
 *  typed now or its short form ("Clear KET 1" for Kettula), which stays when the next match has other teams.
 *  Read as every surface without on-air values reads them (`plainLabel`). Both sides have to be there before
 *  anything counts as a team, and letters that stand for answers or groups never do. */
export function teamNamesOnButtons(machine: AnimMachine, fields: readonly CheckedField[]): ValidationIssue[] {
  const labels = (machine.controls ?? []).map((c) => plainLabel(c.label ?? '')).filter(Boolean);
  const literal = (machine.controls ?? []).map((c) => (c.label ?? '').replace(/\{[^{}]*\}/g, ' '));
  const names = fields
    .filter((f) => f.ftype === 'textfield' && /\b(team|side|club|home|away|guests?|visitors?)\b/i.test(f.title ?? ''))
    .map((f) => (f.value ?? '').trim())
    .filter((name) => name.length > 1 && !/^(home|away)$/i.test(name));
  const wordsOf = (text: string) => text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const says = (text: string, name: string) =>
    ` ${wordsOf(text).join(' ')} `.includes(` ${wordsOf(name).join(' ')} `) ||
    wordsOf(text).some((word) => /^\p{Lu}{3,4}$/u.test(word) && name.toUpperCase().startsWith(word));
  /** One example, when both sides are named in this way. */
  const way = (among: string[], sides: ((label: string) => boolean)[]) => {
    const found = [...new Set(sides.map((side) => among.findIndex(side)).filter((at) => at >= 0))];
    return found.length > 1 ? [labels[found[0]]] : [];
  };
  const word = (name: string) => (label: string) => wordsOf(label).some((w) => w === name || (name.length > 1 && w.toLowerCase() === name));
  const lettersAreTeams = !/\b(answer|option|choice|group|pool|seat|camera|cam) [A-D]\b/i.test([...labels, ...fields.map((f) => f.title ?? '')].join('\n'));
  const typed = way(literal, [...new Set(names)].map((name) => (label) => says(label, name)));
  const ways = [...(lettersAreTeams ? way(labels, [word('A'), word('B')]) : []), ...way(labels, [word('home'), word('away')]), ...typed];
  if (ways.length < 2 && !typed.length) return [];
  const examples = ways.map((label) => `"${label}"`).join(', ');
  return [{
    rule: CONTROLS_NAME_TEAMS,
    message:
      (ways.length > 1 ? `The buttons name a team in ${ways.length} ways: ${examples}. ` : `The button ${examples} names a team by the name typed now, and keeps it when the team changes. `) +
      'Name the field that shows the team in every label, always with the same word for when it is empty: "Goal {f0|A}", "-1 {f0|A}". The button then reads the name on air.',
  }];
}

/** Something with a time of its own (a penalty) that a button clears and only typing starts. When its time has
 *  run out by itself, the same number typed again is the value the graphic has already, so nothing starts. The
 *  evidence is a press that empties a field and puts a time back, with no button that sends that field. */
export function clearedButNeverStarted(machine: AnimMachine, fields: readonly CheckedField[]): ValidationIssue[] {
  const controls = machine.controls ?? [];
  const titleOf = (key: string) => fields.find((f) => f.field === key)?.title || key;
  const starts = (key: string) => controls.some((c) => c.payload?.includes(key) || c.set?.[key]);
  for (const control of controls) {
    const set = Object.entries(control.set ?? {});
    const emptied = set.find(([key, value]) => value === '' && !starts(key));
    if (!emptied || !set.some(([, value]) => /^\d{1,2}:\d\d$/.test(value))) continue;
    return [{
      rule: CONTROLS_NO_START,
      message: `"${plainLabel(control.label ?? '') || control.event}" clears "${titleOf(emptied[0])}" and its time, but no button starts it. Once the time has run out, the same value typed again changes nothing, so the second one never shows. Give it a button that sends the field ("payload": ["${emptied[0]}"]) and starts the time on every press.`,
    }];
  }
  return [];
}
