/** Data only. Creator, Studio and the CLI validate the same portable document. */
type Row = { id: string; label: string; values: Record<string, string> };
type Control = {
  graphic: string;
  label: string;
  group: string;
  fields: Record<string, string>;
};
type Region = { id: string; path: string; x: number; y: number; short: string };
export type ShowBoard = {
  version: 1;
  title: string;
  selector: string;
  selected: string;
  records: Row[];
  controls: Control[];
  map?: { width: number; height: number; regions: Region[] };
};

function ensure(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error('Dashboard: ' + reason);
}
function object(v: unknown, keys?: string[]): Record<string, unknown> {
  ensure(v && typeof v === 'object' && !Array.isArray(v), 'expected an object');
  for (const k of Object.keys(v)) {
    ensure(
      !['__proto__', 'constructor', 'prototype'].includes(k) && (!keys || keys.includes(k)),
      'unexpected property ' + k,
    );
  }
  return v as Record<string, unknown>;
}
function name(v: unknown, max = 100): string {
  ensure(typeof v === 'string' && v.trim() && v.length <= max, 'expected a name of 1–' + max + ' characters');
  return v;
}
function list(v: unknown, max: number): unknown[] {
  ensure(Array.isArray(v) && v.length && v.length <= max, 'expected 1–' + max + ' items');
  return v;
}
function coord(v: unknown, max: number): number {
  ensure(typeof v === 'number' && v >= 0 && v <= max, 'map coordinate out of range');
  return v;
}
export function validateShowBoard(input: unknown): ShowBoard {
  const b = object(input, ['version', 'title', 'selector', 'selected', 'records', 'controls', 'map']);
  ensure(b.version === 1, 'expected version 1');
  const ids = new Set<string>();
  const records = list(b.records, 256).map((item) => {
    const row = object(item, ['id', 'label', 'values']);
    const id = name(row.id);
    ensure(!ids.has(id), 'duplicate record ' + id);
    ids.add(id);
    const values = Object.fromEntries(
      Object.entries(object(row.values)).map(([k, v]) => {
        ensure(typeof v === 'string' && v.length <= 2000, 'expected text up to 2000 characters for ' + k);
        return [name(k), v];
      }),
    );
    return { id, label: name(row.label), values };
  });
  const selected = name(b.selected);
  ensure(ids.has(selected), 'unknown selection');
  const graphics = new Set<string>();
  const controls = list(b.controls, 64).map((item) => {
    const c = object(item, ['graphic', 'label', 'group', 'fields']);
    const graphic = name(c.graphic);
    ensure(!graphics.has(graphic), 'duplicate control for ' + graphic);
    graphics.add(graphic);
    const entries = Object.entries(object(c.fields));
    ensure(entries.length && entries.length <= 100, 'expected 1–100 fields per control');
    const fields = Object.fromEntries(
      entries.map(([field, v]) => {
        const key = name(v);
        ensure(/^f(0|[1-9]\d{0,2})$/.test(field), 'invalid field ID ' + field);
        for (const row of records)
          ensure(
            Object.prototype.hasOwnProperty.call(row.values, key),
            'missing ' + key + ' in ' + row.label,
          );
        return [field, key];
      }),
    );
    return { graphic, label: name(c.label), group: name(c.group), fields };
  });
  const board: ShowBoard = {
    version: 1,
    title: name(b.title),
    selector: name(b.selector),
    selected,
    records,
    controls,
  };
  if (b.map !== undefined) {
    const m = object(b.map, ['width', 'height', 'regions']);
    const width = coord(m.width, 4096),
      height = coord(m.height, 4096);
    ensure(width && height, 'invalid map size');
    const regions = list(m.regions, 256).map((item) => {
      const r = object(item, ['id', 'path', 'x', 'y', 'short']);
      const id = name(r.id),
        path = name(r.path, 8192);
      ensure(ids.delete(id), 'duplicate or unknown region ' + id);
      ensure(/^\s*[Mm][MmZzLlHhVvCcSsQqTtAaEe0-9+.,\s-]+$/.test(path), 'expected SVG path data');
      return {
        id,
        path,
        x: coord(r.x, width),
        y: coord(r.y, height),
        short: name(r.short, 12),
      };
    });
    ensure(!ids.size, 'missing map regions');
    board.map = { width, height, regions };
  }
  return board;
}
export function readShowBoard(raw: unknown): ShowBoard | null {
  try {
    return validateShowBoard(raw);
  } catch {
    return null;
  }
}
export function boardFields(board: ShowBoard, graphic: string): Record<string, string> {
  const row = board.records.find((r) => r.id === board.selected);
  const control = board.controls.find((c) => c.graphic === graphic);
  if (!row || !control) return {};
  return Object.fromEntries(Object.entries(control.fields).map(([field, key]) => [field, row.values[key]]));
}

/** One plain text input must own each mapped ID, even after re-import. */
export function isBoardTextField(
  fields: readonly { field: string; ftype: string }[] | undefined,
  field: string,
): boolean {
  const targets = fields?.filter((f) => f.field === field);
  return targets?.length === 1 && ['textfield', 'textarea'].includes(targets[0].ftype);
}

/** A linked, typed, candidate or control cue has its own source of truth. */
export function isNativeBoardCue(cue: object): boolean {
  return !(['source', 'typed', 'selection', 'control'] as const).some(
    (key) => (cue as Record<string, unknown>)[key],
  );
}
