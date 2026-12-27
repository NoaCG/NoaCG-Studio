// Made by scripts/build-shared.mjs from NoaCG Studio's source. Do not edit.
// src/control/fieldTable.ts
var MAX_TITLE = 200;
var MIN_ROWS = 3;
var MIN_COLUMNS = 2;
var CELL_KINDS = ["text", "number", "select", "toggle", "color"];
var upper = (text) => {
  const capital = text.charAt(0).toUpperCase();
  return capital.toLowerCase() === text.charAt(0) ? capital + text.slice(1) : text;
};
function readTitle({ key, label }) {
  let title = label.trim().replace(/\s+/g, " ");
  if (title.length > MAX_TITLE) return null;
  let note = null;
  const open = title.endsWith(")") ? title.lastIndexOf(" (") : -1;
  if (open > 0) {
    note = title.slice(open + 2, -1).trim() || null;
    title = title.slice(0, open).trim();
  }
  const at = Math.max(title.lastIndexOf(": "), title.lastIndexOf(" - "), title.lastIndexOf(" – "), title.lastIndexOf(" — "));
  if (at > 0) {
    const column2 = title.slice(title[at] === ":" ? at + 2 : at + 3).trim();
    return column2 ? { key, head: title.slice(0, at).trim(), column: column2, note, sure: true } : null;
  }
  const last = title.lastIndexOf(" ");
  const column = title.slice(last + 1);
  if (last <= 0 || !new RegExp("^\\p{L}{2,}$", "u").test(column)) return null;
  return { key, head: title.slice(0, last), column, note, sure: false };
}
var id = (text) => text.toLowerCase();
function largest(reads) {
  const headsOf = /* @__PURE__ */ new Map();
  for (const r of reads) headsOf.set(id(r.column), (headsOf.get(id(r.column)) ?? /* @__PURE__ */ new Set()).add(id(r.head)));
  let left = [...headsOf].filter(([, heads]) => heads.size >= MIN_ROWS);
  let best = null;
  while (left.length > 0) {
    const columns = /* @__PURE__ */ new Set([left[0][0]]);
    const heads = new Set(left[0][1]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const [column, its] of left) {
        if (columns.has(column) || ![...its].some((h) => heads.has(h))) continue;
        columns.add(column);
        its.forEach((h) => heads.add(h));
        grew = true;
      }
    }
    left = left.filter(([column]) => !columns.has(column));
    const found = reads.filter((r) => columns.has(id(r.column)));
    if (columns.size >= MIN_COLUMNS && found.length > (best?.length ?? 0)) best = found;
  }
  return best;
}
var count = (reads, of) => new Set(reads.map(of).map(id)).size;
function fieldTable(fields) {
  const all = fields.filter((f) => CELL_KINDS.includes(f.kind)).map(readTitle).filter((r) => r !== null);
  const borne = new Set(all.filter((r) => r.sure || /\d/.test(r.head)).map((r) => id(r.column)));
  const whole = largest(all);
  const kept = largest(all.filter((r) => borne.has(id(r.column)))) ?? (whole && whole.length === count(whole, (r) => r.head) * count(whole, (r) => r.column) ? whole : null);
  if (!kept) return null;
  const columns = /* @__PURE__ */ new Map();
  for (const r of kept) if (!columns.has(id(r.column))) columns.set(id(r.column), upper(r.column));
  const order = [...columns.keys()];
  const rows = /* @__PURE__ */ new Map();
  for (const r of kept) {
    const comma = r.head.lastIndexOf(", ");
    const row = rows.get(id(r.head)) ?? {
      section: comma > 0 ? r.head.slice(0, comma).trim() : null,
      title: upper(comma > 0 ? r.head.slice(comma + 2).trim() : r.head),
      note: r.note,
      cells: order.map(() => null)
    };
    const at = order.indexOf(id(r.column));
    if (row.cells[at] !== null) return null;
    row.cells[at] = r.key;
    if (row.note !== r.note) row.note = null;
    rows.set(id(r.head), row);
  }
  const inTable = new Set(kept.map((r) => r.key));
  const first = fields.findIndex((f) => inTable.has(f.key));
  const alone = fields.map((f, i) => ({ key: f.key, i })).filter((f) => !inTable.has(f.key));
  return {
    columns: [...columns.values()],
    rows: [...rows.values()],
    before: alone.filter((f) => f.i < first).map((f) => f.key),
    after: alone.filter((f) => f.i > first).map((f) => f.key)
  };
}

// src/control/sheetTable.ts
var TABLE = "NoaCG table";
var VALUES = "NoaCG values";
var words = (text) => text.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
var isHead = (cell) => [TABLE, VALUES].some((head) => words(cell ?? "") === words(head));
function cellTitle(row, column) {
  const open = row.trimEnd().endsWith(")") ? row.lastIndexOf(" (") : -1;
  return open > 0 ? `${row.slice(0, open).trim()} ${column.trim()} ${row.slice(open + 1).trim()}` : `${row.trim()} ${column.trim()}`;
}
var isTableSheet = (rows) => isHead(rows.find((r) => r.some((c) => c.trim() !== ""))?.[0]);
function tableCells(rows) {
  const out = [];
  let head = null;
  rows.forEach((cells, row) => {
    const name = cells[0] ?? "";
    if (isHead(name)) {
      head = cells;
      return;
    }
    if (!head) return;
    if (words(name) === "") {
      const headings = head.slice(1).map(words).filter(Boolean);
      if (cells.slice(1).some((c) => headings.includes(words(c)))) head = null;
      return;
    }
    const single = words(head[0]) === words(VALUES);
    const last = single ? 1 : head.length - 1;
    for (let col = 1; col <= last; col += 1) {
      if (!single && words(head[col] ?? "") === "") continue;
      const label = single ? name.trim() : cellTitle(name, head[col]);
      const key = words(label);
      if (key !== "" && !/^\d+$/.test(key)) out.push({ key, label, row, col });
    }
  });
  return out;
}
var rowName = (row) => `${row.section ? `${row.section}, ` : ""}${row.title}${row.note ? ` (${row.note})` : ""}`;
function tableSheet(fields, values) {
  const table = fieldTable(fields);
  if (!table) return null;
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const value = (key) => values[key] ?? String(byKey.get(key).defaultValue ?? "");
  const alone = [...table.before, ...table.after];
  const rows = [
    [TABLE, ...table.columns],
    ...table.rows.map((r) => [rowName(r), ...r.cells.map((key) => key ? value(key) : "")]),
    ...alone.length ? [[], [VALUES, "Value"], ...alone.map((key) => [byKey.get(key).label, value(key)])] : []
  ];
  const at = /* @__PURE__ */ new Map();
  table.rows.forEach((r, i) => r.cells.forEach((key, c) => key && at.set(`${i + 1}:${c + 1}`, key)));
  alone.forEach((key, i) => at.set(`${table.rows.length + 3 + i}:1`, key));
  const keys = {};
  const taken = /* @__PURE__ */ new Set();
  for (const cell of tableCells(rows)) {
    const field = at.get(`${cell.row}:${cell.col}`);
    if (!field) continue;
    if (taken.has(cell.key) || words(byKey.get(field).label) !== cell.key) return null;
    taken.add(cell.key);
    keys[field] = cell.key;
  }
  return Object.keys(keys).length === fields.length ? { rows, keys } : null;
}

// src/model/csv.ts
var SEPARATORS = [",", ";", "	"];
function detectSeparator(text) {
  let best = ",";
  let bestScore = -1;
  for (const sep of SEPARATORS) {
    const rows = parseDelimited(text, sep).slice(0, 20);
    if (rows.length === 0) continue;
    const width = rows[0].length;
    if (width < 2) continue;
    const consistent = rows.filter((r) => r.length === width).length;
    const score = consistent * 100 + width;
    if (score > bestScore) {
      bestScore = score;
      best = sep;
    }
  }
  return best;
}
function parseDelimited(text, separator) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  let i = 0;
  const src = text.charCodeAt(0) === 65279 ? text.slice(1) : text;
  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };
  while (i < src.length) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && field === "") {
      quoted = true;
      i += 1;
      continue;
    }
    if (ch === separator) {
      endField();
      i += 1;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      endRow();
      i += ch === "\r" && src[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    field += ch;
    i += 1;
  }
  if (field !== "" || row.length > 0) endRow();
  return rows;
}
function parseJsonTable(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { header: [], rows: [], error: `That is not valid JSON: ${e.message}` };
  }
  if (data && !Array.isArray(data) && typeof data === "object") {
    const arrays = Object.values(data).filter(Array.isArray);
    if (arrays.length === 1) data = arrays[0];
  }
  if (!Array.isArray(data) || data.length === 0) {
    return { header: [], rows: [], error: "Expected a list of rows — an array of objects, or an array of arrays." };
  }
  if (Array.isArray(data[0])) {
    const all = data.map((r) => r.map((c) => cellText(c)));
    const header2 = all[0].map((c) => c.trim());
    return { header: header2, rows: all.slice(1).map((r) => header2.map((_, i) => (r[i] ?? "").trim())), error: null };
  }
  if (typeof data[0] !== "object" || data[0] === null) {
    return { header: [], rows: [], error: "Expected a list of rows — an array of objects, or an array of arrays." };
  }
  const header = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    for (const key of Object.keys(item)) if (!header.includes(key)) header.push(key);
  }
  const rows = data.map(
    (item) => header.map((key) => cellText(item?.[key]).trim())
  );
  return { header, rows, error: null };
}
function cellText(value) {
  if (value === null || value === void 0) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
}
function serializeCsv(header, rows = []) {
  const cell = (value) => /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const line = (cells) => cells.map(cell).join(",");
  return [line(header), ...rows.map(line)].join("\r\n") + "\r\n";
}

