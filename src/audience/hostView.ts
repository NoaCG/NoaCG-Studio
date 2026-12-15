// THE HOST PAGE (docs/work-specs/host-page/spec.md, phase 1): what the presenter's tablet shows
// on the presenter link, `/join?pv=<presenter slug>`. The note from the operator, then the
// messages and quiz items on air, the quiz ones with their correct answer.
//
// Only the join page (src/join/main.ts) imports this. Its server read, host_view_by_slug
// (migration 0150), carries the quiz answer, so no live page names it: the live surface
// (scripts/live-surface.mjs) then leaves it out, and the presenter slug stays its only door.
// Read-only: the host page has no controls and writes nothing.

import { getSupabase } from '../backend/supabase';

/** One graphic on air, as the host reads it. `fields` are the listed fields that hold text. */
export interface HostItem {
  g: string;
  kind: 'message' | 'quiz';
  fields: { label: string; value: string }[];
  /** A quiz board's Correct answer: the letter, as the board holds it. */
  answer: string | null;
}

export interface HostView {
  name: string;
  /** The Host tab has sent its list of graphics at least once. */
  setup: boolean;
  note: string;
  items: HostItem[];
}

/** The page for a presenter slug, or null for every refusal (unknown, unpublished, offline). A
 *  request that did not get an answer throws, so the page can keep what it shows through a blip. */
export async function hostViewBySlug(presenterSlug: string): Promise<HostView | null> {
  const sb = await getSupabase();
  if (!sb) return null;
  const { data, error } = await sb.rpc('host_view_by_slug', { p_presenter_slug: presenterSlug });
  if (error) throw new Error(error.message);
  if (!data || typeof data !== 'object') return null;
  return readHostView(data);
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The server's answer in the shape this page draws, anything malformed left out. */
export function readHostView(raw: unknown): HostView {
  const r = (raw ?? {}) as Record<string, unknown>;
  const items: HostItem[] = [];
  for (const it of Array.isArray(r.items) ? r.items : []) {
    const i = (it ?? {}) as Record<string, unknown>;
    if (i.kind !== 'message' && i.kind !== 'quiz') continue;
    const fields = (Array.isArray(i.fields) ? i.fields : [])
      .map((f) => ({ label: text((f as Record<string, unknown>)?.label), value: text((f as Record<string, unknown>)?.value) }))
      .filter((f) => f.value.trim() !== '');
    items.push({ g: text(i.g), kind: i.kind, fields, answer: text(i.answer) || null });
  }
  return { name: text(r.name), setup: r.setup === true, note: text(r.note), items };
}

/** A quiz's answer as the host reads it: the letter and, when the board shows that option, its
 *  text ("B · Helsinki"). A board stores the letter in its Correct answer field and the options in
 *  fields titled "Answer A", "Answer B" and so on. */
export function answerWords(item: HostItem): string | null {
  if (!item.answer) return null;
  const option = item.fields.find((f) => f.label.trim().toLowerCase() === `answer ${item.answer!.trim().toLowerCase()}`);
  return option ? `${item.answer} · ${option.value}` : item.answer;
}

function el(tag: string, className: string, words: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = words;
  return node;
}

/** Draw the page. The note first and large, then one card per item, newest first as the server
 *  orders them. The join stylesheet's classes, so it reads like the rest of the link. */
export function renderHost(root: HTMLElement, view: HostView): void {
  root.className = 'nj nj-host';
  root.textContent = '';
  root.appendChild(el('p', 'nj-title', view.name));
  if (view.note) {
    const note = el('div', 'nj-card nj-host-note', '');
    note.dataset.testid = 'host-note';
    note.appendChild(el('p', 'nj-label', 'Note'));
    note.appendChild(el('p', 'nj-prompt', view.note));
    root.appendChild(note);
  }
  for (const item of view.items) {
    const card = el('div', 'nj-card', '');
    card.dataset.testid = 'host-item';
    card.dataset.kind = item.kind;
    card.appendChild(el('p', 'nj-label', item.kind === 'quiz' ? 'Quiz' : 'Message'));
    // A message's name field comes first and is the smaller line; everything else is the text.
    for (const f of item.fields) {
      const small = item.kind === 'message' && f !== item.fields[item.fields.length - 1];
      // A quiz option keeps the letter the board shows beside it, so "Answer: B" points somewhere.
      const letter = item.kind === 'quiz' ? /^answer ([a-z])$/i.exec(f.label.trim())?.[1]?.toUpperCase() : undefined;
      card.appendChild(el('p', small ? 'nj-note' : 'nj-prompt', letter ? `${letter} · ${f.value}` : f.value));
    }
    const answer = answerWords(item);
    if (answer) {
      const line = el('p', 'nj-host-answer', `Answer: ${answer}`);
      line.dataset.testid = 'host-answer';
      card.appendChild(line);
    }
    root.appendChild(card);
  }
  if (!view.note && view.items.length === 0) {
    root.appendChild(el('p', 'nj-note', view.setup ? 'Nothing on air for you yet.' : 'The operator has not set up this page yet.'));
  }
}
