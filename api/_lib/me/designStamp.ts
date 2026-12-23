// THE DESIGN A DELIVERY STORED, as a stamp on the record it wrote (`origin.design`), so a later
// delivery can tell a graphic nobody has touched from one somebody edited in the studio since
// (src/model/deliveryPlan.ts): an update never replaces work a person did by hand.
//
// It covers the code and the files, and nothing a person may change without changing the design: name,
// folder, saved entries, stamps. A file is known by its CONTENT, under both names a synced record may
// give it (src/backend/assets.ts): the sha-256 of its data URL, and the 32-bit hash a library
// record's files still use. A record that never left the server holds the data itself. Anything else
// does not match, which reads as edited: the safe side, since nothing is then replaced.

import { sha256 } from '../http.js';
import type { LibraryRecordFacts } from '../agentAccessStore.js';
import type { DesignStamp } from '../../../src/model/graphicDoc.js';

interface Design {
  html?: unknown;
  css?: unknown;
  js?: unknown;
  assets?: unknown;
}

const files = (template: Design): Array<{ path: string; data: string }> =>
  (Array.isArray(template.assets) ? template.assets : [])
    .map((a: { path?: unknown; data?: unknown } | null) => ({ path: String(a?.path ?? ''), data: typeof a?.data === 'string' ? a.data : '' }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

const codeOf = (template: Design): string => sha256(JSON.stringify([template.html ?? '', template.css ?? '', template.js ?? '']));

/** src/backend/assets.ts `contentHash`, repeated: that file needs a browser. */
export function shortHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** `shorts`: the 32-bit name of each stored file the template refers to, by its reference (media.ts):
 *  a reference alone names its file by one hash, and the studio may store it under the other. */
export function designStamp(template: Design, shorts?: Map<string, string>): DesignStamp {
  return {
    code: codeOf(template),
    files: files(template).map(({ path, data }) => {
      const [strong, short] = namesOf(data);
      return [path, strong, short || (shorts?.get(data) ?? '')];
    }),
  };
}

const REFERENCE = /^spx-storage:.*\/(?:s256-([0-9a-f]{64})|([0-9a-f]{8}))$/;

/** A file's content names: both for data, the one it carries for a reference to a stored file. */
function namesOf(data: string): [string, string] {
  const ref = REFERENCE.exec(data);
  return ref ? [ref[1] ?? '', ref[2] ?? ''] : [sha256(data), shortHash(data)];
}

/** Is `template` still the design the stamp was taken of? */
export function sameDesign(template: Design, stamp: DesignStamp): boolean {
  const now = files(template);
  return codeOf(template) === stamp.code
    && now.length === stamp.files.length
    && now.every(({ path, data }, i) => {
      const [name, strong, short] = stamp.files[i];
      const [s, h] = namesOf(data);
      return path === name && ((s !== '' && s === strong) || (h !== '' && h === short));
    });
}

/** The stamp a stored record carries, or null for one written before stamps or by anything else. */
export function readDesignStamp(origin: unknown): DesignStamp | null {
  const design = (origin as { design?: unknown } | null | undefined)?.design as Partial<DesignStamp> | undefined;
  return design && typeof design.code === 'string' && Array.isArray(design.files) && design.files.every((f) => Array.isArray(f) && f.length === 3) ? (design as DesignStamp) : null;
}

/** Was this record's design changed by hand since a delivery wrote it - in the library, or in the
 *  production's own copy (`copy`)? A record from before design stamps is untouched only while it
 *  still carries the stamp it was made with. */
export function editedSince(record: LibraryRecordFacts, copy: unknown): boolean {
  if (!record.template) return true;
  const stored = readDesignStamp(record.origin);
  if (stored ? !sameDesign(record.template, stored) : record.createdAt !== record.updatedAt) return true;
  const stamp = stored ?? designStamp(record.template);
  return copy !== null && typeof copy === 'object' && !sameDesign(copy, stamp);
}