// src/blocks/behaviourData.ts
var BEHAVIOUR_VERSION = 1;
var LOOK_ENTERS = ["pop", "pulse", "flash", "draw"];
var DECL = "var NOACG_BEHAVIOUR = ";
function locateBehaviourData(js) {
  const at = js.indexOf(DECL);
  if (at === -1) return null;
  const start = js.indexOf("{", at + DECL.length);
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  for (let i = start; i < js.length; i++) {
    const c = js[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return { start, end: i + 1 };
    }
  }
  return null;
}
function parseBehaviourData(js) {
  const loc = locateBehaviourData(js);
  if (!loc) return null;
  let raw;
  try {
    raw = JSON.parse(js.slice(loc.start, loc.end));
  } catch {
    return null;
  }
  return isBehaviourData(raw) ? raw : null;
}
var isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var isStringList = (v) => Array.isArray(v) && v.every((s) => typeof s === "string");
var ROLE_RE = /^[a-z][a-z0-9.-]*$/;
var TOKEN_RE = /^[A-Za-z][A-Za-z0-9.-]*:[a-z][a-z0-9-]*(?::[^:]*)?$/;
var STATE_RE = /^[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/;
function isCondition(v) {
  if (!isRecord(v)) return false;
  if (v.state !== void 0 && !(isStringList(v.state) && v.state.every((s) => STATE_RE.test(s)))) return false;
  if (v.facts !== void 0 && !(isStringList(v.facts) && v.facts.every((s) => TOKEN_RE.test(s)))) return false;
  return true;
}
function isRule(v) {
  if (!isRecord(v)) return false;
  if (v.rows !== void 0 && typeof v.rows !== "string") return false;
  if (typeof v.look === "string") {
    if (!ROLE_RE.test(v.look)) return false;
    if (v.row !== void 0 && (typeof v.row !== "string" || v.rows !== void 0)) return false;
    if (v.when !== void 0 && !isCondition(v.when)) return false;
    if (v.enter !== void 0 && !LOOK_ENTERS.includes(v.enter)) return false;
    if (v.default !== void 0 && typeof v.default !== "string") return false;
    if (v.anchor !== void 0 && typeof v.anchor !== "string") return false;
    return true;
  }
  if (typeof v.place === "string") {
    if (!ROLE_RE.test(v.place) || typeof v.rows !== "string") return false;
    if (typeof v.anchor !== "string" || !ROLE_RE.test(v.anchor)) return false;
    return typeof v.from === "string" && TOKEN_RE.test(v.from);
  }
  if (typeof v.ring === "string") {
    if (!ROLE_RE.test(v.ring) || typeof v.rows !== "string" || typeof v.from !== "string" || !TOKEN_RE.test(v.from)) return false;
    return v.ink === void 0 || typeof v.ink === "string" && ROLE_RE.test(v.ink);
  }
  if (typeof v.crawl === "string") {
    if (!ROLE_RE.test(v.crawl) || typeof v.from !== "string" || !TOKEN_RE.test(v.from)) return false;
    if (v.speed !== void 0 && (typeof v.speed !== "string" || !TOKEN_RE.test(v.speed))) return false;
    return v.window === void 0 || typeof v.window === "string" && ROLE_RE.test(v.window);
  }
  const target = typeof v.gauge === "string" ? v.gauge : typeof v.write === "string" ? v.write : null;
  if (target === null || !ROLE_RE.test(target)) return false;
  if (typeof v.from !== "string" || !TOKEN_RE.test(v.from)) return false;
  if (v.axis !== void 0 && v.axis !== "x" && v.axis !== "y") return false;
  if (v.size !== void 0 && (typeof v.size !== "string" || !TOKEN_RE.test(v.size))) return false;
  return true;
}
function isBehaviourData(raw) {
  if (!isRecord(raw)) return false;
  if (raw.version !== BEHAVIOUR_VERSION) return false;
  if (typeof raw.recipe !== "string") return false;
  if (raw.options !== void 0 && !isRecord(raw.options)) return false;
  if (raw.rows !== void 0) {
    if (!isRecord(raw.rows)) return false;
    for (const keys of Object.values(raw.rows)) if (!isStringList(keys)) return false;
  }
  if (raw.fields !== void 0) {
    if (!isRecord(raw.fields)) return false;
    for (const value of Object.values(raw.fields)) {
      if (typeof value === "string") continue;
      if (!isRecord(value) || !Object.values(value).every((id2) => typeof id2 === "string")) return false;
    }
  }
  if (raw.kinds !== void 0) {
    if (!isRecord(raw.kinds)) return false;
    for (const spec of Object.values(raw.kinds)) {
      if (!isRecord(spec) || typeof spec.kind !== "string") return false;
    }
  }
  if (!Array.isArray(raw.paint) || !raw.paint.every(isRule)) return false;
  return true;
}

// src/control/contentFormats.ts
var TABLE_ROWS = [
  ["infographic-party", "numbers"],
  ["infographic-bar-label", "bars"],
  ["infographic-node-target", "numbers"],
  ["infographic-stat-label", "figures"],
  ["infographic-fact-term", "facts"]
];
var STARTER_HEADERS = {
  lines: null,
  schedule: ["Time", "Programme"],
  standings: null,
  credits: ["Role", "Name"]
};
var STANDINGS_NAME = "Name";
var ROLE_LABEL_MAX = 48;
function listFormatFor(graphic, fieldId) {
  const js = graphic.template.js ?? "";
  if (graphic.type === "imported-design") {
    const format = importedListFormat(js);
    return format?.main === fieldId ? format : null;
  }
  if (graphic.type === "ticker" && fieldId === "f0") return { adapter: "lines", main: "f0" };
  if (graphic.type === "end-credits" && fieldId === "f0") return { adapter: "credits", main: "f0" };
  if (graphic.type === "infographic" && fieldId === "f0" && js.includes("infographic-time")) {
    return { adapter: "schedule", main: "f0" };
  }
  if (graphic.type === "infographic" && fieldId === "f0" && js.includes("getElementById('f0')")) {
    const cells = TABLE_ROWS.find(([mark]) => js.includes(`<span class="${mark}">`))?.[1];
    if (cells) return { adapter: "schedule", main: "f0", cells };
  }
  if (graphic.type === "results-board" && (fieldId === "f2" || fieldId === "f3") && js.includes("-row-cells")) {
    return { adapter: "standings", main: "f2", headers: "f3" };
  }
  return null;
}
var IMPORTED_CREDITS_RECIPE = "credits";
var IMPORTED_CREDITS_ROLE = "credits";
var lastRead = null;
function importedListFormat(js) {
  if (lastRead?.js === js) return lastRead.format;
  const table = parseBehaviourData(js);
  const main = table && table.recipe === IMPORTED_CREDITS_RECIPE && table.options?.artwork !== true ? table.fields?.[IMPORTED_CREDITS_ROLE] : null;
  const format = typeof main === "string" && /^f\d+$/.test(main) ? { adapter: "credits", main } : null;
  lastRead = { js, format };
  return format;
}
function graphicListFormat(graphic) {
  if (graphic.type === "imported-design") return importedListFormat(graphic.template.js ?? "");
  return listFormatFor(graphic, "f0") ?? listFormatFor(graphic, "f2");
}
var cellText2 = (cell) => cell.split("\n").map((line) => line.trim()).filter(Boolean).join(" ");
var listSeparators = (adapter) => adapter === "lines" ? [["	", "a tab"]] : adapter === "schedule" ? [["|", "|"]] : adapter === "credits" ? [["	", "a tab"], ["|", "|"]] : [];
var splitBy = (adapter, cell) => listSeparators(adapter).find(([separator]) => cell.includes(separator))?.[1];
var splitProblem = (subject, separator) => `${subject} holds ${separator}, which the list reads as a new cell`;
function trimRow(cells) {
  const out = cells.map(cellText2);
  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return out;
}
function trimmedRows(cells) {
  const rows = cells.map(trimRow);
  let start = 0;
  let end = rows.length;
  while (start < end && rows[start].length === 0) start++;
  while (end > start && rows[end - 1].length === 0) end--;
  return rows.slice(start, end);
}
var sameRow = (row, header) => row.length === header.length && row.every((cell, i) => cell.toLowerCase() === header[i].toLowerCase());
function contentRows(adapter, cells) {
  const header = STARTER_HEADERS[adapter];
  const trimmed = trimmedRows(cells);
  const lead = cells.findIndex((r) => trimRow(r).length > 0);
  const raw = lead < 0 ? [] : cells.slice(lead, lead + trimmed.length);
  if (header && trimmed.length > 0 && (sameRow(trimmed[0], header) || sameRow(splitPipes(trimmed[0]), header))) {
    return { rows: trimmed.slice(1), raw: raw.slice(1) };
  }
  return { rows: trimmed, raw };
}
function splitPipes(row, only) {
  if (row.length !== 1 || !row[0].includes("|")) return row;
  if (!only) return row[0].split("|").map((c) => c.trim());
  const at = only === "first" ? row[0].indexOf("|") : row[0].lastIndexOf("|");
  return [row[0].slice(0, at).trim(), row[0].slice(at + 1).trim()];
}
function fillList(format, cells) {
  const { rows, raw } = contentRows(format.adapter, cells);
  const split = (row, width, made) => {
    if (made.problem || width < 2) return made;
    const by = row.map((c) => splitBy(format.adapter, c)).find(Boolean);
    return by ? { ...made, problem: splitProblem("A cell", by) } : made;
  };
  switch (format.adapter) {
    case "lines":
      return finish(format, rows.map((r) => split(r, r.length, tickerRow(r))));
    case "schedule": {
      const filled = rows.filter((r) => r.length > 0).map((r) => splitPipes(r, splitAt(format)));
      const { cells: cells2 } = format;
      return finish(format, cells2 ? boardRows(filled, cells2) : filled.map(scheduleRow));
    }
    case "credits":
      return finish(format, rows.map((r, i) => {
        const width = raw[i]?.length ?? r.length;
        return split(r, width, creditsRow(r, width));
      }));
    case "standings":
      return standings(format, rows.filter((r) => r.length > 0).map((r) => splitPipes(r)));
  }
}
function finish(format, rows) {
  return { values: { [format.main]: rows.map((r) => r.text).join("\n") }, rows };
}
function tickerRow(row) {
  if (row.length === 0) return { text: "" };
  const [kicker, story, ...rest] = row;
  const text = story === void 0 || story === "" ? kicker : kicker === "" ? story : `${kicker}	${story}`;
  return rest.some((c) => c !== "") ? { text, problem: "Only the first two cells are used" } : { text };
}
function scheduleRow(row) {
  const [time = "", programme = "", ...rest] = row;
  const text = `${time} | ${programme}`.trim();
  if (time === "" || programme === "") return { text, problem: "Needs a time and a programme" };
  if (time.includes("|")) return { text, problem: "A time cannot contain |" };
  if (rest.some((c) => c !== "")) return { text, problem: "Only the first two cells are used" };
  return { text };
}
var splitAt = (format) => format.cells === "figures" ? "last" : "first";
var HEADINGS = /* @__PURE__ */ new Set(["value", "figure", "number", "amount", "text", "fact", "explanation", "description", "detail", "details", "arvo", "luku", "teksti", "selite", "värde", "siffra", "förklaring"]);
function boardRows(rows, cells) {
  const numbers = cells === "numbers" || cells === "bars";
  const digit = (row) => /\d/.test(row[1] ?? "");
  return rows.map((row, i) => {
    const made = boardRow(row, cells);
    if (i > 0 || rows.length < 2 || !row[0] || !row[1] || digit(row)) return made;
    if (numbers) return { text: made.text, note: "not shown, as it has no number" };
    const heading = HEADINGS.has(row[1].toLowerCase()) || cells === "figures" && rows.slice(1).every(digit);
    return heading ? { text: made.text, problem: "Shown as a row. Remove it if it is a heading" } : made;
  });
}
function boardRow([name = "", figure = "", ...rest], cells) {
  const text = cells === "facts" && figure === "" ? name : `${name} | ${figure}`.trim();
  if (cells !== "facts" && (name === "" || figure === "")) return { text, problem: "Needs a name and a figure" };
  if (cells === "figures" ? figure.includes("|") : name.includes("|")) return { text, problem: `The ${cells === "figures" ? "second" : "first"} cell cannot contain |` };
  if (cells === "bars" && !/^[+-]?[.,]?\d/.test(figure)) return { text, problem: "The second cell must start with a number" };
  if (cells === "numbers" && !/^[^\p{L}\d-]*\d/u.test(figure)) return { text, problem: "The second cell must be a number" };
  if (rest.some((c) => c !== "")) return { text, problem: "Only the first two cells are used" };
  return { text };
}
function creditsRow(row, width) {
  if (row.length === 0) return { text: "" };
  if (width === 1) return { text: row[0] };
  const [role, ...names] = row;
  if (role.startsWith("#")) return { text: row.filter((c) => c !== "").join(" | ") };
  const name = names.filter((c) => c !== "").join(" ");
  if (role === "") return { text: name };
  if (name !== "") return { text: `${role} | ${name}` };
  const text = `${role}:`;
  return role.length <= ROLE_LABEL_MAX ? { text } : { text, problem: `A role without a name has at most ${ROLE_LABEL_MAX} characters` };
}
function standings(format, rows) {
  if (rows.length === 0) return { values: { [format.main]: "", [format.headers]: "" }, rows: [] };
  const [head, ...body] = rows;
  const columns = head.slice(1);
  const figures = columns.length > 0 && columns.every((c) => c === "" || Number.isFinite(Number(c.replace(/^\+/, ""))));
  const out = [figures ? { text: head.join(" | "), problem: "The first row names the columns" } : { text: head.join(" | ") }];
  const lines = [];
  for (const row of body) {
    const text = row.join(" | ");
    lines.push(text);
    if (row[0] === "") out.push({ text, problem: "Needs a name in the first cell" });
    else if (row.length - 1 > columns.length) out.push({ text, problem: `${row.length - 1} values for ${columns.length} columns` });
    else out.push({ text });
  }
  return { values: { [format.main]: lines.join("\n"), [format.headers]: columns.join(" | ") }, rows: out };
}
function starterRows(format, values) {
  const lines = (values[format.main] ?? "").replace(/\r\n?/g, "\n").split("\n").map((l) => l.trim());
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  while (lines.length > 0 && lines[0] === "") lines.shift();
  const header = STARTER_HEADERS[format.adapter];
  switch (format.adapter) {
    case "lines":
      return lines.map((l) => {
        const tab = l.indexOf("	");
        return tab > 0 ? [l.slice(0, tab).trim(), l.slice(tab + 1).trim()] : [l];
      });
    case "schedule":
      return [...format.cells ? [] : [header], ...lines.filter((l) => l !== "").map((l) => splitPipes([l], splitAt(format)))];
    case "standings": {
      const columns = (values[format.headers] ?? "").split("|").map((c) => c.trim()).filter((c) => c !== "");
      return [[STANDINGS_NAME, ...columns], ...lines.filter((l) => l !== "").map((l) => l.split("|").map((c) => c.trim()))];
    }
    case "credits":
      return [header, ...lines.map(creditsCells)];
  }
}
function creditsCells(line) {
  if (line === "") return ["", ""];
  if (line.startsWith("#")) return [line, ""];
  const split = line.split(/\t|\|/);
  if (split.length >= 2) return [split[0].trim(), split.slice(1).join(" ").trim()];
  const mark = line.search(/[:;]/);
  if (mark > 0 && mark <= ROLE_LABEL_MAX) return [line.slice(0, mark).trim(), line.slice(mark + 1).trim()];
  return ["", line];
}
var SCALAR_HEADER = ["Field ID", "Label", "Value"];
function scalarFields(graphic, descriptors) {
  return descriptors.filter((d) => d.kind !== "image" && !listFormatFor(graphic, d.key));
}
function scalarTemplateRows(fields, values) {
  return [[...SCALAR_HEADER], ...fields.map((d) => [d.key, d.label, values[d.key] ?? String(d.defaultValue ?? "")])];
}
function dataSheetRows(fields, values) {
  return tableSheet(fields, values)?.rows ?? scalarTemplateRows(fields, values);
}
var countsWhole = (d) => d.kind === "number" && Number.isInteger(d.step ?? 1) && Number.isInteger(Number(d.defaultValue || 0));
function numberCells(fields) {
  const marks = Object.fromEntries(fields.map((d) => [d.key, countsWhole(d) ? "\0" : ""]));
  return new Set(dataSheetRows(fields, marks).flatMap((cells, row) => cells.flatMap((c, col) => c === "\0" ? [`${row}:${col}`] : [])));
}
var NUMBER_FORMS = [
  [/^\d+(?:\.\d+)?$/, null],
  // 39.4
  [/^(?![1-9]\d{0,2},\d{3}$)\d+,\d+$/, null],
  // 39,4
  [/^[1-9]\d{0,2}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d+)?$/, /[ \u00a0\u202f]/g],
  // 1 234,5
  [/^[1-9]\d{0,2}(?:(?:,\d{3})+\.\d+|(?:,\d{3}){2,})$/, /,/g],
  // 1,234.5
  [/^[1-9]\d{0,2}(?:(?:\.\d{3})+,\d+|(?:\.\d{3}){2,})$/, /\./g]
  // 1.234,5
];
function numberText(raw) {
  const text = raw.trim();
  if (Number.isFinite(Number(text))) return text;
  const minus = /^[-\u2212]/.test(text);
  const digits = text.slice(/^[-+\u2212]/.test(text) ? 1 : 0, text.endsWith("%") ? -1 : void 0).trim();
  const form = NUMBER_FORMS.find(([reads]) => reads.test(digits));
  if (!form) return null;
  const plain2 = (form[1] ? digits.replace(form[1], "") : digits).replace(",", ".");
  return minus ? `-${plain2}` : plain2;
}
function valueFor(field, raw) {
  if (raw.trim() === "") return "";
  switch (field.kind) {
    case "number":
      return numberText(raw);
    case "toggle": {
      const v = raw.trim().toLowerCase();
      if (v === "1" || v === "true") return "1";
      if (v === "0" || v === "false") return "0";
      return null;
    }
    case "select":
      return field.options?.some((o) => o.value === raw.trim()) ? raw.trim() : null;
    default:
      return raw;
  }
}

