// WHICH GRAPHICS REACH THE HOST (docs/work-specs/host-page/spec.md D2, phase 1): the production's
// message graphic (`Show.messageTarget`) and every quiz board, each with the fields the host reads.
// The Host tab sends this list to the server (migration 0150, `host_set`); the host page then
// shows the text of whichever of them is on air. Phase 2 lets the operator tick others.
//
// By field TITLE, the same reading the rest of the product makes (control/messageStaging.ts): a
// message's name and body, a quiz board's Question, its "Answer A".."Answer D" and its Correct
// answer, which holds a letter. A Selected answer is the contestant's pick, never the answer.
//
// Pure and Node-importable (scripts/host-graphics.test.mjs).

import type { Show } from '../model/shows';
import { isQuizBoard, lastTitled, messageFields } from './messageStaging.ts';

/** The same shape as audience/hostSetup.ts `HostGraphic`, which sends it (the layers may not
 *  import each other; the Host tab passes one to the other, so the compiler holds them equal). */
export interface HostGraphic {
  /** The graphic's control key: its name, as the command log names it. */
  g: string;
  kind: 'message' | 'quiz';
  /** The fields the host reads, in reading order, with the label the host page shows. */
  fields: { f: string; label: string }[];
  /** A quiz board's Correct answer field, or null. */
  answer: string | null;
}

/** The server's bounds (0150): at most 64 graphics, 8 fields each, labels of 60 characters. */
const MAX_GRAPHICS = 64;
const MAX_FIELDS = 8;
const label = (title: string | undefined, fallback: string) => ((title ?? '').trim() || fallback).slice(0, 60);

type Field = { field: string; title?: string };

function quiz(fields: readonly Field[]): Pick<HostGraphic, 'fields' | 'answer'> {
  const question = lastTitled(fields, ['question']);
  const options = fields.filter((f) => /^answer [a-z]$/i.test((f.title ?? '').trim()));
  const read = [
    ...(question ? [{ f: question, label: 'Question' }] : []),
    ...options.map((f) => ({ f: f.field, label: label(f.title, 'Answer') })),
  ];
  return { fields: read.slice(0, MAX_FIELDS), answer: lastTitled(fields, ['correct answer']) };
}

/** The graphics whose taken text reaches the host, in pool order. */
export function hostGraphics(show: Pick<Show, 'graphics' | 'messageTarget'>): HostGraphic[] {
  const out: HostGraphic[] = [];
  // The pool is keyed by name, but the server refuses a name listed twice, which would refuse the
  // whole list: the first one wins.
  const seen = new Set<string>();
  for (const g of show.graphics) {
    if (out.length >= MAX_GRAPHICS) break;
    if (!g.name || g.name.length > 200 || seen.has(g.name)) continue;
    seen.add(g.name);
    const fields = g.template.fields ?? [];
    if (isQuizBoard(fields)) {
      const read = quiz(fields);
      if (read.fields.length || read.answer) out.push({ g: g.name, kind: 'quiz', ...read });
      continue;
    }
    if (g.id !== show.messageTarget) continue;
    const at = messageFields(fields);
    if (!at) continue;
    const named = at.name ? [{ f: at.name, label: 'Name' }] : [];
    out.push({ g: g.name, kind: 'message', fields: [...named, { f: at.body, label: 'Message' }], answer: null });
  }
  return out;
}