// src/model/animLoopClock.ts
var LOOP_TIMING_JS = String.raw`function noacgLoopWindow(loop) {
  var period = loop.range[1] - loop.range[0], delay = loop.repeatDelay || 0;
  var cycle = period + delay;
  return {
    period: period,
    cycle: cycle,
    lap: cycle * (loop.yoyo ? 2 : 1),
    total: loop.repeat < 0 ? Infinity : loop.repeat * cycle + period
  };
}
function noacgLoopTime(loop, window, elapsed) {
  if (elapsed < 0) return loop.range[0];
  var cursor = Math.min(window.total, elapsed + (loop.phase || 0));
  var pass = Math.floor(cursor / window.cycle);
  var within = cursor - pass * window.cycle;
  // The arriving sample owns a pass boundary, including a zero-delay repeat.
  // Allow for GSAP's rounding at the boundary of two decimal time ranges.
  if (pass > 0 && within < 1e-7) { pass--; within = window.cycle; }
  var offset = Math.min(window.period, within);
  return loop.range[0] + (loop.yoyo && pass % 2 ? window.period - offset : offset);
}
function noacgAuthoredCueEnd(step, includeLegacy, speed) {
  var end = step.duration;
  Object.keys(step.loops || {}).forEach(function (selector) {
    var tracks = step.loops[selector];
    Object.keys(tracks).forEach(function (prop) {
      var loop = tracks[prop];
      if (loop.repeat < 0) return;
      if (loop.range) {
        end = Math.max(end, loop.range[0] + noacgLoopWindow(loop).total - (loop.phase || 0));
      } else if (includeLegacy) {
        var keys = step.layers[selector] && step.layers[selector][prop];
        if (!keys || !keys.length) return;
        var first = keys[0].time, period = keys[keys.length - 1].time - first;
        var length = (loop.repeat + 1) * period + loop.repeat * (loop.repeatDelay || 0);
        if (length / speed < 1e9) end = Math.max(end, first + length);
      }
    });
  });
  return end;
}`;

// src/model/productionData.ts
var normalize = (s) => s.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
function matchTitle(title, leaves) {
  const want = normalize(title);
  if (want === "") return [];
  const hits = [];
  for (const leaf of leaves) {
    const parts = leaf.path.split(".");
    const last = normalize(parts[parts.length - 1]);
    if (last === want || normalize(leaf.path) === want) hits.push(leaf.path);
  }
  return hits;
}
var sourcePrefix = (sourceId, kind) => `${kind}.${sourceId}`;
function proposeMapping(fields, offered, current, refuses, holds = () => true) {
  const leaves = offered.map((o) => ({ path: o.path, value: o.sample, text: o.sample }));
  const byLabel = (title) => {
    const want = normalize(title);
    const named = want === "" ? [] : offered.filter((o) => normalize(o.label) === want).map((o) => o.path);
    return [.../* @__PURE__ */ new Set([...named, ...matchTitle(title, leaves)])];
  };
  return fields.map((field) => {
    const base = { fieldId: field.key, label: field.label, current: current[field.key] ?? null };
    if (refuses(field.key)) return { ...base, status: "refused", path: null, candidates: [] };
    const fits = offered.filter((o) => holds(field.key, o.sample));
    const keyed = fits.find((o) => o.key === field.key);
    if (keyed) return { ...base, status: "key", path: keyed.path, candidates: [keyed.path] };
    const hits = byLabel(field.label).filter((path) => fits.some((o) => o.path === path));
    if (hits.length === 1) return { ...base, status: "name", path: hits[0], candidates: hits };
    return { ...base, status: hits.length > 1 ? "ambiguous" : "unmatched", path: null, candidates: hits };
  });
}

// src/control/controlWords.ts
function controlName(label, section) {
  const head = section === void 0 ? "" : section.trim();
  if (!head) return label;
  const plain2 = (s) => s.toLowerCase().replace(/\s+/g, " ").trim();
  return plain2(label).startsWith(plain2(head)) ? label : `${head} ${label}`;
}
function labelCarriesDelta(button, label) {
  const deltas = Object.values(button.adjust || {});
  if (deltas.length === 0) return false;
  const plain2 = label.replace(/[−–—]/g, "-");
  return deltas.every((delta) => plain2.includes(`${delta > 0 ? "+" : ""}${delta}`));
}

// src/control/actionButtons.ts
function createActionButtons(words2) {
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const entries = (o) => {
    const out = [];
    if (o) {
      for (const k in o) if (has(o, k)) out.push([k, o[k]]);
    }
    return out;
  };
  const adjustWords2 = (button, labelOf, opts) => {
    const withDelta = !opts || opts.delta === void 0 ? true : opts.delta;
    const listPhrase = (key, source, joiner) => {
      const list = labelOf(key);
      const from = labelOf(source);
      return list ? [(from === void 0 ? "a line" : from) + " " + joiner + " " + list] : [];
    };
    const out = [];
    entries(button.adjust).forEach(([key, delta]) => {
      const label = labelOf(key);
      if (label) out.push(withDelta ? label + " " + (delta > 0 ? "+" : "") + delta : label);
    });
    entries(button.set).forEach(([key, value]) => {
      const label = labelOf(key);
      if (label) out.push(label + " to " + (value || "(empty)"));
    });
    entries(button.add).forEach(([key, source]) => listPhrase(key, source, "into").forEach((p) => out.push(p)));
    entries(button.remove).forEach(([key, source]) => listPhrase(key, source, "out of").forEach((p) => out.push(p)));
    return out.join(", ");
  };
  const showingTitle2 = (label) => label + " is on air now";
  const illegalEventTitle2 = (label) => label + " does nothing from where the graphic is now, so it is greyed out";
  const pickButton = (button, group, value) => {
    const out = {};
    for (const k in button) if (has(button, k) && k !== "payload") out[k] = button[k];
    const set = {};
    set[group.field] = value;
    out.set = set;
    return out;
  };
  const buttonFor = (control, section, ctx) => {
    const b = control.button;
    const label = control.label;
    const legal = ctx.legal(b.event);
    const pressable = ctx.live || !!ctx.offAir;
    const name = words2.controlName(label, section);
    const showing = ctx.live && legal && !!ctx.showing && ctx.showing(b.event);
    const moved = adjustWords2(b, ctx.labelOf, { delta: !words2.labelCarriesDelta(b, label) });
    const title = showing ? showingTitle2(name) : !pressable ? "The graphic is not on air. Take the cue first." : !legal ? illegalEventTitle2(label) : moved ? (
      // An adjust press moves a figure WITH the event, counted from what air shows; a `set`
      // press puts one back to a declared figure; an `add` press puts a line on a list.
      "Fires " + name + " on the live graphic and moves " + moved + " with it."
    ) : b.typed ? (
      // A declared OGraf action: the arguments are the on-air cue's, and whether the
      // Graphic takes it is its own (E2.2, AC-3).
      "Fires " + name + " on the live graphic with " + (ctx.airLabel ? ctx.airLabel + "’s" : "its cue’s") + " arguments. The graphic decides whether it takes it."
    ) : b.payload && b.payload.length ? (
      // The payload in the OPERATOR'S words, not as `f7`.
      "Fires " + name + " on the live graphic, carrying this cue's " + b.payload.map((key) => {
        const word = ctx.labelOf(key);
        return word === void 0 ? key : word;
      }).join(", ") + "."
    ) : "Fires " + name + " on the live graphic.";
    const disabled = !pressable || !legal;
    const group = control.options;
    const active = group && ctx.aired && has(ctx.aired, group.field) ? ctx.aired[group.field] : void 0;
    return {
      event: b.event,
      label,
      title,
      disabled,
      showing,
      destructive: !!b.destructive,
      named: control.named,
      options: group ? group.options.map((o) => ({
        label: o.label,
        value: o.value,
        title: disabled ? title : "Fires " + name + " on the live graphic with " + o.label + ".",
        disabled,
        active: active === o.value,
        button: pickButton(b, group, o.value)
      })) : null
    };
  };
  return { adjustWords: adjustWords2, showingTitle: showingTitle2, illegalEventTitle: illegalEventTitle2, pickButton, buttonFor };
}
var actionButtons = createActionButtons({ controlName, labelCarriesDelta });
var ACTION_BUTTONS_PAGE_JS = `var actionButtons = (${String(createActionButtons)})({ controlName: (${String(controlName)}), labelCarriesDelta: (${String(labelCarriesDelta)}) });`;

// src/control/adjustedValue.ts
function adjustedValue(current, delta, min) {
  const read = (value) => {
    const found = /^\s*([+-]?\d*)(?:\.(\d+)|,(\d{1,2})(?!\d))?(?:e([+-]?\d{1,2}))?/i.exec(value);
    const whole = found && found[1] || "";
    const part = found && (found[2] || found[3]) || "";
    const power = Number(found && found[4] || 0);
    const sized = /\d/.test(whole + part) ? (/\d/.test(whole) ? whole : whole + "0") + "." + (part || "0") + "e" + power : "0";
    return { figure: Number(sized), places: Math.max(0, part.length - power) };
  };
  const from = read(current === null || current === void 0 ? "" : String(current));
  const by = read(String(delta));
  if (delta < 0 && typeof min === "number" && from.figure + delta < min) return String(Math.min(from.figure, min));
  return String(Number((from.figure + delta).toFixed(Math.min(20, Math.max(from.places, by.places)))));
}
var ADJUSTED_VALUE_PAGE_JS = `var adjustedValue = (${String(adjustedValue)});`;

// src/control/controlModel.ts
function kindForField(f) {
  switch (f.ftype) {
    case "textfield":
      return "text";
    case "textarea":
      return "lines";
    // our data-driven fields are line lists (ticker items, credits, schedule…)
    case "number":
      return "number";
    case "filelist":
      return "image";
    case "dropdown":
      return "select";
    case "checkbox":
      return "toggle";
    case "color":
      return "color";
    // An input-only value (a countdown's duration). SPX hides it from the operator, but the
    // Data panel still edits it — see includeHidden below.
    case "hidden":
      return "text";
    default:
      return null;
  }
}
function fieldDescriptors(fields, { includeHidden = false } = {}) {
  const out = [];
  for (const f of fields) {
    if (f.ftype === "hidden" && !includeHidden) continue;
    const kind = kindForField(f);
    if (!kind) continue;
    out.push({
      key: f.field,
      label: f.title || f.field,
      kind,
      defaultValue: f.value,
      // the definition default — the per-field Reset target
      options: f.items?.map((it) => ({ label: it.text, value: it.value }))
    });
  }
  return out;
}
var adjustWords = actionButtons.adjustWords;
var showingTitle = actionButtons.showingTitle;
var illegalEventTitle = actionButtons.illegalEventTitle;

// src/control/cuePlayback.ts
var PLAIN_LEVEL_DB = 6;
var NEEDS = {
  imageFit: { feature: "image-fit", capability: "image-fit", what: "fits its picture with black bars", undo: "choose Stretch" },
  clear: { feature: "playback", capability: "end", what: "clears at its end", undo: "set it to Hold" },
  next: { feature: "sequence", capability: "sequence", what: "plays the next clip", undo: "set it to Hold" },
  fade: { feature: "playback", capability: "fade", what: "fades", undo: "set its fades to Cut" },
  level: { feature: "playback", capability: "level", what: "plays at a level of its own", undo: "reset its level" },
  // Above +6 dB (docs/AUDIO_TIMELINE_LOUDNESS_PLAN.md §3.4): an older Bridge refuses the gain.
  loud: { feature: "gain-20", capability: "level", what: "plays more than 6 dB louder", undo: `bring its level to +${PLAIN_LEVEL_DB} dB or less` },
  trim: { feature: "playback", capability: "trim", what: "is trimmed", undo: "clear its start and end" },
  // A Play-through folder's own (plan §6.6): its clips one after another, and Loop the folder.
  through: { feature: "sequence", capability: "sequence", what: "plays its clips one after another", undo: "set How it plays to One by one" },
  folderLoop: { feature: "sequence-loop", capability: "sequence", what: "starts over after its last clip", undo: "set At the end to As the last clip says" }
};

// src/model/ografItem.ts
var OGRAF_MANIFEST_MAX_BYTES = 64 * 1024;

// src/control/serverState.ts
var FINAL_S = 5;

// src/model/cueLength.ts
var AFTER_MIN_S = 0.5;
var AFTER_MAX_S = 86400;
function cleanAfter(seconds) {
  if (!Number.isFinite(seconds)) return null;
  const tenth = Math.round(seconds * 10) / 10;
  if (tenth < AFTER_MIN_S || tenth > AFTER_MAX_S) return null;
  return tenth;
}
var DURATION_RULE = `\`duration\` must be a number of seconds from ${AFTER_MIN_S} to ${AFTER_MAX_S}.`;

// src/control/cueAuto.ts
var WARN_MS = FINAL_S * 1e3;

// src/model/decodeText.ts
var CUT_FILE = "That file ends in the middle of a letter. Save it again as CSV UTF-8.";
function strict(encoding, bytes) {
  const decoder = new TextDecoder(encoding, { fatal: true });
  const text = decoder.decode(bytes, { stream: true });
  try {
    decoder.decode();
    return text;
  } catch {
    return null;
  }
}
function loose(encoding, bytes) {
  const decoder = new TextDecoder(encoding);
  const text = decoder.decode(bytes, { stream: true });
  return decoder.decode() === "" ? text : null;
}
var count2 = (text, letters) => text.match(letters)?.length ?? 0;
function decodeText(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const mark = bytes[0] === 255 && bytes[1] === 254 ? "utf-16le" : bytes[0] === 254 && bytes[1] === 255 ? "utf-16be" : bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191 ? "utf-8" : null;
  const encoding = mark ?? "utf-8";
  try {
    return strict(encoding, bytes);
  } catch {
    if (!mark) {
      const text = new TextDecoder(encoding).decode(bytes, { stream: true });
      if (count2(text, /\uFFFD/g) > count2(text, /[\u0080-\uFFFC\u{10000}-\u{10FFFF}]/gu)) return new TextDecoder("windows-1252").decode(bytes);
    }
    return loose(encoding, bytes);
  }
}

// src/control/externalSource.ts
var DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
var RETRY_AFTER_CAP_MS = 60 * 6e4;
var LIMIT_ENVELOPE = {
  timeoutMs: { min: 1e3, max: 3e4 },
  maxBytes: { min: 64 * 1024, max: 8 * 1024 * 1024 }
};
var SOURCE_BODY_BYTES = 256 * 1024;

// src/control/sourceMapping.ts
var MAX_COLLECTION_TEXT = 512 * 1024;

// src/control/sheetSource.ts
var SHEET_READ_MS = 5e3;
var SHEET_TIMEOUT_MS = 1e4;
var SHEET_LEASE_MS = 3 * SHEET_READ_MS;
function parseSheetLink(text) {
  const notSheet = { error: "That is not a Google Sheets link. In the Sheet, use Share, then Copy link." };
  let url;
  try {
    url = new URL(text.trim());
  } catch {
    return notSheet;
  }
  if (url.hostname !== "docs.google.com") return notSheet;
  const path = url.pathname.replace(/^\/spreadsheets\/u\/\d+\//, "/spreadsheets/");
  const published = /^\/spreadsheets\/d\/e\/([A-Za-z0-9_-]{10,})\//.exec(path + "/");
  const shared = /^\/spreadsheets\/d\/([A-Za-z0-9_-]{10,})(?:\/|$)/.exec(path);
  const id2 = published?.[1] ?? (shared && shared[1] !== "e" ? shared[1] : null);
  if (!id2) return notSheet;
  const gid = /(?:^|[#&?])gid=(\d+)/.exec(`${url.search}${url.hash}`)?.[1] ?? null;
  return { link: published ? { sheetId: id2, gid, published: true } : { sheetId: id2, gid } };
}
function sheetCsvUrl(link) {
  const id2 = encodeURIComponent(link.sheetId);
  if (link.published) {
    return `https://docs.google.com/spreadsheets/d/e/${id2}/pub?output=csv${link.gid !== null ? `&gid=${link.gid}&single=true` : ""}`;
  }
  return `https://docs.google.com/spreadsheets/d/${id2}/export?format=csv${link.gid !== null ? `&gid=${link.gid}` : ""}`;
}
var columnLetters = (col) => (col < 26 ? "" : columnLetters(Math.floor(col / 26) - 1)) + String.fromCharCode(65 + col % 26);
var cellName = (c) => `${columnLetters(c.col)}${c.row + 1}`;
function cellNames(cells) {
  const named = cells.slice(0, cells.length > 4 ? 3 : 4).map((c) => `${cellName(c)}${c.to ? `:${cellName(c.to)}` : ""} (${c.why})`);
  const last = cells.length > named.length ? `${cells.length - named.length} more` : named.length > 1 ? named.pop() : null;
  return last === null ? named.join("") : `${named.join(", ")} and ${last}`;
}
var ERROR_WORDS = /* @__PURE__ */ new Set([
  "#DIV/0!",
  "#N/A",
  "#REF!",
  "#VALUE!",
  "#NAME?",
  "#NUM!",
  "#NULL!",
  "#ERROR!",
  "#SPILL!",
  "#CALC!",
  "#JAKO/0!",
  "#PUUTTUU!",
  "#VIITTAUS!",
  "#ARVO!",
  "#NIMI?",
  "#LUKU!",
  "#TYHJÄ!",
  "#LEVITTYMINEN!"
]);
var STOPPED_FILE = /* @__PURE__ */ new Set(["#SPILL!", "#LEVITTYMINEN!"]);
var STOPPED_SHEET = /* @__PURE__ */ new Set(["#REF!"]);
var FETCHING = "Loading...";
function withoutErrors(all, from = "file") {
  const stopped = from === "sheet" ? STOPPED_SHEET : STOPPED_FILE;
  const noValue = [];
  const rows = all.map(
    (cells, row) => cells.map((cell, col) => {
      const why = cell.trim();
      if (!ERROR_WORDS.has(why) && !(from === "sheet" && why === FETCHING)) return cell;
      noValue.push({ row, col, why, ...stopped.has(why) ? { fills: "stopped" } : {} });
      return "";
    })
  );
  return { ok: true, rows, ...noValue.length > 0 ? { noValue } : {} };
}
var NOT_SHARED = "In the Sheet, use Share and set General access to “Anyone with the link”, Viewer.";
async function readSheet(fetcher, link, signal) {
  let response;
  let text;
  try {
    response = await fetcher(sheetCsvUrl(link), { signal });
    text = await response.text();
  } catch (error) {
    if (signal.aborted) return { ok: false, error: "Google did not answer in 10 seconds", fix: "Reading carries on by itself." };
    if (error.code === "too_large") return { ok: false, error: "the tab is too large to read", fix: "Keep the tab under 1 MB, or move older rows to another tab." };
    void error;
    return { ok: false, error: "can’t read it (not shared, or offline)", fix: `${NOT_SHARED} Check this computer is online.` };
  }
  if (response.status === 401 || response.status === 403) return { ok: false, error: "can’t read it (not shared)", fix: NOT_SHARED };
  if (response.status === 400 || response.status === 404) {
    return link.gid !== null ? { ok: false, error: "can’t find the tab", fix: "The tab or the Sheet was deleted, or the link is wrong. Connect the tab again." } : { ok: false, error: "can’t find the Sheet", fix: "It was deleted, or the link is wrong. Connect it again." };
  }
  if (!response.ok) return { ok: false, error: `Google refused the read (${response.status})`, fix: "Reading carries on by itself." };
  if (/^\s*<(!doctype|html)/i.test(text)) return { ok: false, error: "can’t read it (not shared)", fix: NOT_SHARED };
  return withoutErrors(parseDelimited(text, ","), "sheet");
}
function sheetShapeFor(graphic, rows, fields = []) {
  const format = graphicListFormat(graphic);
  if (!format) return "values";
  if (format.cells && rows) {
    if (isTableSheet(rows)) return "values";
    const word = (cell) => (cell ?? "").trim().toLowerCase();
    const names = new Set(fields.flatMap((f) => [word(f.key), word(f.label)]));
    const filled = rows.filter((r) => !isBlank(r));
    const head = filled[0]?.map(word) ?? [];
    if (head.includes("field id") && head.includes("value")) return "values";
    const headed = ["name", "field"].includes(head[0]) && head[1] === "value";
    const matching = filled.filter((r) => names.has(word(r[0]))).length;
    if (matching > (headed ? 0 : 1) || matching * 2 > filled.length) return "values";
  }
  return format.adapter;
}
function listLeaves(shape, graphic) {
  const leaves = shape === "standings" ? [{ leaf: "rows", field: "f2", label: "Rows" }, { leaf: "headers", field: "f3", label: "Column headings" }] : [{ leaf: "lines", field: "f0", label: "Lines" }];
  if (graphic?.type !== "imported-design") return leaves;
  const own = graphicListFormat(graphic);
  return leaves.map((l, i) => ({ ...l, field: own?.adapter === shape && i === 0 ? own.main : void 0 }));
}
var isBlank = (row) => row.every((c) => c.trim() === "");
function failedCells(rows, noValue, blanks, across = false) {
  const out = new Map(noValue.map((c) => [`${c.row}:${c.col}`, c]));
  if (noValue.length === 0) return out;
  const failed = /* @__PURE__ */ new Map();
  for (const c of noValue) if (c.fills !== "self") failed.set(c.row, [...failed.get(c.row) ?? [], c]);
  const taken = /* @__PURE__ */ new Set([...out.keys(), ...blanks.map((c) => `${c.row}:${c.col}`)]);
  const down = /* @__PURE__ */ new Map();
  for (let row = 0; row < rows.length; row += 1) {
    const here = failed.get(row);
    if (down.size === 0 && !here) continue;
    const cells = rows[row];
    const empty = (col) => (cells[col] ?? "").trim() === "" && !taken.has(`${row}:${col}`);
    for (const [col, { by }] of down) if (by.fills !== "stopped" && !empty(col)) down.delete(col);
    for (const by of here ?? []) {
      let right = by.col;
      if (across && by.fills === "stopped") right = Math.max(right, cells.length - 1);
      else while (right + 1 < cells.length && empty(right + 1)) right += 1;
      if ((down.get(by.col)?.right ?? -1) < right) down.set(by.col, { by, right });
    }
    let reach = null;
    for (let col = 0; col < cells.length; col += 1) {
      const from = down.get(col);
      if (from && (!reach || reach.right < Math.max(col, from.right))) reach = from;
      if (reach && col <= reach.right && empty(col)) out.set(`${row}:${col}`, reach.by);
    }
  }
  return out;
}
function failedRanges(cells) {
  const ranges = /* @__PURE__ */ new Map();
  for (const { row, col, by } of cells) {
    const to = ranges.get(by) ?? { row: by.row, col: by.col };
    ranges.set(by, { row: Math.max(to.row, row), col: Math.max(to.col, col) });
  }
  return [...ranges].map(([by, to]) => to.row === by.row && to.col === by.col ? by : { ...by, to });
}
function draws(shape, row) {
  const [a = "", b = ""] = row.map((c) => c.trim());
  if (shape === "lines") return a !== "" || b !== "";
  if (shape === "schedule") return a !== "" && b !== "" || a.includes("|");
  return shape === "standings" ? a !== "" : !isBlank(row);
}
function tableEnd(rows, noValue) {
  const used = new Set(noValue.map((c) => c.col));
  for (const row of rows) for (let col = 0; col < row.length; col += 1) if (row[col].trim() !== "") used.add(col);
  let end = 0;
  while (end < rows[0]?.length && !used.has(end)) end += 1;
  while (used.has(end)) end += 1;
  return end;
}
function withoutLost(shape, rows, lost) {
  if (lost.length === 0) return { rows, hold: false };
  const inRow = new Set(lost.map((c) => c.row));
  if (shape === "standings") {
    const heading = rows.findIndex((r, i) => inRow.has(i) || !isBlank(r));
    const filled = rows.map((r) => !isBlank(r));
    const hold = inRow.has(heading) || !rows.some((r, i) => i > heading && draws(shape, r)) || filled.slice(0, filled.lastIndexOf(true)).some((f, i) => !f && inRow.has(i));
    return { rows, hold };
  }
  const noFirst = new Set(lost.filter((c) => c.col === 0).map((c) => c.row));
  const kept = [];
  let underLost = false;
  rows.forEach((row, i) => {
    if (shape === "credits") {
      underLost = noFirst.has(i) || underLost && !isBlank(row) && row[0].trim() === "";
      if (underLost) return;
    }
    if (inRow.has(i) && !draws(shape, row)) return;
    if (shape === "lines" && noFirst.has(i)) kept.push([""]);
    kept.push(row);
  });
  const header = STARTER_HEADERS[shape];
  const isHeader = (row) => header !== null && header.every((h, i) => row[i]?.trim().toLowerCase() === h.toLowerCase());
  const shown = kept.filter((row) => draws(shape, row) && !isHeader(row));
  const nameless = shape === "credits" && lost.some((c) => c.col > 0) && !shown.some((row) => !isBlank(row.slice(1)));
  const headingOnly = shape === "schedule" && shown.length === 1 && shown[0] === rows.find((r) => !isBlank(r)) && !/\d/.test(shown[0].slice(0, 2).join(" "));
  return { rows: kept, hold: shown.length === 0 || nameless || headingOnly };
}
function emptiedBelow(shape, rows, noValue, blanks, end) {
  const labelled = shape === "credits" || shape === "lines";
  const failed = failedCells(rows, noValue, blanks);
  const text = (row, col) => (rows[row]?.[col] ?? "").trim();
  const blank = rows.map((cells) => isBlank(cells.slice(0, end)));
  const nothingIn = (row) => blank[row] ?? true;
  const out = [];
  for (const [key, by] of failed) {
    const [row, col] = key.split(":").map(Number);
    if (row <= by.row || col >= end) continue;
    if (nothingIn(row)) {
      if (labelled ? by.col > 0 || !nothingIn(by.row) : !failed.has(`${row}:0`)) continue;
    } else if (labelled && (col === 0 || text(row, 0).startsWith("#") || text(row + 1, 0) === "" && text(row + 1, 1) !== "")) continue;
    out.push({ row, col, by });
  }
  return out;
}
function sheetContent(shape, rows, noValue = [], blanks = [], cells) {
  if (shape === "values") return { ...keyedValues(rows, noValue, blanks), empty: rows.every(isBlank) && noValue.length === 0 };
  const format = shape === "standings" ? { adapter: shape, main: "rows", headers: "headers" } : { adapter: shape, main: "lines", ...shape === "schedule" && cells ? { cells } : {} };
  const twoCells = shape === "lines" || shape === "schedule";
  const read = twoCells ? noValue.filter((c) => c.col < 2) : noValue;
  const end = twoCells || read.length === 0 ? 2 : tableEnd(rows, read);
  const left = withoutLost(shape, rows, read.filter((c) => c.col < end));
  const fill = fillList(format, left.rows);
  if (shape === "schedule") fill.values.lines = fill.values.lines.replace(/ \|$/gm, "");
  const emptied = emptiedBelow(shape, rows, read, blanks, end);
  const hold = left.hold || emptied.length > 0 || read.length > 0 && fill.values[format.main] === "";
  return {
    leaves: hold ? {} : fill.values,
    // A list's labels are its adapter's (`listLeaves`), so the read carries none.
    labels: {},
    preview: hold ? [] : fill.rows,
    problems: read.length === 0 ? [] : [`No value in ${cellNames(failedRanges([...read.map((c) => ({ ...c, by: c })), ...emptied]))}${hold ? ", so the list keeps what it has" : ", left out of the list"}`],
    ...hold ? { held: Object.keys(fill.values) } : {},
    empty: rows.every(isBlank) && read.length === 0,
    byFieldId: false
  };
}
function offeredValues(sourceId, shape, content, kind, graphic) {
  const prefix = sourcePrefix(sourceId, kind);
  if (shape !== "values") {
    return listLeaves(shape, graphic).filter((l) => !content.held?.includes(l.leaf)).map((l) => ({ path: `${prefix}.${l.leaf}`, label: l.label, sample: content.leaves[l.leaf] ?? "", ...l.field ? { key: l.field } : {} }));
  }
  return Object.keys(content.leaves).map((leaf) => ({
    path: `${prefix}.${leaf}`,
    label: content.labels[leaf] ?? leaf,
    sample: content.leaves[leaf],
    ...content.byFieldId ? { key: leaf.slice("values.".length) } : {}
  }));
}
var keyOf = (cell) => {
  const key = cell.replace(/\./g, " ").replace(/\s+/g, " ").trim();
  return key === "" || /^\d+$/.test(key) ? null : key;
};
function tableValues(rows, noValue, blanks) {
  const cells = tableCells(rows);
  const lost = failedCells(rows, noValue, blanks, true);
  const at = /* @__PURE__ */ new Map();
  for (const cell of cells) at.set(cell.key, [...at.get(cell.key) ?? [], cell]);
  const leaves = {};
  const labels = {};
  const held = [];
  const problems = [];
  const unread = [];
  for (const [key, [cell, again]] of at) {
    const by = lost.get(`${cell.row}:${cell.col}`);
    if (again || by) {
      held.push(`values.${key}`);
      if (again) problems.push(`${cell.label} is in ${cellName(cell)} and ${cellName(again)}, so it keeps its value`);
      else unread.push({ row: cell.row, col: cell.col, by });
      continue;
    }
    leaves[`values.${key}`] = (rows[cell.row][cell.col] ?? "").replace(/\r\n?/g, "\n");
    labels[`values.${key}`] = cell.label;
  }
  for (const c of noValue) if (c.col === 0 || !cells.some((o) => o.row === c.row)) unread.push({ row: c.row, col: c.col, by: c });
  if (unread.length > 0) problems.push(`No value in ${cellNames(failedRanges(unread))}, so ${unread.length === 1 ? "its field keeps what it has" : "their fields keep what they have"}`);
  const preview = Object.keys(leaves).map((leaf) => ({ text: `${labels[leaf]}: ${leaves[leaf]}` }));
  return { leaves, labels, preview, problems, held, byFieldId: false };
}
function keyedValues(rows, noValue, blanks) {
  if (isTableSheet(rows)) return tableValues(rows, noValue, blanks);
  const filled = rows.map((cells, i) => ({ cells, row: i + 1 })).filter((r) => r.cells.some((c) => c.trim() !== ""));
  const head = filled[0]?.cells.map((c) => c.trim().toLowerCase()) ?? [];
  const at = { id: head.indexOf("field id"), label: head.indexOf("label"), value: head.indexOf("value") };
  const lostHead = noValue.filter(
    (c) => c.row === (filled[0]?.row ?? 0) - 1 && at.label >= 0 && (at.id >= 0 && at.value < 0 && c.col > at.label || at.id < 0 && at.value >= 0 && c.col < at.label)
  );
  if (lostHead.length > 0) {
    const ids = filled.slice(1).map((r) => keyOf(r.cells[Math.max(0, head.indexOf("field id"))] ?? ""));
    return { leaves: {}, labels: {}, preview: [], problems: [`No value in ${cellNames(lostHead)}, a column heading, so the fields keep what they have`], held: ids.filter((id2) => id2 !== null).map((id2) => `values.${id2}`), byFieldId: false };
  }
  const template = head.includes("field id") && head.includes("value");
  const idAt = template ? head.indexOf("field id") : 0;
  const valueAt = template ? head.indexOf("value") : 1;
  const labelAt = template ? head.indexOf("label") : 0;
  const named = !template && head[0] !== void 0 && ["name", "field"].includes(head[0]) && head[1] === "value";
  const body = template || named ? filled.slice(1) : filled;
  const problems = [];
  const lost = failedCells(rows, noValue, blanks, true);
  const unread = [];
  const seen = /* @__PURE__ */ new Map();
  for (const { cells, row } of body) {
    const key = keyOf(cells[idAt] ?? "");
    const lostKey = lost.get(`${row - 1}:${idAt}`);
    if (lostKey) {
      unread.push({ row: row - 1, col: idAt, by: lostKey });
      continue;
    }
    if (!key) {
      problems.push(`Row ${row} has no usable ${template ? "Field ID" : "name"}`);
      continue;
    }
    const before = seen.get(key);
    const value = (cells[valueAt] ?? "").replace(/\r\n?/g, "\n");
    const label = (cells[labelAt] ?? "").trim() || key;
    seen.set(key, { rows: [...before?.rows ?? [], row], value, label: before?.label ?? label, lost: lost.get(`${row - 1}:${valueAt}`) });
  }
  const leaves = {};
  const labels = {};
  const held = [];
  for (const [key, { rows: at2, value, label, lost: cell }] of seen) {
    if (at2.length > 1) {
      problems.push(`${key} is on rows ${at2.join(" and ")}, so it keeps its value`);
      held.push(`values.${key}`);
      continue;
    }
    if (cell) {
      unread.push({ row: at2[0] - 1, col: valueAt, by: cell });
      held.push(`values.${key}`);
      continue;
    }
    leaves[`values.${key}`] = value;
    labels[`values.${key}`] = label;
  }
  if (unread.length > 0) problems.push(`No value in ${cellNames(failedRanges(unread))}, so ${unread.length === 1 ? "its field keeps what it has" : "their fields keep what they have"}`);
  const preview = Object.keys(leaves).map((leaf) => ({ text: `${labels[leaf]}: ${leaves[leaf]}` }));
  return { leaves, labels, preview, problems, held, byFieldId: template };
}
var fieldValue = valueFor;

// src/control/fileSource.ts
var FILE_MAX_BYTES = 1e6;
var XLSX_MAX_CELLS = 5e5;
var XLSX_MAX_CHARS = 2e7;
function fileFormatOf(name) {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  return ext === "csv" || ext === "tsv" ? "csv" : ext === "xlsx" ? "xlsx" : ext === "txt" ? "text" : ext === "json" ? "json" : null;
}
function parseCsvFile(text, name = "") {
  const src = text.charCodeAt(0) === 65279 ? text.slice(1) : text;
  return parseDelimited(src, /\.tsv$/i.test(name) && src.includes("	") ? "	" : detectSeparator(src));
}
var readCsvFile = (text, name) => withoutErrors(parseCsvFile(text, name));
var ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function xmlText(raw) {
  return raw.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (m, e) => e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e] ?? m
  ).replace(/_x([0-9a-f]{4})_/gi, (_m, h) => String.fromCharCode(parseInt(h, 16))).replace(/\r\n?/g, "\n");
}
var attrs = (text) => {
  const out = {};
  for (const m of text.matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)) out[/:id$/.test(m[1]) ? "r:id" : m[1]] = m[2];
  return out;
};
var runs = (xml2) => xmlText(
  [...xml2.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, "").matchAll(/<(?:\w+:)?t\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?t>)/g)].map((m) => m[1] ?? "").join("")
);
var DATE_FORMATS = /* @__PURE__ */ new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
var PERCENT_FORMATS = /* @__PURE__ */ new Set([9, 10]);
function cellFormats(styles) {
  if (!styles) return [];
  const codes = /* @__PURE__ */ new Map();
  for (const m of styles.matchAll(/<(?:\w+:)?numFmt\b([^>]*)\/?>/g)) {
    const a = attrs(m[1]);
    if (a.numFmtId) codes.set(Number(a.numFmtId), xmlText(a.formatCode ?? ""));
  }
  const xfs = /<(?:\w+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/.exec(styles)?.[1] ?? "";
  return [...xfs.matchAll(/<(?:\w+:)?xf\b([^>]*?)(?:\/>|>)/g)].map((m) => {
    const id2 = Number(attrs(m[1]).numFmtId ?? 0);
    const code = (codes.get(id2) ?? "").replace(/"[^"]*"|\[[^\]]*\]|\\./g, "").toLowerCase();
    const custom = codes.has(id2) && !DATE_FORMATS.has(id2);
    const percent = PERCENT_FORMATS.has(id2) || custom && code.includes("%");
    const timeLike = custom ? /[hs]/.test(code) : [18, 19, 20, 21, 22, 45, 46, 47].includes(id2);
    const dateLike = custom ? /[dy]/.test(code) || /m/.test(code) && !/[hs]/.test(code) : DATE_FORMATS.has(id2) && !(id2 >= 18 && id2 <= 21) && !(id2 >= 45 && id2 <= 47);
    return { date: dateLike, time: timeLike, seconds: custom ? code.includes("s") : [19, 21, 45, 46, 47].includes(id2), percent };
  });
}
var plain = (n) => String(Number(n.toPrecision(15)));
var pad = (n) => String(n).padStart(2, "0");
function serialText(serial, f, date1904) {
  const ms = Math.round((serial + (date1904 ? 1462 : 0) - 25569) * 864e5);
  const d = new Date(ms);
  const day = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const time = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${f.seconds ? `:${pad(d.getUTCSeconds())}` : ""}`;
  if (f.date && f.time) return `${day} ${time}`;
  return f.time ? time : day;
}
var columnOf = (ref) => {
  const letters = /^([A-Z]+)\d*$/i.exec(ref)?.[1]?.toUpperCase();
  if (!letters) return null;
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};
var TOO_LARGE = { ok: false, error: "the workbook is too large to read", fix: "Keep the file under 1 MB, or move older rows to another file." };
var NOT_A_WORKBOOK = { ok: false, error: "can’t read it as an Excel workbook", fix: "Save it again as .xlsx or CSV." };
var sheetGone = (sheet) => ({
  ok: false,
  error: `can’t find the sheet “${sheet}”`,
  fix: "Give the sheet that name again, or choose another one with Connect data… and pick its values there."
});
async function parseXlsx(bytes, sheet) {
  const JSZip = (await import("jszip")).default;
  let zip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    return NOT_A_WORKBOOK;
  }
  const unpacked = Object.values(zip.files).reduce((sum, f) => sum + Number(f._data?.uncompressedSize ?? 0), 0);
  if (unpacked > XLSX_MAX_CHARS) return TOO_LARGE;
  const part = async (path) => await zip.file(path)?.async("string") ?? null;
  const workbook = await part("xl/workbook.xml");
  if (!workbook) return NOT_A_WORKBOOK;
  const date1904 = /<(?:\w+:)?workbookPr\b[^>]*\bdate1904\s*=\s*"(1|true)"/.test(workbook);
  const parts = /* @__PURE__ */ new Map();
  for (const m of (await part("xl/_rels/workbook.xml.rels") ?? "").matchAll(/<(?:\w+:)?Relationship\b([^>]*?)\/?>/g)) {
    const a = attrs(m[1]);
    parts.set(a.Id, a);
  }
  const listed = [...workbook.matchAll(/<(?:\w+:)?sheet\b([^>]*?)\/?>/g)].map((m) => {
    const a = attrs(m[1]);
    return { name: xmlText(a.name ?? ""), hidden: /hidden$/i.test(a.state ?? ""), rel: parts.get(a["r:id"]) };
  });
  if (sheet === void 0) return parseSheet(zip, listed[0]?.rel?.Target, true, date1904);
  const cells = listed.filter((s) => !/\/(chart|dialog)sheet$/i.test(s.rel?.Type ?? ""));
  const visible = cells.filter((s) => !s.hidden);
  const chosen = sheet === null ? visible[0] ?? cells[0] : cells.find((s) => s.name === sheet);
  const sheets = visible.map((s) => s.name);
  if (!chosen) return sheet === null ? NOT_A_WORKBOOK : { ...sheetGone(sheet), workbook: { sheets, sheet } };
  return { ...await parseSheet(zip, chosen.rel?.Target, listed.length === 1, date1904), workbook: { sheets, sheet: chosen.name } };
}
async function parseSheet(zip, target, only, date1904) {
  const part = async (path) => await zip.file(path)?.async("string") ?? null;
  const usual = "xl/worksheets/sheet1.xml";
  const sheetPath = target ? target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}` : only ? usual : "";
  const sheetFile = zip.file(sheetPath) ?? (only ? zip.file(usual) : null);
  if (!sheetFile) return NOT_A_WORKBOOK;
  const sheet = await sheetFile.async("string");
  if (sheet.length > XLSX_MAX_CHARS) return TOO_LARGE;
  const shared = [...(await part("xl/sharedStrings.xml") ?? "").matchAll(/<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/g)].map((m) => runs(m[1]));
  const formats = cellFormats(await part("xl/styles.xml"));
  const filled = /* @__PURE__ */ new Map();
  const noValue = [];
  const blanks = [];
  let width = 0;
  let height = 0;
  let nextRow = 0;
  for (const r of sheet.matchAll(/<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
    const at = Number(attrs(r[1]).r ?? nextRow + 1) - 1;
    if (!Number.isInteger(at) || at < nextRow) continue;
    nextRow = at + 1;
    let nextCol = 0;
    for (const c of (r[2] ?? "").matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const a = attrs(c[1]);
      const col = a.r ? columnOf(a.r) ?? nextCol : nextCol;
      nextCol = col + 1;
      const inner = c[2] ?? "";
      const v = /<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/.exec(inner)?.[1];
      const unsaved = !v?.trim() && a.t !== "str" && a.t !== "inlineStr" && /<(?:\w+:)?f\b/.test(inner);
      if (a.t === "e" || unsaved) {
        noValue.push({ row: at, col, why: unsaved ? "no saved result" : xmlText(v ?? "").trim(), ...unsaved ? { fills: "self" } : xmlText(v ?? "").trim() === "#SPILL!" ? { fills: "stopped" } : {} });
        continue;
      }
      let text;
      if (a.t === "inlineStr") text = runs(/<(?:\w+:)?is\b[^>]*>([\s\S]*?)<\/(?:\w+:)?is>/.exec(inner)?.[1] ?? "");
      else if (!v?.trim()) text = v ?? "";
      else if (a.t === "s") text = shared[Number(v)] ?? "";
      else if (a.t === "b") text = v.trim() === "1" ? "TRUE" : "FALSE";
      else if (a.t === "str") text = xmlText(v);
      else {
        const n = Number(v);
        const f = formats[Number(a.s ?? 0)];
        text = !Number.isFinite(n) ? xmlText(v) : f?.percent ? `${plain(n * 100)}%` : f && (f.date || f.time) && n >= 0 ? serialText(n, f, date1904) : plain(n);
      }
      if (text.trim() === "") {
        if (a.t === "str") blanks.push({ row: at, col });
        continue;
      }
      if (!filled.has(at)) filled.set(at, /* @__PURE__ */ new Map());
      filled.get(at).set(col, text);
      width = Math.max(width, col + 1);
      height = Math.max(height, at + 1);
    }
  }
  if (width * height > XLSX_MAX_CELLS) return TOO_LARGE;
  const rows = [];
  for (let at = 0; at < height; at += 1) {
    const cells = filled.get(at);
    rows.push(Array.from({ length: width }, (_, col) => cells?.get(col) ?? ""));
  }
  return { ok: true, rows, ...noValue.length > 0 ? { noValue, ...blanks.length > 0 ? { blanks } : {} } : {} };
}

// src/control/quizSheet.ts
var SHEET_MAX_ROWS = 200;
var LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
var norm = (text) => text.trim().replace(/\s+/g, " ").toLowerCase();
function quizFields(template) {
  if (template.foreign) return null;
  const byTitle = new Map(template.fields.map((f) => [norm(f.title ?? ""), f.field]));
  const question = byTitle.get("question");
  const correct = byTitle.get("correct answer");
  const answers = [];
  for (const letter of LETTERS) {
    const field = byTitle.get(`answer ${letter.toLowerCase()}`);
    if (!field) break;
    answers.push(field);
  }
  if (!question || !correct || answers.length < 2) return null;
  const count3 = byTitle.get("answers shown");
  const clear = ["selected answer", "audience results"].map((t) => byTitle.get(t)).filter((f) => !!f);
  return { question, answers, correct, ...count3 ? { count: count3 } : {}, clear };
}
function emptyAnswersHide(js, fields) {
  return /^function applyEmptyAnswers\(/m.test(js) || parseBehaviourData(js)?.kinds?.[fields.correct]?.inUse !== void 0;
}
function columnOf2(cell, max) {
  const name = norm(cell);
  if (name === "question") return { kind: "question" };
  if (name === "correct" || name === "correct answer") return { kind: "correct" };
  if (name === "duration") return { kind: "duration" };
  const [, word, letter] = /^(answer )?([a-z])$/.exec(name) ?? [];
  const index = letter ? LETTERS.indexOf(letter.toUpperCase()) : -1;
  if (letter && (word || index < max)) return { kind: "answer", index };
  return { kind: "other", name: cell.trim() };
}
function durationSeconds(cell) {
  const [, digits] = /^(\d+(?:[.,]\d{1,2})?)\s*s?$/i.exec(cell) ?? [];
  return digits ? cleanAfter(Number(digits.replace(",", "."))) : null;
}
var durationError = (row) => `Row ${row}: Duration must be seconds, from ${AFTER_MIN_S} to ${AFTER_MAX_S}.`;
var lettersText = (n) => {
  const l = LETTERS.slice(0, n).split("");
  return `${l.slice(0, -1).join(", ")} or ${l[l.length - 1]}`;
};
function readQuizSheet(rows, fields, noValue = []) {
  const max = fields.answers.length;
  const min = fields.count || fields.fewer ? 2 : max;
  const filled = rows.map((cells, i) => ({ row: i + 1, cells: cells.map((c) => c.trim()) })).filter((r) => r.cells.some((c) => c !== ""));
  const first = filled[0]?.cells ?? [];
  const columns = first.map((cell) => columnOf2(cell, max));
  const header = columns.some((c) => c.kind === "question");
  const ignored = [];
  if (header) {
    if (!columns.some((c) => c.kind === "correct")) return { ok: false, error: "The header row has no Correct column." };
    const answerCols = columns.filter((c) => c.kind === "answer").length;
    if (answerCols < 2) return { ok: false, error: "The header row needs at least two answer columns, Answer A and Answer B." };
    const answerAt = new Set(columns.flatMap((c) => c.kind === "answer" ? [c.index] : []));
    const gap = Array.from({ length: Math.max(...answerAt) }, (_, i) => i).find((i) => !answerAt.has(i));
    if (gap !== void 0) return { ok: false, error: `The header row skips Answer ${LETTERS[gap]}.` };
    const seen = /* @__PURE__ */ new Set();
    for (const [i, c] of columns.entries()) {
      if (c.kind === "other") continue;
      const key = c.kind === "answer" ? `answer ${c.index}` : c.kind;
      if (seen.has(key)) return { ok: false, error: `The header row has ${first[i].trim()} twice.` };
      seen.add(key);
    }
    for (const c of columns) if (c.kind === "other" && c.name) ignored.push(c.name);
  }
  const body = header ? filled.slice(1) : filled;
  if (body.length === 0) return { ok: false, error: "That file has no questions." };
  if (body.length > SHEET_MAX_ROWS) return { ok: false, error: `That file has ${body.length} questions. Import at most ${SHEET_MAX_ROWS} at a time.` };
  const questions = [];
  for (const { row, cells } of body) {
    let question = "", correct = "", duration = "";
    let slots = [];
    if (header) {
      columns.forEach((c, i) => {
        const value = cells[i] ?? "";
        if (c.kind === "question") question = value;
        else if (c.kind === "correct") correct = value;
        else if (c.kind === "duration") duration = value;
        else if (c.kind === "answer") slots[c.index] = value;
      });
      slots = Array.from(slots, (v) => v ?? "");
    } else {
      const end = cells.reduce((at2, c, i) => c !== "" ? i + 1 : at2, 0);
      question = cells[0];
      correct = end > 1 && !noValue.some((c) => c.row === row - 1 && c.col >= end) ? cells[end - 1] : "";
      slots = cells.slice(1, Math.max(1, end - 1));
      if (correct && !/^[a-z]$/i.test(correct)) {
        return { ok: false, error: `Row ${row}: without a header row the last cell is the correct answer, as a letter ${lettersText(Math.max(2, Math.min(slots.length, max)))}.` };
      }
    }
    while (slots.length && slots[slots.length - 1] === "") slots.pop();
    if (!question) return { ok: false, error: `Row ${row} has no question.` };
    const gap = slots.findIndex((v) => v === "");
    if (gap >= 0) return { ok: false, error: `Row ${row} skips answer ${LETTERS[gap]}.` };
    if (slots.length > max) return { ok: false, error: `Row ${row} has ${slots.length} answers. This graphic shows ${min === max ? "" : "at most "}${max}.` };
    if (slots.length < min) {
      return { ok: false, error: min === max ? `Row ${row} has ${slots.length} answer${slots.length === 1 ? "" : "s"}. This graphic shows ${max}.` : `Row ${row} needs at least two answers.` };
    }
    if (!correct) return { ok: false, error: `Row ${row} has no correct answer.` };
    const byLetter = /^[a-z]$/i.test(correct) ? LETTERS.indexOf(correct.toUpperCase()) : -1;
    const words2 = norm(correct);
    const byWords = slots.findIndex((a) => norm(a) === words2);
    const at = byLetter >= 0 && byLetter < slots.length ? byLetter : byWords;
    if (at < 0) return { ok: false, error: `Row ${row}: the correct answer must be ${lettersText(slots.length)}.` };
    if (byWords >= 0 && byWords !== at) return { ok: false, error: `Row ${row}: "${correct}" names answer ${LETTERS[at]} by its letter and answer ${LETTERS[byWords]} by its words.` };
    const seconds = duration ? durationSeconds(duration) : void 0;
    if (seconds === null) return { ok: false, error: durationError(row) };
    questions.push({ row, question, answers: slots, correct: LETTERS[at], ...seconds === void 0 ? {} : { duration: seconds } });
  }
  return { ok: true, questions, ignored };
}
async function readSheetFile(file, sheet) {
  const format = fileFormatOf(file.name);
  if (!format || format === "text" || format === "json") return { ok: false, error: "Choose a CSV or Excel (.xlsx) file." };
  if (file.size > FILE_MAX_BYTES) return { ok: false, error: `That file is larger than ${FILE_MAX_BYTES / 1e6} MB.` };
  try {
    const bytes = await file.arrayBuffer();
    const text = format === "csv" ? decodeText(bytes) : "";
    if (text === null) return { ok: false, error: CUT_FILE };
    const read = format === "csv" ? readCsvFile(text, file.name) : await parseXlsx(bytes, sheet);
    return read.ok ? { ok: true, rows: read.rows, ...read.workbook ? { workbook: read.workbook } : {}, ...read.noValue ? { noValue: read.noValue, ...read.blanks ? { blanks: read.blanks } : {}, note: `No value in ${cellNames(read.noValue)}, read as empty.` } : {} } : { ok: false, error: `This file ${read.error}. ${read.fix}` };
  } catch {
    return { ok: false, error: "That file could not be read. Save it again as .xlsx or CSV." };
  }
}
function quizCueValues(base, fields, q) {
  const values = { ...base, [fields.question]: q.question, [fields.correct]: q.correct };
  fields.answers.forEach((field, i) => {
    values[field] = q.answers[i] ?? "";
  });
  if (fields.count) values[fields.count] = String(q.answers.length);
  for (const field of fields.clear) values[field] = "";
  return values;
}

// src/control/xlsxFile.ts
var NS = "http://schemas.openxmlformats.org";
var HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
var TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml";
var XLSX_MIME = `${TYPE}.sheet`;
var xml = (text) => text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/_(?=x[0-9a-f]{4}_)/gi, "_x005F_").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
var columnName = (at) => (at >= 26 ? columnName(Math.floor(at / 26) - 1) : "") + String.fromCharCode(65 + at % 26);
var isWholeNumber = (text) => /^-?\d{1,15}$/.test(text) && String(Number(text)) === text;
async function xlsxFile(rows, numbers = /* @__PURE__ */ new Set()) {
  const JSZip = (await import("jszip")).default;
  const zip = new JSZip();
  const width = Math.max(1, ...rows.map((r) => r.length));
  const cols = Array.from({ length: width }, (_, at) => {
    const longest = Math.max(0, ...rows.map((r) => (r[at] ?? "").length));
    return `<col min="${at + 1}" max="${at + 1}" width="${Math.min(60, Math.max(12, longest + 2))}" style="1" customWidth="1"/>`;
  });
  const data = rows.map(
    (cells, r) => `<row r="${r + 1}">${cells.map((c, at) => {
      const name = `${columnName(at)}${r + 1}`;
      if (numbers.has(`${r}:${at}`) && (c === "" || isWholeNumber(c))) return c === "" ? `<c r="${name}" s="2"/>` : `<c r="${name}" s="2"><v>${c}</v></c>`;
      return c === "" ? "" : `<c r="${name}" s="1" t="inlineStr"><is><t xml:space="preserve">${xml(c)}</t></is></c>`;
    }).join("")}</row>`
  );
  zip.file(
    "[Content_Types].xml",
    `${HEAD}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${TYPE}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/></Types>`
  );
  zip.file(
    "_rels/.rels",
    `${HEAD}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${NS}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`
  );
  zip.file(
    "xl/workbook.xml",
    `${HEAD}<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${NS}/officeDocument/2006/relationships"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`
  );
  zip.file(
    "xl/_rels/workbook.xml.rels",
    `${HEAD}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${NS}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${NS}/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`
  );
  zip.file(
    "xl/styles.xml",
    `${HEAD}<styleSheet xmlns="${NS}/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="left"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
  );
  zip.file(
    "xl/worksheets/sheet1.xml",
    `${HEAD}<worksheet xmlns="${NS}/spreadsheetml/2006/main"><cols>${cols.join("")}</cols><sheetData>${data.join("")}</sheetData><ignoredErrors><ignoredError sqref="A1:${columnName(width - 1)}1048576" twoDigitTextYear="1" numberStoredAsText="1"/></ignoredErrors></worksheet>`
  );
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

// src/control/dataSheet.ts
var PREFIX = "sheet.s.";
function match(template, rows, noValue, blanks) {
  const graphic = { type: template.type, template };
  const fields = fieldDescriptors(template.fields).filter((d) => d.kind !== "image");
  const shape = sheetShapeFor(graphic, rows, fields);
  const content = sheetContent(shape, rows, noValue, blanks, graphicListFormat(graphic)?.cells);
  const offered = offeredValues("s", shape, content, "sheet", graphic);
  return { fields, shape, content, offered, mapping: proposeMapping(fields, offered, {}, () => false) };
}
function graphicDataSheet(template) {
  const graphic = { type: template.type, template };
  const fields = fieldDescriptors(template.fields);
  const values = Object.fromEntries(template.fields.map((f) => [f.field, f.value ?? ""]));
  const format = graphicListFormat(graphic);
  const rows = format ? starterRows(format, values) : dataSheetRows(scalarFields(graphic, fields), values);
  const numbers = format ? /* @__PURE__ */ new Set() : numberCells(scalarFields(graphic, fields));
  const shape = sheetShapeFor(graphic, rows, fields);
  const label = (key) => fields.find((d) => d.key === key)?.label ?? key;
  const follows = shape === "values" ? match(template, rows).mapping.flatMap((m) => m.path ? [{ field: m.fieldId, label: m.label, leaf: m.path.slice(PREFIX.length) }] : []) : listLeaves(shape, graphic).flatMap((l) => l.field && fields.some((d) => d.key === l.field) ? [{ field: l.field, label: label(l.field), leaf: l.leaf }] : []);
  return { shape, rows, numbers, follows, left: fields.filter((d) => !follows.some((f) => f.field === d.key)).map((d) => d.label) };
}
var graphicDataSheetFile = (template) => {
  const { rows, numbers } = graphicDataSheet(template);
  return xlsxFile(rows, numbers);
};
var isLink = (from) => typeof from === "string";
async function checkGraphicSheet(template, from, tab) {
  let rows;
  let noValue;
  let blanks;
  let workbook;
  if (isLink(from)) {
    const read = parseSheetLink(from);
    if ("error" in read) return { ok: false, error: read.error };
    const sheet2 = await readSheet((url, init) => fetch(url, init), read.link, AbortSignal.timeout(SHEET_TIMEOUT_MS));
    if (!sheet2.ok) return { ok: false, error: `${sheet2.error}. ${sheet2.fix}` };
    ({ rows, noValue, blanks } = sheet2);
  } else {
    let file = await readSheetFile(from, tab ?? null);
    if (!file.ok) return file;
    const gives = (read) => {
      const { shape: shape2, mapping: mapping2 } = match(template, read.rows, read.noValue, read.blanks);
      return shape2 === "values" ? mapping2.filter((m) => m.path).length : 0;
    };
    if (tab === void 0 && file.workbook) {
      let most = gives(file);
      for (const name of file.workbook.sheets.slice(1)) {
        const other = await readSheetFile(from, name);
        const count3 = other.ok ? gives(other) : 0;
        if (other.ok && count3 > most) [file, most] = [other, count3];
      }
    }
    ({ rows, noValue, blanks, workbook } = file);
  }
  const { fields, shape, content, offered, mapping } = match(template, rows, noValue, blanks);
  const byKey = new Map(fields.map((d) => [d.key, d]));
  const followed = mapping.flatMap((m) => {
    if (!m.path) return [];
    const text = offered.find((o) => o.path === m.path).sample;
    const value = fieldValue(byKey.get(m.fieldId), text);
    const field = { field: m.fieldId, label: m.label, leaf: m.path.slice(PREFIX.length) };
    if (value !== null) return [{ ...field, value }];
    const options = byKey.get(m.fieldId).options?.map((o) => o.value);
    return [{ ...field, value, problem: `it cannot hold "${text}"${options ? `; it takes ${options.join(", ")}` : ""}` }];
  });
  const sheet = graphicDataSheet(template);
  const expected = sheet.shape === "values" ? scalarFields({ type: template.type, template }, fields).map((d) => ({ field: d.key, label: d.label })) : sheet.follows;
  return { ok: true, shape, fields: followed, missing: expected.filter((e) => !followed.some((f) => f.field === e.field)).map((e) => e.label), problems: content.problems, ...workbook ? { workbook } : {} };
}

// src/assets/assetUtils.ts
var IMAGE_EXT = ["png", "jpg", "jpeg", "gif", "webp", "svg", "avif"];
var MAX_VIDEO_ASSET_BYTES = 3 * 1024 * 1024;
function extOf(path) {
  const i = path.lastIndexOf(".");
  return i >= 0 ? path.slice(i + 1).toLowerCase() : "";
}
function isImageAsset(path) {
  return IMAGE_EXT.includes(extOf(path));
}

// src/assets/paletteExtract.ts
var MERGE_DISTANCE_SQ = 34 * 34;
function parseHex(hex) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const s = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
  return { r: parseInt(s.slice(0, 2), 16), g: parseInt(s.slice(2, 4), 16), b: parseInt(s.slice(4, 6), 16) };
}

// src/control/cueSheet.ts
function sheetFields(template) {
  return template.foreign ? [] : fieldDescriptors(template.fields);
}
var cellError = (row, column, cell) => `Row ${row}: ${column} cannot be "${cell}".`;
function cellValue(d, cell, images) {
  if (cell === "") return d.kind === "color" || d.kind === "select" || d.kind === "toggle" ? void 0 : "";
  if (d.kind === "text") return cell.replace(/\s*[\r\n]+\s*/g, " ");
  if (d.kind === "select") return fieldValue(d, cell) ?? d.options?.find((o) => norm(o.label) === norm(cell))?.value ?? null;
  if (d.kind === "color") return parseHex(cell) ? `#${cell.replace("#", "")}` : null;
  if (d.kind === "image") {
    if (/^https?:\/\//i.test(cell) || images.includes(cell)) return cell;
    const named = images.filter((path) => path.split("/").pop() === cell);
    return named.length === 1 ? named[0] : null;
  }
  return fieldValue(d, cell);
}
function readCueSheet(rows, fields, images = []) {
  const [head, ...body] = rows.map((cells, i) => ({ row: i + 1, cells: cells.map((c) => c.trim()) })).filter((r) => r.cells.some((c) => c !== ""));
  if (!head) return { ok: false, error: "That file has no rows." };
  const columns = head.cells.map((name) => ({ name, fields: name ? fields.filter((d) => norm(d.label) === norm(name)) : [] }));
  const matched = columns.filter((c) => c.fields.length);
  if (!matched.length) {
    const names = [...new Set(fields.map((d) => d.label))];
    return { ok: false, error: `The first row must name columns after this graphic's fields: ${names.slice(0, 6).join(", ")}${names.length > 6 ? " and more" : ""}.` };
  }
  const shared = matched.find((c) => c.fields.length > 1);
  if (shared) return { ok: false, error: `This graphic has ${shared.fields.length} fields named ${shared.fields[0].label}, so a column cannot fill just one. Rename them first.` };
  const isDuration = (c) => !c.fields.length && norm(c.name) === "duration";
  const used = columns.filter((c) => c.fields.length || isDuration(c));
  const twice = used.find((c, i) => used.slice(0, i).some((other) => norm(other.name) === norm(c.name)));
  if (twice) return { ok: false, error: `The header row has ${twice.name} twice.` };
  if (!body.length) return { ok: false, error: "That file has no rows under its header." };
  if (body.length > SHEET_MAX_ROWS) return { ok: false, error: `That file has ${body.length} rows. Import at most ${SHEET_MAX_ROWS} at a time.` };
  const cues = [];
  for (const { row, cells } of body) {
    const values = {};
    let label = "", first = "", duration;
    for (const [i, column] of columns.entries()) {
      const cell = cells[i] ?? "";
      if (isDuration(column) && cell) {
        const seconds = durationSeconds(cell);
        if (seconds === null) return { ok: false, error: durationError(row) };
        duration = seconds;
      }
      for (const d of column.fields) {
        const value = cellValue(d, cell, images);
        if (value === null) return { ok: false, error: cellError(row, column.name, cell) };
        if (value !== void 0) values[d.key] = value;
        first ||= cell;
        if (d.kind === "text" || d.kind === "lines") label ||= cell;
      }
    }
    if (!first) return { ok: false, error: `Row ${row} has nothing for this graphic.` };
    cues.push({ row, label: (label || first).split(/[\r\n]/)[0], values, ...duration === void 0 ? {} : { duration } });
  }
  return {
    ok: true,
    cues,
    ignored: columns.filter((c) => c.name && !used.includes(c)).map((c) => c.name)
  };
}

// src/control/sheetCues.ts
function readGraphicSheet(rows, template, noValue) {
  const fields = sheetFields(template);
  const images = template.assets.map((a) => a.path).filter(isImageAsset);
  const quiz = quizFields(template);
  if (quiz) {
    const board = { ...quiz, fewer: emptyAnswersHide(template.js ?? "", quiz) };
    const sheet2 = readQuizSheet(rows, board, noValue);
    return sheet2.ok ? quizCues(rows, sheet2, board, fields, images) : sheet2;
  }
  if (!fields.length) return { ok: false, error: "This graphic has no fields a file can fill." };
  const sheet = readCueSheet(rows, fields, images);
  if (!sheet.ok) return sheet;
  return { ok: true, cues: sheet.cues.map(({ row: _row, ...cue }) => cue), ignored: sheet.ignored };
}
function quizCues(rows, sheet, quiz, fields, images) {
  const own = /* @__PURE__ */ new Set([quiz.question, ...quiz.answers, quiz.correct, quiz.count, ...quiz.clear]);
  const head = sheet.ignored.length ? rows.find((r) => r.some((c) => c.trim() !== "")) ?? [] : [];
  const columns = head.flatMap((cell, at) => {
    const name = cell.trim();
    const named = sheet.ignored.includes(name) ? fields.filter((d) => !own.has(d.key) && norm(d.label) === norm(name)) : [];
    return named.length === 1 ? [{ name, at, field: named[0] }] : [];
  });
  const twice = columns.find((c, i) => columns.slice(0, i).some((other) => other.field === c.field));
  if (twice) return { ok: false, error: `The header row has ${twice.name} twice.` };
  const cues = [];
  for (const [i, q] of sheet.questions.entries()) {
    const values = quizCueValues({}, quiz, q);
    for (const { name, at, field } of columns) {
      const cell = (rows[q.row - 1][at] ?? "").trim();
      const value = cellValue(field, cell, images);
      if (value === null) return { ok: false, error: cellError(q.row, name, cell) };
      if (value !== void 0) values[field.key] = value;
    }
    cues.push({ label: `${i + 1}. ${q.question}`, values, ...q.duration === void 0 ? {} : { duration: q.duration } });
  }
  return { ok: true, cues, ignored: sheet.ignored.filter((name) => !columns.some((c) => c.name === name)) };
}
export {
  FILE_MAX_BYTES,
  SHEET_TIMEOUT_MS,
  checkGraphicSheet,
  fileFormatOf,
  fillList,
  graphicDataSheet,
  graphicDataSheetFile,
  graphicListFormat,
  parseCsvFile,
  parseJsonTable,
  parseSheetLink,
  parseXlsx,
  readGraphicSheet,
  readSheet,
  serializeCsv,
  xlsxFile
};
