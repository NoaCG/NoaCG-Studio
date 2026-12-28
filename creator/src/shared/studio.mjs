// Made by scripts/build-shared.mjs from NoaCG Studio's source. Do not edit.
// src/control/fieldTable.ts
var MAX_TITLE = 200;
var MIN_ROWS = 3;
var MIN_COLUMNS = 2;
var CELL_KINDS = ["text", "number", "select", "toggle", "color"];
var upper = (text2) => {
  const capital = text2.charAt(0).toUpperCase();
  return capital.toLowerCase() === text2.charAt(0) ? capital + text2.slice(1) : text2;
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
var id = (text2) => text2.toLowerCase();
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
var words = (text2) => text2.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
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
function detectSeparator(text2) {
  let best = ",";
  let bestScore = -1;
  for (const sep of SEPARATORS) {
    const rows = parseDelimited(text2, sep).slice(0, 20);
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
function parseDelimited(text2, separator) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted2 = false;
  let i = 0;
  const src = text2.charCodeAt(0) === 65279 ? text2.slice(1) : text2;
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
    if (quoted2) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted2 = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && field === "") {
      quoted2 = true;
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
function parseJsonTable(text2) {
  let data;
  try {
    data = JSON.parse(text2);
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
  const text2 = story === void 0 || story === "" ? kicker : kicker === "" ? story : `${kicker}	${story}`;
  return rest.some((c) => c !== "") ? { text: text2, problem: "Only the first two cells are used" } : { text: text2 };
}
function scheduleRow(row) {
  const [time = "", programme = "", ...rest] = row;
  const text2 = `${time} | ${programme}`.trim();
  if (time === "" || programme === "") return { text: text2, problem: "Needs a time and a programme" };
  if (time.includes("|")) return { text: text2, problem: "A time cannot contain |" };
  if (rest.some((c) => c !== "")) return { text: text2, problem: "Only the first two cells are used" };
  return { text: text2 };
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
  const text2 = cells === "facts" && figure === "" ? name : `${name} | ${figure}`.trim();
  if (cells !== "facts" && (name === "" || figure === "")) return { text: text2, problem: "Needs a name and a figure" };
  if (cells === "figures" ? figure.includes("|") : name.includes("|")) return { text: text2, problem: `The ${cells === "figures" ? "second" : "first"} cell cannot contain |` };
  if (cells === "bars" && !/^[+-]?[.,]?\d/.test(figure)) return { text: text2, problem: "The second cell must start with a number" };
  if (cells === "numbers" && !/^[^\p{L}\d-]*\d/u.test(figure)) return { text: text2, problem: "The second cell must be a number" };
  if (rest.some((c) => c !== "")) return { text: text2, problem: "Only the first two cells are used" };
  return { text: text2 };
}
function creditsRow(row, width) {
  if (row.length === 0) return { text: "" };
  if (width === 1) return { text: row[0] };
  const [role, ...names] = row;
  if (role.startsWith("#")) return { text: row.filter((c) => c !== "").join(" | ") };
  const name = names.filter((c) => c !== "").join(" ");
  if (role === "") return { text: name };
  if (name !== "") return { text: `${role} | ${name}` };
  const text2 = `${role}:`;
  return role.length <= ROLE_LABEL_MAX ? { text: text2 } : { text: text2, problem: `A role without a name has at most ${ROLE_LABEL_MAX} characters` };
}
function standings(format, rows) {
  if (rows.length === 0) return { values: { [format.main]: "", [format.headers]: "" }, rows: [] };
  const [head, ...body] = rows;
  const columns = head.slice(1);
  const figures = columns.length > 0 && columns.every((c) => c === "" || Number.isFinite(Number(c.replace(/^\+/, ""))));
  const out = [figures ? { text: head.join(" | "), problem: "The first row names the columns" } : { text: head.join(" | ") }];
  const lines = [];
  for (const row of body) {
    const text2 = row.join(" | ");
    lines.push(text2);
    if (row[0] === "") out.push({ text: text2, problem: "Needs a name in the first cell" });
    else if (row.length - 1 > columns.length) out.push({ text: text2, problem: `${row.length - 1} values for ${columns.length} columns` });
    else out.push({ text: text2 });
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
  const text2 = raw.trim();
  if (Number.isFinite(Number(text2))) return text2;
  const minus = /^[-\u2212]/.test(text2);
  const digits = text2.slice(/^[-+\u2212]/.test(text2) ? 1 : 0, text2.endsWith("%") ? -1 : void 0).trim();
  const form = NUMBER_FORMS.find(([reads]) => reads.test(digits));
  if (!form) return null;
  const plain3 = (form[1] ? digits.replace(form[1], "") : digits).replace(",", ".");
  return minus ? `-${plain3}` : plain3;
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
var hasAuthoredLoop = (step) => Object.values(step.loops ?? {}).some((tracks) => Object.values(tracks).some((loop) => loop.range));

// src/blocks/animLoopTiming.ts
var timing;
function shared() {
  return timing ??= new Function(`${LOOP_TIMING_JS}
return { end: noacgAuthoredCueEnd, window: noacgLoopWindow, time: noacgLoopTime };`)();
}
function hasMovingKeys(keys) {
  return keys.length > 1 && keys.some((key) => key.value !== keys[0].value);
}
var fitsStoredTime = (value) => Number.isFinite(value) && Number.isFinite(value * 1e3);
function validAuthoredLoop(loop, duration, keys) {
  if (!Array.isArray(loop.range) || loop.range.length !== 2) return false;
  const [from, to] = loop.range;
  const delay = loop.repeatDelay ?? 0;
  if (!fitsStoredTime(from) || !fitsStoredTime(to) || from < 0 || to <= from || to > duration || !fitsStoredTime(delay) || delay < 0 || !hasMovingKeys(keys) || !Number.isSafeInteger(loop.repeat) || loop.repeat < -1) return false;
  if (!keys.every((key, index) => Number.isFinite(key.value) && key.time >= from && key.time <= to && (index === 0 || key.time > keys[index - 1].time))) return false;
  const phase = loop.phase ?? 0, window2 = shared().window(loop);
  return fitsStoredTime(phase) && phase >= 0 && phase < (loop.repeat < 0 ? window2.lap : window2.total) && (loop.repeat < 0 || window2.total < 1e7);
}

// src/assets/animationLiteral.ts
var ANIM_DECLARATION = "var NOACG_ANIM";
function locateAnimData(js) {
  const declaration = `${ANIM_DECLARATION} = `;
  const at = js.indexOf(declaration);
  if (at < 0) return null;
  const start = js.indexOf("{", at + declaration.length);
  if (start < 0) return null;
  let depth = 0, quoted2 = false;
  for (let i = start; i < js.length; i++) {
    const c = js[i];
    if (quoted2) {
      if (c === "\\") i++;
      else if (c === '"') quoted2 = false;
    } else if (c === '"') quoted2 = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return { start, end: i + 1 };
  }
  return null;
}

// src/blocks/animData.ts
var ANIM_CALL_NAME_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
var RESERVED_EVENTS = ["play", "stop"];
function parseAnimData(js) {
  const loc = locateAnimData(js);
  if (!loc) return null;
  let raw;
  try {
    raw = JSON.parse(js.slice(loc.start, loc.end));
  } catch {
    return null;
  }
  if (raw.version === 1) raw = migrateAnimData(raw);
  if (!isAnimData(raw)) return null;
  if (raw.machine) ensureLifecycleEdges(raw.machine);
  return raw;
}
function transitionComparator(group) {
  const stateIndex = new Map(group.states.map((s, i) => [s.id, i]));
  const order = (id2) => stateIndex.get(id2) ?? group.states.length;
  return (a, b) => order(a.from) - order(b.from) || a.trigger.localeCompare(b.trigger) || (a.event ?? "").localeCompare(b.event ?? "") || order(a.to) - order(b.to);
}
function ensureLifecycleEdges(machine) {
  const main = machine.groups[0];
  const path = main?.defaultPath;
  if (!main || !path || path.length < 2) return;
  const pairs = [
    { event: "play", from: main.initial, to: path[0] },
    { event: "stop", from: path[path.length - 2], to: path[path.length - 1] }
  ];
  const cmp = transitionComparator(main);
  for (const { event, from, to } of pairs) {
    if (from === to) continue;
    const hasLifecycle = main.transitions.some((t) => t.trigger === "lifecycle" && t.event === event);
    const pairTaken = main.transitions.some((t) => t.from === from && t.to === to && t.trigger !== "data-condition");
    if (hasLifecycle || pairTaken) continue;
    const edge = { from, to, trigger: "lifecycle", event };
    const at = main.transitions.findIndex((t) => cmp(edge, t) < 0);
    main.transitions.splice(at < 0 ? main.transitions.length : at, 0, edge);
  }
}
function migrateAnimData(raw) {
  return { ...raw, version: 2 };
}
function isAnimData(raw) {
  const d = raw;
  if (!d || typeof d !== "object") return false;
  if (d.version !== 2) return false;
  if (typeof d.root !== "string" || !d.root) return false;
  if (typeof d.speed !== "number" || !(d.speed > 0)) return false;
  if (!Array.isArray(d.steps) || d.steps.length < 1) return false;
  for (const step of d.steps) {
    if (!isAnimStepShape(step, true)) return false;
  }
  if (d.steps.length > 1 && hasAuthoredLoop(d.steps[d.steps.length - 1])) return false;
  if (d.machine !== void 0 && !isMachineShape(d.machine, d.steps.length)) return false;
  return true;
}
function isAnimSound(sound) {
  return !!sound && typeof sound === "object" && typeof sound.id === "string" && /^[A-Za-z0-9_-]+$/.test(sound.id) && typeof sound.asset === "string" && /^(?:[A-Za-z0-9_-]+\/)+[A-Za-z0-9_.-]+\.(?:wav|mp3|ogg|m4a)$/i.test(sound.asset) && typeof sound.enabled === "boolean" && Number.isFinite(sound.levelDb) && sound.levelDb >= -60 && sound.levelDb <= 6 && (sound.mode === "one-shot" || sound.mode === "loop");
}
function isAnimStepShape(step, revealsAllowed) {
  if (!step || typeof step !== "object") return false;
  if (typeof step.name !== "string") return false;
  if (typeof step.duration !== "number" || !Number.isFinite(step.duration) || step.duration < 0) return false;
  if (typeof step.ease !== "string") return false;
  if (step.sound !== void 0 && !isAnimSound(step.sound)) return false;
  if (step.carried !== void 0 && (typeof step.carried !== "number" || !Number.isFinite(step.carried) || step.carried < 0)) return false;
  if (!revealsAllowed && (step.reveals !== void 0 || step.hides !== void 0)) return false;
  if (step.reveals !== void 0 && !Array.isArray(step.reveals)) return false;
  if (step.hides !== void 0 && !Array.isArray(step.hides)) return false;
  if (step.spans !== void 0) {
    if (!step.spans || typeof step.spans !== "object" || Array.isArray(step.spans)) return false;
    for (const [selector, spans] of Object.entries(step.spans)) {
      if (!selector || !Array.isArray(spans)) return false;
      if (spans.some((s) => !s || !Number.isFinite(s.start) || !Number.isFinite(s.end) || s.start < 0 || s.end <= s.start || s.end > step.duration)) return false;
    }
  }
  if (step.calls !== void 0) {
    if (!Array.isArray(step.calls)) return false;
    for (const c of step.calls) {
      if (!c || typeof c !== "object") return false;
      if (typeof c.time !== "number" || c.time < 0) return false;
      if (typeof c.call !== "string" || !ANIM_CALL_NAME_RE.test(c.call)) return false;
    }
  }
  if (step.dynamics !== void 0) {
    if (!Array.isArray(step.dynamics)) return false;
    for (const d of step.dynamics) {
      if (!d || typeof d !== "object") return false;
      if (typeof d.build !== "string" || !ANIM_CALL_NAME_RE.test(d.build)) return false;
      if (d.time !== void 0 && (typeof d.time !== "number" || d.time < 0)) return false;
      if (d.target !== void 0 && (typeof d.target !== "string" || !d.target)) return false;
    }
  }
  if (!step.layers || typeof step.layers !== "object") return false;
  if (step.loops !== void 0) {
    if (typeof step.loops !== "object" || step.loops === null || Array.isArray(step.loops)) return false;
    for (const [selector, perProp] of Object.entries(step.loops)) {
      if (!perProp || typeof perProp !== "object" || Array.isArray(perProp)) return false;
      for (const [property, loop] of Object.entries(perProp)) {
        if (!loop || typeof loop !== "object") return false;
        if (typeof loop.repeat !== "number" || !Number.isInteger(loop.repeat) || loop.repeat < -1) return false;
        if (loop.yoyo !== void 0 && typeof loop.yoyo !== "boolean") return false;
        if (loop.repeatDelay !== void 0 && (typeof loop.repeatDelay !== "number" || loop.repeatDelay < 0)) return false;
        if (loop.range !== void 0) {
          const keys = step.layers[selector]?.[property];
          if (!Array.isArray(keys) || keys.some((key) => !key) || !validAuthoredLoop({ ...loop, range: loop.range }, step.duration, keys)) return false;
        } else if (loop.phase !== void 0) return false;
      }
    }
  }
  for (const tracks of Object.values(step.layers)) {
    if (!tracks || typeof tracks !== "object") return false;
    for (const kfs of Object.values(tracks)) {
      if (!Array.isArray(kfs)) return false;
      for (const kf of kfs) {
        if (!kf || typeof kf !== "object") return false;
        if (typeof kf.time !== "number" || kf.time < 0) return false;
        if (typeof kf.value !== "number" && typeof kf.value !== "string") return false;
        if (kf.ease !== void 0 && typeof kf.ease !== "string") return false;
      }
    }
  }
  return true;
}
function isMachineShape(raw, stepCount) {
  const m = raw;
  if (!m || typeof m !== "object" || Array.isArray(m)) return false;
  if (!Array.isArray(m.groups) || m.groups.length === 0) return false;
  const groupIds = /* @__PURE__ */ new Set();
  for (let g = 0; g < m.groups.length; g++) {
    const group = m.groups[g];
    if (!group || typeof group !== "object") return false;
    if (typeof group.id !== "string" || !group.id || groupIds.has(group.id)) return false;
    groupIds.add(group.id);
    if (!Array.isArray(group.states) || group.states.length === 0) return false;
    const stateIds = /* @__PURE__ */ new Set();
    for (const s of group.states) {
      if (!s || typeof s !== "object") return false;
      if (typeof s.id !== "string" || !s.id || stateIds.has(s.id)) return false;
      stateIds.add(s.id);
      if (s.name !== void 0 && typeof s.name !== "string") return false;
      if (s.at !== void 0 && (!Array.isArray(s.at) || s.at.length !== 2 || !s.at.every((n) => typeof n === "number" && Number.isFinite(n)))) {
        return false;
      }
      if (s.timeline !== void 0 && !isAnimStepShape(s.timeline, false)) return false;
    }
    if (typeof group.initial !== "string" || !stateIds.has(group.initial)) return false;
    if (g === 0) {
      if (!Array.isArray(group.defaultPath) || group.defaultPath.length !== stepCount) return false;
      const pathStates = /* @__PURE__ */ new Set();
      for (const id2 of group.defaultPath) {
        if (typeof id2 !== "string" || !stateIds.has(id2) || pathStates.has(id2)) return false;
        pathStates.add(id2);
      }
      for (const s of group.states) {
        if (pathStates.has(s.id) && s.timeline !== void 0) return false;
      }
    } else if (group.defaultPath !== void 0) {
      return false;
    }
    if (!Array.isArray(group.transitions)) return false;
    const operatorPairs = /* @__PURE__ */ new Set();
    const timerFroms = /* @__PURE__ */ new Set();
    const lifecycleEvents = /* @__PURE__ */ new Set();
    for (const t of group.transitions) {
      if (!t || typeof t !== "object") return false;
      if (typeof t.from !== "string" || !stateIds.has(t.from)) return false;
      if (typeof t.to !== "string" || !stateIds.has(t.to)) return false;
      if (t.sound !== void 0) {
        if (!isAnimSound(t.sound) || t.sound.mode !== "one-shot") return false;
      }
      if (t.trigger !== "operator" && t.trigger !== "timer" && t.trigger !== "lifecycle" && t.trigger !== "data-condition") return false;
      if (t.trigger === "operator") {
        if (typeof t.event !== "string" || !ANIM_CALL_NAME_RE.test(t.event)) return false;
        if (RESERVED_EVENTS.includes(t.event)) return false;
        const pair = `${t.from}\0${t.event}`;
        if (operatorPairs.has(pair)) return false;
        operatorPairs.add(pair);
      } else if (t.trigger === "lifecycle") {
        if (g !== 0) return false;
        if (typeof t.event !== "string" || !RESERVED_EVENTS.includes(t.event)) return false;
        if (lifecycleEvents.has(t.event)) return false;
        lifecycleEvents.add(t.event);
      } else if (t.event !== void 0) {
        return false;
      }
      if (t.trigger === "timer") {
        if (typeof t.after !== "number" || !(t.after > 0)) return false;
        if (timerFroms.has(t.from)) return false;
        timerFroms.add(t.from);
      } else if (t.after !== void 0) {
        return false;
      }
      if (t.style !== void 0 && typeof t.style !== "string") return false;
      if (t.duration !== void 0 && (typeof t.duration !== "number" || !(t.duration > 0))) return false;
      if (t.ease !== void 0 && typeof t.ease !== "string") return false;
    }
  }
  if (m.controls !== void 0) {
    if (!Array.isArray(m.controls)) return false;
    const events = /* @__PURE__ */ new Set();
    for (const c of m.controls) {
      if (!c || typeof c !== "object") return false;
      if (typeof c.event !== "string" || !ANIM_CALL_NAME_RE.test(c.event) || events.has(c.event)) return false;
      events.add(c.event);
      if (c.label !== void 0 && typeof c.label !== "string") return false;
      if (c.order !== void 0 && (typeof c.order !== "number" || !Number.isFinite(c.order))) return false;
      if (c.section !== void 0 && typeof c.section !== "string") return false;
      if (c.payload !== void 0) {
        if (!Array.isArray(c.payload)) return false;
        for (const key of c.payload) {
          if (typeof key !== "string" || !key) return false;
        }
      }
      if (c.adjust !== void 0) {
        if (!c.adjust || typeof c.adjust !== "object" || Array.isArray(c.adjust)) return false;
        for (const [key, delta] of Object.entries(c.adjust)) {
          if (!key || typeof delta !== "number" || !Number.isFinite(delta) || delta === 0) return false;
          if (Array.isArray(c.payload) && c.payload.includes(key)) return false;
        }
      }
      if (c.min !== void 0) {
        if (!c.min || typeof c.min !== "object" || Array.isArray(c.min)) return false;
        for (const [key, least] of Object.entries(c.min)) {
          if (typeof least !== "number" || !Number.isFinite(least)) return false;
          if (!c.adjust || !Object.prototype.hasOwnProperty.call(c.adjust, key)) return false;
        }
      }
      if (c.set !== void 0) {
        if (!c.set || typeof c.set !== "object" || Array.isArray(c.set)) return false;
        for (const [key, value] of Object.entries(c.set)) {
          if (!key || typeof value !== "string") return false;
          if (Array.isArray(c.payload) && c.payload.includes(key)) return false;
          if (c.adjust && typeof c.adjust === "object" && key in c.adjust) return false;
        }
      }
      for (const member of ["add", "remove"]) {
        const map = c[member];
        if (map === void 0) continue;
        if (!map || typeof map !== "object" || Array.isArray(map)) return false;
        for (const [key, source] of Object.entries(map)) {
          if (!key || typeof source !== "string" || !source) return false;
          if (Array.isArray(c.payload) && c.payload.includes(key)) return false;
          if (c.adjust && typeof c.adjust === "object" && key in c.adjust) return false;
          if (c.set && typeof c.set === "object" && key in c.set) return false;
          if (member === "remove" && c.add && typeof c.add === "object" && key in c.add) return false;
        }
      }
      if (c.destructive !== void 0 && typeof c.destructive !== "boolean") return false;
    }
  }
  return true;
}

// src/blocks/controlLabels.ts
var FIELD_RE = /\{([a-z][\w-]*)(?:\|([^{}]*))?\}/g;
function labelFields(label) {
  const re = new RegExp(FIELD_RE.source, FIELD_RE.flags);
  const out = [];
  for (let m = re.exec(label); m !== null; m = re.exec(label)) out.push({ key: m[1], fallback: (m[2] ?? "").trim() });
  return out;
}
var tidy = (s) => s.replace(/\s+/g, " ").trim();
function buttonLabel(declared, event) {
  return declared && plainLabel(declared) || event;
}
function plainLabel(label) {
  return tidy(label.replace(FIELD_RE, (_whole, _key, fallback) => fallback ?? ""));
}

// src/blocks/animMachine.ts
function allOperatorArrows(machine) {
  const arrows = [];
  for (const group of machine.groups) {
    for (const t of group.transitions) {
      if (t.trigger !== "operator" || !t.event) continue;
      arrows.push({ groupId: group.id, from: t.from, to: t.to, event: t.event });
    }
  }
  return arrows;
}
function allOperatorEvents(machine) {
  return [...new Set(allOperatorArrows(machine).map((a) => a.event))];
}
function machineControls(machine) {
  const authored = allOperatorEvents(machine);
  const declared = machine.controls ?? [];
  const byEvent = new Map(declared.map((c) => [c.event, c]));
  const events = [
    ...declared.map((c) => c.event).filter((e) => authored.includes(e)),
    ...authored.filter((e) => !byEvent.has(e) && e !== "next")
  ];
  return events.map((event) => {
    const c = byEvent.get(event);
    const declared2 = c?.label ?? event;
    const button = { event, label: buttonLabel(declared2, event) };
    if (labelFields(declared2).length > 0) button.labelTemplate = declared2;
    if (c?.section !== void 0) button.section = c.section;
    if (c?.payload !== void 0) button.payload = c.payload;
    if (c?.adjust !== void 0) button.adjust = c.adjust;
    if (c?.min !== void 0) button.min = c.min;
    if (c?.set !== void 0) button.set = c.set;
    if (c?.add !== void 0) button.add = c.add;
    if (c?.remove !== void 0) button.remove = c.remove;
    if (c?.destructive !== void 0) button.destructive = c.destructive;
    return button;
  });
}

// src/control/controlUpgrades.ts
function answerKeyField(js) {
  const table = parseBehaviourData(js);
  if (table) {
    const quiz = table.recipe === "quiz" || (table.parts ?? []).includes("quiz");
    const key = table.fields?.correctAnswer;
    return quiz && typeof key === "string" ? key : null;
  }
  return /var correctEl = document\.getElementById\('(f\d+)'\);/.exec(js)?.[1] ?? null;
}
var LEDGER = [
  {
    since: "2026-09-22 (4b9f0139)",
    what: "a quiz's Reveal carries the answer key, so a key corrected in the cue is the one that lights",
    apply(machine, js) {
      const controls = machine.controls ?? [];
      const reveal = controls.find((c) => c.event === "judge" && !c.payload?.length);
      if (!reveal) return machine;
      const key = answerKeyField(js);
      if (!key) return machine;
      return { ...machine, controls: controls.map((c) => c === reveal ? { ...c, payload: [key] } : c) };
    }
  }
];
function upgradeControls(machine, js) {
  return LEDGER.reduce((m, upgrade) => upgrade.apply(m, js), machine);
}

// src/model/profile.ts
var PROFILE_VERSION = 1;
function emptyProfile() {
  return { v: PROFILE_VERSION, arrange: {} };
}
function readShowProfile(value) {
  if (!isObject(value)) return { status: "none" };
  const v = value.v;
  if (typeof v !== "number" || !Number.isFinite(v)) return { status: "none" };
  if (v !== PROFILE_VERSION) return { status: "read-only", version: v, raw: value };
  const pinned = readPinned(value.pinnedGraphics);
  const items = readPinnedItems(value.pinnedItems);
  return {
    status: "ok",
    profile: {
      v: PROFILE_VERSION,
      arrange: readArrange(value.arrange),
      ...pinned.length > 0 ? { pinnedGraphics: pinned } : {},
      ...items.length > 0 ? { pinnedItems: items } : {}
    }
  };
}
function readPinnedItems(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const raw of value) {
    if (!isObject(raw)) continue;
    const { kind, id: id2 } = raw;
    if (kind !== "cue" && kind !== "folder" || typeof id2 !== "string" || !id2) continue;
    if (!out.some((p) => p.kind === kind && p.id === id2)) out.push({ kind, id: id2 });
  }
  return out;
}
function readPinned(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const name of value) if (typeof name === "string" && name && !out.includes(name)) out.push(name);
  return out;
}
function readArrange(value) {
  if (!isObject(value)) return {};
  const out = {};
  for (const [graphic, controls] of Object.entries(value)) {
    if (!graphic || !isObject(controls)) continue;
    const kept = {};
    for (const [control, raw] of Object.entries(controls)) {
      if (!control || !isObject(raw)) continue;
      const entry = readArrangeEntry(raw);
      if (Object.keys(entry).length > 0) put(kept, control, entry);
    }
    if (Object.keys(kept).length > 0) put(out, graphic, kept);
  }
  return out;
}
function readArrangeEntry(raw) {
  const entry = {};
  if (typeof raw.order === "number" && Number.isFinite(raw.order)) entry.order = raw.order;
  if (typeof raw.section === "string" && raw.section) entry.section = raw.section;
  if (typeof raw.name === "string" && raw.name) entry.name = raw.name;
  if (raw.hidden === true) entry.hidden = true;
  if (raw.pinned === true) entry.pinned = true;
  return entry;
}
function serializeShowProfile(profile, pool) {
  const read = readShowProfile(profile);
  if (read.status !== "ok") return emptyProfile();
  const pinned = (read.profile.pinnedGraphics ?? []).filter((name) => !pool || pool.includes(name));
  const items = read.profile.pinnedItems ?? [];
  return {
    v: PROFILE_VERSION,
    arrange: orderArrange(read.profile.arrange),
    ...pinned.length > 0 ? { pinnedGraphics: pinned } : {},
    ...items.length > 0 ? { pinnedItems: items } : {}
  };
}
function withPinnedItem(profile, item, pinned) {
  const read = readShowProfile(profile);
  const base = read.status === "ok" ? read.profile : emptyProfile();
  const others = (base.pinnedItems ?? []).filter((p) => !(p.kind === item.kind && p.id === item.id));
  return serializeShowProfile({ ...base, pinnedItems: pinned && item.id ? [...others, { kind: item.kind, id: item.id }] : others });
}
function withPinnedGraphic(profile, graphic, pinned, pool) {
  const read = readShowProfile(profile);
  const base = read.status === "ok" ? read.profile : emptyProfile();
  const others = (base.pinnedGraphics ?? []).filter((name) => name !== graphic);
  const list = pinned && pool.includes(graphic) ? [...others, graphic] : others;
  return serializeShowProfile({ ...base, pinnedGraphics: list }, pool);
}
function orderArrange(arrange) {
  const out = {};
  for (const graphic of Object.keys(arrange).sort()) {
    const controls = arrange[graphic];
    const kept = {};
    for (const control of Object.keys(controls).sort()) put(kept, control, orderEntry(controls[control]));
    put(out, graphic, kept);
  }
  return out;
}
function orderEntry(entry) {
  const out = {};
  if (entry.order !== void 0) out.order = entry.order;
  if (entry.section !== void 0) out.section = entry.section;
  if (entry.name !== void 0) out.name = entry.name;
  if (entry.hidden !== void 0) out.hidden = entry.hidden;
  if (entry.pinned !== void 0) out.pinned = entry.pinned;
  return out;
}
function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function put(map, key, value) {
  Object.defineProperty(map, key, { value, enumerable: true, writable: true, configurable: true });
}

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
function proposeMapping(fields, offered, current2, refuses, holds = () => true) {
  const leaves = offered.map((o) => ({ path: o.path, value: o.sample, text: o.sample }));
  const byLabel = (title) => {
    const want = normalize(title);
    const named = want === "" ? [] : offered.filter((o) => normalize(o.label) === want).map((o) => o.path);
    return [.../* @__PURE__ */ new Set([...named, ...matchTitle(title, leaves)])];
  };
  return fields.map((field) => {
    const base = { fieldId: field.key, label: field.label, current: current2[field.key] ?? null };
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
  const plain3 = (s) => s.toLowerCase().replace(/\s+/g, " ").trim();
  return plain3(label).startsWith(plain3(head)) ? label : `${head} ${label}`;
}
function labelCarriesDelta(button, label) {
  const deltas = Object.values(button.adjust || {});
  if (deltas.length === 0) return false;
  const plain3 = label.replace(/[−–—]/g, "-");
  return deltas.every((delta) => plain3.includes(`${delta > 0 ? "+" : ""}${delta}`));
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
function adjustedValue(current2, delta, min) {
  const read = (value) => {
    const found = /^\s*([+-]?\d*)(?:\.(\d+)|,(\d{1,2})(?!\d))?(?:e([+-]?\d{1,2}))?/i.exec(value);
    const whole = found && found[1] || "";
    const part = found && (found[2] || found[3]) || "";
    const power = Number(found && found[4] || 0);
    const sized = /\d/.test(whole + part) ? (/\d/.test(whole) ? whole : whole + "0") + "." + (part || "0") + "e" + power : "0";
    return { figure: Number(sized), places: Math.max(0, part.length - power) };
  };
  const from = read(current2 === null || current2 === void 0 ? "" : String(current2));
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
function eventButtons(js) {
  const machine = parseAnimData(js)?.machine;
  return machine ? machineControls(upgradeControls(machine, js)) : [];
}
var adjustWords = actionButtons.adjustWords;
var showingTitle = actionButtons.showingTitle;
var illegalEventTitle = actionButtons.illegalEventTitle;

// src/model/controlCue.ts
var HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
var MIDI_TYPES = ["note-on", "note-off", "control", "program", "show"];
var MIDI_SHOW_COMMANDS = ["go", "stop", "resume"];
var MIDI_SHOW_FORMATS = ["lighting", "sound", "all"];
function destinationProblem(d) {
  if (!d.name.trim()) return "Give the destination a name.";
  const host = d.host.trim();
  if (!host) return "Enter the device’s IP address or name.";
  if (/\s/.test(host) || host.includes("/") || host.length > 253) return "Enter only the IP address or name, for example 192.168.1.40.";
  if (!Number.isInteger(d.port) || d.port < 1 || d.port > 65535) return "The port is a whole number from 1 to 65535.";
  return null;
}
var HTTP_MAX_URL = 2048;
var HTTP_MAX_BODY_BYTES = 8192;
function httpControlProblem(control) {
  const url = control.url.trim();
  if (!url) return "Enter the URL the device listens on.";
  if (url.length > HTTP_MAX_URL) return `The URL is longer than ${HTTP_MAX_URL} characters.`;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return "The URL starts with http:// or https://, for example http://192.168.1.50/api/go.";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "The URL starts with http:// or https://.";
  if (parsed.username || parsed.password) return "The URL may not hold a user name or password.";
  if (!parsed.hostname) return "The URL names no device.";
  if (parsed.hostname.startsWith("[")) return "The URL names an IPv6 address. NoaCG Bridge sends HTTP cues over IPv4: use the device’s IPv4 address or name.";
  const body = httpBody(control);
  if (body !== void 0 && new TextEncoder().encode(body).length > HTTP_MAX_BODY_BYTES) return `The body is longer than ${HTTP_MAX_BODY_BYTES} bytes.`;
  return null;
}
function httpBody(control) {
  return control.method !== "GET" && control.body ? control.body : void 0;
}
function emptyMidiControl() {
  return { v: 1, kind: "midi", port: "", type: "note-on", channel: "1", data1: "60", data2: "127" };
}
function emptyMidiShow() {
  return { device: "127", format: "lighting", command: "go", cue: "", list: "" };
}
function midiDataNames(type) {
  if (type === "control") return ["Controller", "Value"];
  return type === "program" ? ["Program", null] : ["Note", "Velocity"];
}
function midiMessage(control) {
  let problem = null;
  const whole = (text2, from, to, what) => {
    const n = /^\d+$/.test(text2.trim()) ? Number(text2) : NaN;
    if (!(n >= from && n <= to)) problem ??= `${what} is a whole number from ${from} to ${to}.`;
    return n;
  };
  const cueNumber = (text2, what) => {
    const t = text2.trim();
    if (t.length > 16 || !/^(\d+(\.\d+)*)?$/.test(t)) problem ??= `${what} is digits and points, for example 12.5.`;
    return t;
  };
  const { type } = control;
  if (type === "show") {
    const show = control.show ?? emptyMidiShow();
    const message = { type, device: whole(show.device, 0, 127, "The device ID"), format: show.format, command: show.command, cue: cueNumber(show.cue, "The cue"), list: cueNumber(show.list, "The cue list") };
    if (message.list && !message.cue) problem ??= "A cue list needs a cue number.";
    return { problem, message };
  }
  const [first, second] = midiDataNames(type);
  const channel2 = whole(control.channel, 1, 16, "The channel");
  const data1 = whole(control.data1, 0, 127, `The ${first.toLowerCase()}`);
  if (type === "program") return { problem, message: { type, channel: channel2, data1 } };
  const data2 = whole(control.data2, type === "note-on" ? 1 : 0, 127, `The ${second.toLowerCase()}`);
  return { problem, message: { type, channel: channel2, data1, data2 } };
}
var COMPANION_ADDRESS = "127.0.0.1:8000";
function companionAddressProblem(address) {
  const match2 = /^[a-z0-9.-]{1,253}(?::(\d{1,5}))?$/i.exec(address.trim());
  if (match2 && Number(match2[1] ?? 0) <= 65535) return null;
  return "Companion’s address is an IP address or name with its port, for example 192.168.1.20:8000.";
}
function oscMessageProblem(control) {
  const address = control.address.trim();
  if (!address.startsWith("/")) return "The OSC address starts with /.";
  if (!/^\/[\x21-\x7e]*$/.test(address)) return "The OSC address has no spaces or special characters.";
  if (/[#*,?[\]{}]/.test(address)) return "The OSC address may not contain # * , ? [ ] { }.";
  if (control.args.length > 16) return "An OSC message carries at most 16 arguments.";
  const padded = (bytes) => (Math.floor(bytes / 4) + 1) * 4;
  const utf8 = (text2) => new TextEncoder().encode(text2).length;
  let size = padded(utf8(address)) + padded(1 + control.args.length);
  for (const [i, arg] of control.args.entries()) {
    const where = `Argument ${i + 1}`;
    if (arg.type === "s") {
      if (arg.value.includes("\0")) return `${where} contains a NUL character.`;
      size += padded(utf8(arg.value));
      continue;
    }
    const text2 = arg.value.trim();
    const n = Number(text2);
    if (arg.type === "i" && (!/^[+-]?\d+$/.test(text2) || !Number.isSafeInteger(n) || n < -2147483648 || n > 2147483647)) return `${where} is not a whole number from -2147483648 to 2147483647.`;
    if (arg.type === "f" && (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text2) || !Number.isFinite(n) || !Number.isFinite(Math.fround(n)))) return `${where} is not a decimal number.`;
    size += 4;
  }
  if (size > 1024) return `The OSC message is ${size} bytes; at most 1024 are sent.`;
  return null;
}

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
function deliveredDuration(value) {
  return typeof value === "number" ? cleanAfter(value) : null;
}
var DURATION_RULE = `\`duration\` must be a number of seconds from ${AFTER_MIN_S} to ${AFTER_MAX_S}.`;
function outAfter(duration) {
  return { after: duration, then: "out" };
}

// src/control/cueAuto.ts
var WARN_MS = FINAL_S * 1e3;

// src/model/decodeText.ts
var CUT_FILE = "That file ends in the middle of a letter. Save it again as CSV UTF-8.";
function strict(encoding, bytes) {
  const decoder = new TextDecoder(encoding, { fatal: true });
  const text2 = decoder.decode(bytes, { stream: true });
  try {
    decoder.decode();
    return text2;
  } catch {
    return null;
  }
}
function loose(encoding, bytes) {
  const decoder = new TextDecoder(encoding);
  const text2 = decoder.decode(bytes, { stream: true });
  return decoder.decode() === "" ? text2 : null;
}
var count2 = (text2, letters) => text2.match(letters)?.length ?? 0;
function decodeText(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const mark = bytes[0] === 255 && bytes[1] === 254 ? "utf-16le" : bytes[0] === 254 && bytes[1] === 255 ? "utf-16be" : bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191 ? "utf-8" : null;
  const encoding = mark ?? "utf-8";
  try {
    return strict(encoding, bytes);
  } catch {
    if (!mark) {
      const text2 = new TextDecoder(encoding).decode(bytes, { stream: true });
      if (count2(text2, /\uFFFD/g) > count2(text2, /[\u0080-\uFFFC\u{10000}-\u{10FFFF}]/gu)) return new TextDecoder("windows-1252").decode(bytes);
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
function parseSheetLink(text2) {
  const notSheet = { error: "That is not a Google Sheets link. In the Sheet, use Share, then Copy link." };
  let url;
  try {
    url = new URL(text2.trim());
  } catch {
    return notSheet;
  }
  if (url.hostname !== "docs.google.com") return notSheet;
  const path = url.pathname.replace(/^\/spreadsheets\/u\/\d+\//, "/spreadsheets/");
  const published = /^\/spreadsheets\/d\/e\/([A-Za-z0-9_-]{10,})\//.exec(path + "/");
  const shared2 = /^\/spreadsheets\/d\/([A-Za-z0-9_-]{10,})(?:\/|$)/.exec(path);
  const id2 = published?.[1] ?? (shared2 && shared2[1] !== "e" ? shared2[1] : null);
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
  let text2;
  try {
    response = await fetcher(sheetCsvUrl(link), { signal });
    text2 = await response.text();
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
  if (/^\s*<(!doctype|html)/i.test(text2)) return { ok: false, error: "can’t read it (not shared)", fix: NOT_SHARED };
  return withoutErrors(parseDelimited(text2, ","), "sheet");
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
    const matching2 = filled.filter((r) => names.has(word(r[0]))).length;
    if (matching2 > (headed ? 0 : 1) || matching2 * 2 > filled.length) return "values";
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
  const text2 = (row, col) => (rows[row]?.[col] ?? "").trim();
  const blank = rows.map((cells) => isBlank(cells.slice(0, end)));
  const nothingIn = (row) => blank[row] ?? true;
  const out = [];
  for (const [key, by] of failed) {
    const [row, col] = key.split(":").map(Number);
    if (row <= by.row || col >= end) continue;
    if (nothingIn(row)) {
      if (labelled ? by.col > 0 || !nothingIn(by.row) : !failed.has(`${row}:0`)) continue;
    } else if (labelled && (col === 0 || text2(row, 0).startsWith("#") || text2(row + 1, 0) === "" && text2(row + 1, 1) !== "")) continue;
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
  const held2 = [];
  const problems = [];
  const unread = [];
  for (const [key, [cell, again]] of at) {
    const by = lost.get(`${cell.row}:${cell.col}`);
    if (again || by) {
      held2.push(`values.${key}`);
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
  return { leaves, labels, preview, problems, held: held2, byFieldId: false };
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
  const held2 = [];
  for (const [key, { rows: at2, value, label, lost: cell }] of seen) {
    if (at2.length > 1) {
      problems.push(`${key} is on rows ${at2.join(" and ")}, so it keeps its value`);
      held2.push(`values.${key}`);
      continue;
    }
    if (cell) {
      unread.push({ row: at2[0] - 1, col: valueAt, by: cell });
      held2.push(`values.${key}`);
      continue;
    }
    leaves[`values.${key}`] = value;
    labels[`values.${key}`] = label;
  }
  if (unread.length > 0) problems.push(`No value in ${cellNames(failedRanges(unread))}, so ${unread.length === 1 ? "its field keeps what it has" : "their fields keep what they have"}`);
  const preview = Object.keys(leaves).map((leaf) => ({ text: `${labels[leaf]}: ${leaves[leaf]}` }));
  return { leaves, labels, preview, problems, held: held2, byFieldId: template };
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
function parseCsvFile(text2, name = "") {
  const src = text2.charCodeAt(0) === 65279 ? text2.slice(1) : text2;
  return parseDelimited(src, /\.tsv$/i.test(name) && src.includes("	") ? "	" : detectSeparator(src));
}
var readCsvFile = (text2, name) => withoutErrors(parseCsvFile(text2, name));
var ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function xmlText(raw) {
  return raw.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (m, e) => e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e] ?? m
  ).replace(/_x([0-9a-f]{4})_/gi, (_m, h) => String.fromCharCode(parseInt(h, 16))).replace(/\r\n?/g, "\n");
}
var attrs = (text2) => {
  const out = {};
  for (const m of text2.matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)) out[/:id$/.test(m[1]) ? "r:id" : m[1]] = m[2];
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
async function openXlsx(bytes) {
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
  return { zip, date1904, listed };
}
async function parseXlsx(bytes, sheet) {
  const book = await openXlsx(bytes);
  if (!("zip" in book)) return book;
  const { zip, date1904, listed } = book;
  if (sheet === void 0) return parseSheet(zip, listed[0]?.rel?.Target, true, date1904);
  const cells = listed.filter((s) => !/\/(chart|dialog)sheet$/i.test(s.rel?.Type ?? ""));
  const visible = cells.filter((s) => !s.hidden);
  const chosen = sheet === null ? visible[0] ?? cells[0] : cells.find((s) => s.name === sheet);
  const sheets = visible.map((s) => s.name);
  if (!chosen) return sheet === null ? NOT_A_WORKBOOK : { ...sheetGone(sheet), workbook: { sheets, sheet } };
  return { ...await parseSheet(zip, chosen.rel?.Target, listed.length === 1, date1904), workbook: { sheets, sheet: chosen.name } };
}
async function parseWorkbook(bytes) {
  const book = await openXlsx(bytes);
  if (!("zip" in book)) return book;
  const sheets = [];
  for (const { name, hidden, rel } of book.listed) {
    if (/\/(chart|dialog)sheet$/i.test(rel?.Type ?? "")) continue;
    const read = await parseSheet(book.zip, rel?.Target, book.listed.length === 1, book.date1904);
    if (!read.ok) return read;
    sheets.push({ name, hidden, rows: read.rows, noValue: read.noValue ?? [] });
  }
  return { ok: true, sheets };
}
async function parseSheet(zip, target, only, date1904) {
  const part = async (path) => await zip.file(path)?.async("string") ?? null;
  const usual = "xl/worksheets/sheet1.xml";
  const sheetPath2 = target ? target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}` : only ? usual : "";
  const sheetFile = zip.file(sheetPath2) ?? (only ? zip.file(usual) : null);
  if (!sheetFile) return NOT_A_WORKBOOK;
  const sheet = await sheetFile.async("string");
  if (sheet.length > XLSX_MAX_CHARS) return TOO_LARGE;
  const shared2 = [...(await part("xl/sharedStrings.xml") ?? "").matchAll(/<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/g)].map((m) => runs(m[1]));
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
      let text2;
      if (a.t === "inlineStr") text2 = runs(/<(?:\w+:)?is\b[^>]*>([\s\S]*?)<\/(?:\w+:)?is>/.exec(inner)?.[1] ?? "");
      else if (!v?.trim()) text2 = v ?? "";
      else if (a.t === "s") text2 = shared2[Number(v)] ?? "";
      else if (a.t === "b") text2 = v.trim() === "1" ? "TRUE" : "FALSE";
      else if (a.t === "str") text2 = xmlText(v);
      else {
        const n = Number(v);
        const f = formats[Number(a.s ?? 0)];
        text2 = !Number.isFinite(n) ? xmlText(v) : f?.percent ? `${plain(n * 100)}%` : f && (f.date || f.time) && n >= 0 ? serialText(n, f, date1904) : plain(n);
      }
      if (text2.trim() === "") {
        if (a.t === "str") blanks.push({ row: at, col });
        continue;
      }
      if (!filled.has(at)) filled.set(at, /* @__PURE__ */ new Map());
      filled.get(at).set(col, text2);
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
var norm = (text2) => text2.trim().replace(/\s+/g, " ").toLowerCase();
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
    const text2 = format === "csv" ? decodeText(bytes) : "";
    if (text2 === null) return { ok: false, error: CUT_FILE };
    const read = format === "csv" ? readCsvFile(text2, file.name) : await parseXlsx(bytes, sheet);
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
var xml = (text2) => text2.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/_(?=x[0-9a-f]{4}_)/gi, "_x005F_").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
var columnName = (at) => (at >= 26 ? columnName(Math.floor(at / 26) - 1) : "") + String.fromCharCode(65 + at % 26);
var isWholeNumber = (text2) => /^-?\d{1,15}$/.test(text2) && String(Number(text2)) === text2;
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
    const text2 = offered.find((o) => o.path === m.path).sample;
    const value = fieldValue(byKey.get(m.fieldId), text2);
    const field = { field: m.fieldId, label: m.label, leaf: m.path.slice(PREFIX.length) };
    if (value !== null) return [{ ...field, value }];
    const options = byKey.get(m.fieldId).options?.map((o) => o.value);
    return [{ ...field, value, problem: `it cannot hold "${text2}"${options ? `; it takes ${options.join(", ")}` : ""}` }];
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
  const shared2 = matched.find((c) => c.fields.length > 1);
  if (shared2) return { ok: false, error: `This graphic has ${shared2.fields.length} fields named ${shared2.fields[0].label}, so a column cannot fill just one. Rename them first.` };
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

// src/control/bookFile.ts
var STYLE = { text: 1, wrap: 2, head: 3, number: 4, off: 5, title: 6, line: 7 };
var STYLES = `${HEAD}<styleSheet xmlns="${NS}/spreadsheetml/2006/main"><fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><sz val="9"/><color rgb="FF9AA0A6"/><name val="Calibri"/></font><font><b/><sz val="16"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE3EEE8"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF1F2F4"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFDADCE0"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="8">${[
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
  '<xf numFmtId="49" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>',
  '<xf numFmtId="49" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>',
  '<xf numFmtId="49" fontId="1" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>',
  // "Fill" cuts the number at the column's edge instead of letting it run into the next one.
  '<xf numFmtId="49" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="fill" vertical="top"/></xf>',
  '<xf numFmtId="49" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>',
  '<xf numFmtId="49" fontId="3" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>',
  '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>'
].join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
var attr = (text2) => xml(text2).replace(/"/g, "&quot;").replace(/\n/g, "_x000a_");
var menuList = (menu) => {
  const list = menu?.join(",") ?? "";
  return menu?.length && list.length <= 255 && !menu.some((m) => /[,"\n]/.test(m) || m !== m.trim() || m === "") ? list : null;
};
async function bookFile(sheets) {
  const JSZip = (await import("jszip")).default;
  const zip = new JSZip();
  const shared2 = /* @__PURE__ */ new Map();
  let uses = 0;
  const cell = (row, col2, text2, style) => {
    const name = `${columnName(col2)}${row + 1}`;
    if (text2 === "") return `<c r="${name}" s="${style}"/>`;
    if (!shared2.has(text2)) shared2.set(text2, shared2.size);
    uses += 1;
    return `<c r="${name}" s="${style}" t="s"><v>${shared2.get(text2)}</v></c>`;
  };
  const line = (row, cells) => `<row r="${row + 1}">${cells}</row>`;
  const col = (at, width, style) => `<col min="${at + 1}" max="${at + 1}" width="${width}" style="${style}" customWidth="1"/>`;
  const overrides = [];
  let tables = 0;
  sheets.forEach((sheet, i) => {
    const part = `sheet${i + 1}.xml`;
    overrides.push(`<Override PartName="/xl/worksheets/${part}" ContentType="${TYPE}.worksheet+xml"/>`);
    const open = `${HEAD}<worksheet xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${NS}/officeDocument/2006/relationships">`;
    if (sheet.kind === "text") {
      zip.file(`xl/worksheets/${part}`, `${open}<cols>${col(0, 90, STYLE.line)}</cols><sheetData>${sheet.lines.map((text2, r) => line(r, cell(r, 0, text2, r === 0 ? STYLE.title : STYLE.line))).join("")}</sheetData></worksheet>`);
      return;
    }
    if (sheet.kind === "grid") {
      const { rows: rows2 } = sheet;
      const widths = Array.from({ length: Math.max(1, ...rows2.map((r) => r.length)) }, (_, at) => Math.min(60, Math.max(12, ...rows2.map((r) => (r[at] ?? "").length + 2))));
      zip.file(`xl/worksheets/${part}`, `${open}<cols>${widths.map((width, at) => col(at, width, STYLE.text)).join("")}</cols><sheetData>${rows2.map((cells, r) => line(r, cells.map((c, at) => cell(r, at, c, r === 0 ? STYLE.head : STYLE.text)).join(""))).join("")}</sheetData></worksheet>`);
      return;
    }
    if (sheet.kind === "hidden") {
      const width = Math.max(1, ...sheet.rows.map((r) => r.length));
      zip.file(`xl/worksheets/${part}`, `${open}<cols>${Array.from({ length: width }, (_, at) => col(at, 20, STYLE.text)).join("")}</cols><sheetData>${sheet.rows.map((cells, r) => line(r, cells.map((c, at) => c === "" ? "" : cell(r, at, c, STYLE.text)).join(""))).join("")}</sheetData></worksheet>`);
      return;
    }
    tables += 1;
    const { columns, rows } = sheet;
    const styleOf = (at) => columns[at].grey ? STYLE.number : columns[at].wrap ? STYLE.wrap : STYLE.text;
    const range = `A1:${columnName(columns.length - 1)}${rows.length + 1}`;
    const menus = columns.flatMap((c, at) => {
      const list = menuList(c.menu);
      const letter = columnName(at);
      return list === null ? [] : [`<dataValidation type="list" allowBlank="1" showErrorMessage="0" sqref="${letter}2:${letter}${rows.length + 1}"><formula1>"${xml(list)}"</formula1></dataValidation>`];
    });
    zip.file(
      `xl/worksheets/${part}`,
      `${open}<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews><cols>${columns.map((c, at) => col(at, c.width, styleOf(at))).join("")}</cols><sheetData>${line(0, columns.map((c, at) => cell(0, at, c.heading, STYLE.head)).join(""))}${rows.map((cells, r) => line(r + 1, cells.map((c, at) => cell(r + 1, at, c, sheet.off.has(`${r}:${at}`) ? STYLE.off : styleOf(at))).join(""))).join("")}</sheetData>` + (menus.length ? `<dataValidations count="${menus.length}">${menus.join("")}</dataValidations>` : "") + `<ignoredErrors><ignoredError sqref="A1:${columnName(columns.length - 1)}1048576" twoDigitTextYear="1" numberStoredAsText="1"/></ignoredErrors><tableParts count="1"><tablePart r:id="rId1"/></tableParts></worksheet>`
    );
    zip.file(`xl/worksheets/_rels/${part}.rels`, `${HEAD}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${NS}/officeDocument/2006/relationships/table" Target="../tables/table${tables}.xml"/></Relationships>`);
    zip.file(
      `xl/tables/table${tables}.xml`,
      `${HEAD}<table xmlns="${NS}/spreadsheetml/2006/main" id="${tables}" name="Cues${tables}" displayName="Cues${tables}" ref="${range}" totalsRowShown="0"><autoFilter ref="${range}"/><tableColumns count="${columns.length}">${columns.map((c, at) => `<tableColumn id="${at + 1}" name="${attr(c.heading)}"/>`).join("")}</tableColumns><tableStyleInfo showFirstColumn="0" showLastColumn="0" showRowStripes="0" showColumnStripes="0"/></table>`
    );
    overrides.push(`<Override PartName="/xl/tables/table${tables}.xml" ContentType="${TYPE}.table+xml"/>`);
  });
  zip.file("xl/sharedStrings.xml", `${HEAD}<sst xmlns="${NS}/spreadsheetml/2006/main" count="${uses}" uniqueCount="${shared2.size}">${[...shared2.keys()].map((text2) => `<si><t xml:space="preserve">${xml(text2)}</t></si>`).join("")}</sst>`);
  zip.file("xl/styles.xml", STYLES);
  zip.file(
    "[Content_Types].xml",
    `${HEAD}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/>${overrides.join("")}<Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="${TYPE}.sharedStrings+xml"/></Types>`
  );
  zip.file("_rels/.rels", `${HEAD}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${NS}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  const first = Math.max(0, sheets.findIndex((s) => s.kind === "table"));
  zip.file(
    "xl/workbook.xml",
    `${HEAD}<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${NS}/officeDocument/2006/relationships"><bookViews><workbookView activeTab="${first}"/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${attr(s.name)}" sheetId="${i + 1}"${s.kind === "hidden" ? ' state="hidden"' : ""} r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`
  );
  zip.file(
    "xl/_rels/workbook.xml.rels",
    `${HEAD}<Relationships xmlns="${NS}/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${NS}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${NS}/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId${sheets.length + 2}" Type="${NS}/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`
  );
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

// src/control/cellWords.ts
var NAME = "";
function asCell(text2) {
  const kept = text2.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "");
  return kept.trim() === "" ? "" : kept;
}
function wordOf(d, value) {
  if (d.kind === "toggle") return value === "1" || value === "true" ? "yes" : value === "0" || value === "false" || value === "" ? "no" : asCell(value);
  if (d.kind === "select") {
    const option = d.options?.find((o) => o.value === value);
    const label = option ? asCell(option.label) : "";
    if (label && d.options.every((o) => o === option || norm(o.label) !== norm(label) && norm(o.value) !== norm(label))) return label;
  }
  return asCell(value);
}
function valueOf(d, word) {
  if (d.key === NAME) return word.replace(/\s*\n\s*/g, " ").trim() || void 0;
  if (d.kind === "toggle" && /^(yes|no)$/i.test(word.trim())) return /^y/i.test(word.trim()) ? "1" : "0";
  return cellValue(d, d.kind === "text" || d.kind === "lines" ? word : word.trim(), []);
}
function same(d, a, b) {
  if (a === b) return true;
  const value = valueOf(d, a);
  return value !== null && value !== void 0 && value === valueOf(d, b);
}
function oneEach(names, taken, cut) {
  const used = new Set(taken.map((t) => t.toLowerCase()));
  const often = (name) => names.filter((n) => n.toLowerCase() === name.toLowerCase()).length > 1 || used.has(name.toLowerCase());
  const plain3 = names.map((name) => !often(name));
  names.forEach((name, i) => plain3[i] && used.add(name.toLowerCase()));
  return names.map((name, i) => {
    if (plain3[i]) return name;
    for (let n = 1; ; n += 1) {
      const numbered = cut(name, ` ${n}`);
      if (used.has(numbered.toLowerCase())) continue;
      used.add(numbered.toLowerCase());
      return numbered;
    }
  });
}
function tabNamesOf(names, taken) {
  const clean = names.map((name) => asCell(name).replace(/[[\]:*?/\\]+/g, " ").replace(/\s+/g, " ").replace(/^[' ]+|[' ]+$/g, "").slice(0, 31).replace(/[' ]+$/, "") || "Graphic");
  return oneEach(clean, taken, (name, end) => name.slice(0, 31 - end.length).trimEnd() + end);
}

// raw:/home/user/show/src/assets/OFL.txt
var OFL_default = 'NoaCG Studio bundles seventeen fonts. Each is licensed under the SIL Open Font\nLicense, Version 1.1, reproduced in full below. The copyright notice for every\nbundled font follows; the licence text after them applies to all seventeen.\n\nCopyright 2020 The Inter Project Authors (https://github.com/rsms/inter)\nCopyright 2020 The Space Grotesk Project Authors (https://github.com/floriankarsten/space-grotesk)\nCopyright 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono)\nCopyright 2018 The Manrope Project Authors (https://github.com/sharanda/manrope)\nCopyright 2020 The Archivo Project Authors (https://github.com/Omnibus-Type/Archivo)\nCopyright 2016 The Oswald Project Authors (https://github.com/googlefonts/OswaldFont)\nCopyright © 2010 by Dharma Type.\nCopyright 2017 The Playfair Display Project Authors (https://github.com/clauseggers/Playfair-Display), with Reserved Font Name "Playfair Display"\nCopyright 2014 The Source Serif 4 Project Authors (https://github.com/adobe-fonts/source-serif)\nCopyright © 2017 IBM Corp. with Reserved Font Name "Plex"\nCopyright 2020 The Libre Franklin Project Authors (https://github.com/googlefonts/Libre-Franklin)\nCopyright 2019 The Sora Project Authors (https://github.com/sora-xor/sora-font)\nCopyright 2021 The Outfit Project Authors (https://github.com/Outfitio/Outfit-Fonts)\nCopyright 2020 The Anton Project Authors (https://github.com/googlefonts/AntonFont.git)\nCopyright 2019 The Big Shoulders Project Authors (https://github.com/xotypeco/big_shoulders)\nCopyright 2020 The Saira Project Authors (https://github.com/Omnibus-Type/Saira)\nCopyright 2014 The DM Sans Project Authors (https://github.com/googlefonts/dm-fonts)\n\nOf these, "Playfair Display" and "Plex" are declared Reserved Font Names by\ntheir copyright holders; NoaCG ships the fonts unmodified under their original\nnames, which the OFL permits. None of the other bundled fonts declares one.\n\nThis Font Software is licensed under the SIL Open Font License, Version 1.1.\nThis license is copied below, and is also available with a FAQ at:\nhttps://scripts.sil.org/OFL\n\n\n-----------------------------------------------------------\nSIL OPEN FONT LICENSE Version 1.1 - 26 February 2007\n-----------------------------------------------------------\n\nPREAMBLE\nThe goals of the Open Font License (OFL) are to stimulate worldwide\ndevelopment of collaborative font projects, to support the font creation\nefforts of academic and linguistic communities, and to provide a free and\nopen framework in which fonts may be shared and improved in partnership\nwith others.\n\nThe OFL allows the licensed fonts to be used, studied, modified and\nredistributed freely as long as they are not sold by themselves. The\nfonts, including any derivative works, can be bundled, embedded, \nredistributed and/or sold with any software provided that any reserved\nnames are not used by derivative works. The fonts and derivatives,\nhowever, cannot be released under any other type of license. The\nrequirement for fonts to remain under this license does not apply\nto any document created using the fonts or their derivatives.\n\nDEFINITIONS\n"Font Software" refers to the set of files released by the Copyright\nHolder(s) under this license and clearly marked as such. This may\ninclude source files, build scripts and documentation.\n\n"Reserved Font Name" refers to any names specified as such after the\ncopyright statement(s).\n\n"Original Version" refers to the collection of Font Software components as\ndistributed by the Copyright Holder(s).\n\n"Modified Version" refers to any derivative made by adding to, deleting,\nor substituting -- in part or in whole -- any of the components of the\nOriginal Version, by changing formats or by porting the Font Software to a\nnew environment.\n\n"Author" refers to any designer, engineer, programmer, technical\nwriter or other person who contributed to the Font Software.\n\nPERMISSION & CONDITIONS\nPermission is hereby granted, free of charge, to any person obtaining\na copy of the Font Software, to use, study, copy, merge, embed, modify,\nredistribute, and sell modified and unmodified copies of the Font\nSoftware, subject to the following conditions:\n\n1) Neither the Font Software nor any of its individual components,\nin Original or Modified Versions, may be sold by itself.\n\n2) Original or Modified Versions of the Font Software may be bundled,\nredistributed and/or sold with any software, provided that each copy\ncontains the above copyright notice and this license. These can be\nincluded either as stand-alone text files, human-readable headers or\nin the appropriate machine-readable metadata fields within text or\nbinary files as long as those fields can be easily viewed by the user.\n\n3) No Modified Version of the Font Software may use the Reserved Font\nName(s) unless explicit written permission is granted by the corresponding\nCopyright Holder. This restriction only applies to the primary font name as\npresented to the users.\n\n4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font\nSoftware shall not be used to promote, endorse or advertise any\nModified Version, except to acknowledge the contribution(s) of the\nCopyright Holder(s) and the Author(s) or with their explicit written\npermission.\n\n5) The Font Software, modified or unmodified, in part or in whole,\nmust be distributed entirely under this license, and must not be\ndistributed under any other license. The requirement for fonts to\nremain under this license does not apply to any document created\nusing the Font Software.\n\nTERMINATION\nThis license becomes null and void if any of the above conditions are\nnot met.\n\nDISCLAIMER\nTHE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,\nEXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF\nMERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT\nOF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE\nCOPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,\nINCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL\nDAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING\nFROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM\nOTHER DEALINGS IN THE FONT SOFTWARE.\n';

// src/model/fonts.ts
var FONT_LICENSE_NOTE = licenseNoteWith(`Fonts you imported yourself are NOT covered by any of this and are governed by their own
licences — make sure you have the right to embed and distribute them before sharing a
package that contains one.`);
function licenseNoteWith(importedParagraph) {
  return `# Font licenses

The fonts under fonts/ that came from this builder's bundled set are licensed under the
SIL Open Font License, Version 1.1. They may be bundled, embedded, redistributed and used
commercially, but not sold on their own. The complete licence and the copyright notice for
every bundled font follow.

${importedParagraph}

----------------------------------------------------------------------

${OFL_default}`;
}

// src/model/accountScope.ts
var LIBRARY_ACCOUNT_KEY = "spx-gfx-account";
var current = readStoredAccount();
function readStoredAccount() {
  try {
    const value = localStorage.getItem(LIBRARY_ACCOUNT_KEY);
    return value ? value : null;
  } catch {
    return null;
  }
}
function libraryAccount() {
  return current;
}
function accountKey(key, account = libraryAccount()) {
  return account ? `${key}@${account}` : key;
}

// src/model/projectFormat.ts
var PROJECT_FORMAT_PRESETS = [
  {
    id: "landscape-1080p",
    aspectId: "16:9",
    width: 1920,
    height: 1080,
    label: "1080p (1920×1080)",
    capabilities: { packages: true, hostedMedia: "standard" }
  },
  {
    id: "landscape-2160p",
    aspectId: "16:9",
    width: 3840,
    height: 2160,
    label: "4K UHD (3840×2160)",
    capabilities: { packages: true, hostedMedia: "tier-dependent" }
  },
  {
    id: "landscape-720p",
    aspectId: "16:9",
    width: 1280,
    height: 720,
    label: "720p (1280×720)",
    capabilities: { packages: true, hostedMedia: "standard" }
  },
  {
    id: "vertical-1080p",
    aspectId: "9:16",
    width: 1080,
    height: 1920,
    label: "Vertical (1080×1920)",
    capabilities: { packages: true, hostedMedia: "standard" }
  },
  {
    id: "vertical-720p",
    aspectId: "9:16",
    width: 720,
    height: 1280,
    label: "Vertical (720×1280)",
    capabilities: { packages: true, hostedMedia: "standard" }
  },
  {
    id: "square-1080p",
    aspectId: "1:1",
    width: 1080,
    height: 1080,
    label: "Square (1080×1080)",
    capabilities: { packages: true, hostedMedia: "standard" }
  }
];
var ASPECTS = [
  {
    id: "16:9",
    label: "16:9 Landscape",
    resolutions: PROJECT_FORMAT_PRESETS.filter((preset) => preset.aspectId === "16:9")
  },
  {
    id: "9:16",
    label: "9:16 Vertical",
    resolutions: PROJECT_FORMAT_PRESETS.filter((preset) => preset.aspectId === "9:16")
  },
  {
    id: "1:1",
    label: "1:1 Square",
    resolutions: PROJECT_FORMAT_PRESETS.filter((preset) => preset.aspectId === "1:1")
  }
];
function canonicalResolution(preset) {
  return { width: preset.width, height: preset.height, label: preset.label };
}
var RESOLUTIONS = ASPECTS[0].resolutions.map(canonicalResolution);
var DEFAULT_GRAPHICS_FORMAT = {
  aspectId: "16:9",
  resolutionId: "landscape-1080p",
  fps: 25
};
var DEFAULT_VIDEO_FORMAT = {
  aspectId: "16:9",
  resolutionId: "landscape-1080p",
  fps: 30
};
var DEFAULT_GRAPHICS_RESOLUTION = canonicalResolution(
  PROJECT_FORMAT_PRESETS.find((preset) => preset.id === DEFAULT_GRAPHICS_FORMAT.resolutionId)
);
var DEFAULT_VIDEO_RESOLUTION = canonicalResolution(
  PROJECT_FORMAT_PRESETS.find((preset) => preset.id === DEFAULT_VIDEO_FORMAT.resolutionId)
);

// src/model/id.ts
function uuid() {
  const c = typeof crypto !== "undefined" ? crypto : void 0;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = b[6] & 15 | 64;
  b[8] = b[8] & 63 | 128;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0"));
  return `${h[0]}${h[1]}${h[2]}${h[3]}-${h[4]}${h[5]}-${h[6]}${h[7]}-${h[8]}${h[9]}-${h[10]}${h[11]}${h[12]}${h[13]}${h[14]}${h[15]}`;
}

// src/model/heldRecords.ts
var roundTrip = (value) => {
  const text2 = JSON.stringify(value);
  return text2 === void 0 ? void 0 : JSON.parse(text2);
};
var absent = (value) => value === void 0 || typeof value === "function" || typeof value === "symbol";
var scalar = (value) => typeof value === "number" ? Number.isFinite(value) ? value + 0 : null : value;
var plain2 = (value) => {
  const proto = Object.getPrototypeOf(value);
  return (proto === Object.prototype || proto === null) && typeof value.toJSON !== "function";
};
function copy(value) {
  if (typeof value !== "object" || value === null) return scalar(value);
  if (Array.isArray(value)) {
    const out2 = new Array(value.length);
    for (let i = 0; i < value.length; i++) out2[i] = absent(value[i]) ? null : copy(value[i]);
    return out2;
  }
  if (!plain2(value)) return roundTrip(value);
  const out = {};
  for (const key of Object.keys(value)) {
    const member = copy(value[key]);
    if (absent(member)) continue;
    if (key === "__proto__") Object.defineProperty(out, key, { value: member, writable: true, enumerable: true, configurable: true });
    else out[key] = member;
  }
  return out;
}
function sameStored(value, held2) {
  const own = scalar(value);
  if (own === held2) return true;
  if (typeof own !== "object" || own === null) return false;
  if (!Array.isArray(own) && !plain2(own)) return sameStored(roundTrip(own), held2);
  if (typeof held2 !== "object" || held2 === null) return false;
  if (Array.isArray(own)) {
    if (!Array.isArray(held2) || own.length !== held2.length) return false;
    for (let i = 0; i < own.length; i++) if (!sameStored(absent(own[i]) ? null : own[i], held2[i])) return false;
    return true;
  }
  if (Array.isArray(held2)) return false;
  const keys = Object.keys(held2);
  let at = 0;
  for (const key of Object.keys(own)) {
    const member = own[key];
    if (absent(member)) continue;
    if (keys[at++] !== key || !sameStored(member, held2[key])) return false;
  }
  return at === keys.length;
}
var HeldList = class {
  records;
  constructor(records) {
    this.records = records;
  }
};
var recordKeys = /* @__PURE__ */ new Set();
function storeByRecord(key, on) {
  if (on) recordKeys.add(key);
  else recordKeys.delete(key);
}
var idOf = (value) => {
  const id2 = typeof value === "object" && value !== null ? value.id : void 0;
  return typeof id2 === "string" ? id2 : void 0;
};
function sharedCopy(value, held2) {
  const own = scalar(value);
  if (own === held2) return held2;
  if (typeof own !== "object" || own === null) return own;
  if (typeof held2 !== "object" || held2 === null) return copy(own);
  if (Array.isArray(own)) {
    if (!Array.isArray(held2)) return copy(own);
    let byId;
    let same3 = own.length === held2.length;
    const out2 = new Array(own.length);
    for (let i = 0; i < own.length; i++) {
      const id2 = idOf(own[i]);
      let match2 = held2[i];
      if (id2 !== void 0 && idOf(match2) !== id2) {
        byId ??= new Map(held2.flatMap((member) => {
          const key = idOf(member);
          return key === void 0 ? [] : [[key, member]];
        }));
        match2 = byId.get(id2);
      }
      out2[i] = absent(own[i]) ? null : sharedCopy(own[i], match2);
      if (out2[i] !== held2[i]) same3 = false;
    }
    return same3 ? held2 : out2;
  }
  if (Array.isArray(held2)) return copy(own);
  if (!plain2(own)) return sharedCopy(roundTrip(own), held2);
  const out = {};
  const keys = Object.keys(held2);
  let at = 0, same2 = true;
  for (const key of Object.keys(own)) {
    const raw = own[key];
    if (absent(raw)) continue;
    const before = Object.prototype.hasOwnProperty.call(held2, key) ? held2[key] : void 0;
    const member = sharedCopy(raw, before);
    if (absent(member)) continue;
    if (keys[at++] !== key || member !== before) same2 = false;
    if (key === "__proto__") Object.defineProperty(out, key, { value: member, writable: true, enumerable: true, configurable: true });
    else out[key] = member;
  }
  return same2 && at === keys.length ? held2 : out;
}
var held = /* @__PURE__ */ new Map();
function matching(entries, text2) {
  const entry = entries.find((e) => e.text === text2);
  if (entry) entry.text = text2;
  return entry;
}
function shareList(value, bases) {
  const given = value instanceof HeldList ? value : null, own = value instanceof HeldList ? value.records : value;
  const byId = [];
  const find = (at, i, id2) => idOf(bases[at].records[i]) === id2 ? bases[at].records[i] : (byId[at] ??= new Map(bases[at].records.map((record) => [idOf(record), record]))).get(id2);
  const records = own.map((record, i) => {
    let nearest;
    const id2 = idOf(record);
    for (let at = 0; at < bases.length; at++) {
      const before = find(at, i, id2);
      if (before === void 0) continue;
      if (sameStored(record, before)) return before;
      nearest ??= before;
    }
    return given ? record : sharedCopy(record, nearest);
  });
  const is = (list) => list.records.length === records.length && list.records.every((record, i) => record === records[i]);
  return bases.find(is) ?? (given && is(given) ? given : new HeldList(records));
}
function heldRecordsOf(key, value) {
  if (typeof value !== "string") return value.records;
  const entry = matching(held.get(key) ?? [], value);
  const list = entry ? entry.value : JSON.parse(value);
  return Array.isArray(list) ? list : null;
}

// src/model/recordStore.ts
var RECORD_KEYS = ["spx-gfx-graphics", "spx-gfx-shows", "spx-gfx-video-saved", "spx-gfx-looks", "spx-gfx-packets"];
var isRecordKey = (key) => RECORD_KEYS.includes(key);
var indexName = (list) => `${list}//index`;
var fromName = (list) => `${list}//from`;
var recordName = (list, id2) => `${list}/${encodeURIComponent(id2)}`;
var partName = (list, id2, part) => `${recordName(list, id2)}/${encodeURIComponent(part)}`;
var listRange = (list) => IDBKeyRange.bound(`${list}/`, `${list}0`, false, true);
var partRange = (list, id2) => IDBKeyRange.bound(`${recordName(list, id2)}/`, `${recordName(list, id2)}0`, false, true);
var revisions = /* @__PURE__ */ new WeakMap();
var NO_INDEX = { token: "", entries: /* @__PURE__ */ new Map() };
var token = () => uuid();
var indexStart = (token2) => `{"v":1,"t":${JSON.stringify(token2)},`;
function indexText(index) {
  return `${indexStart(index.token)}"r":${JSON.stringify([...index.entries].map(([id2, e]) => e.parts.size ? [id2, e.rev, [...e.parts]] : [id2, e.rev]))}}`;
}
function parseIndex(raw) {
  if (typeof raw !== "string") return null;
  let version = 1;
  try {
    const value = JSON.parse(raw);
    version = value.v;
    if (version === 1) return { token: value.t, entries: new Map(value.r.map(([id2, rev, parts]) => [id2, { rev, parts: new Map(parts) }])) };
  } catch {
  }
  if (version !== 1) throw new Error("This library was stored by a newer version.");
  return NO_INDEX;
}
var asked = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new Error("IndexedDB read failed"));
});
function readIndex(store, list) {
  return asked(store.get(indexName(list))).then(parseIndex);
}
function partsOf(key, record) {
  const list = key === "spx-gfx-shows" ? record.graphics : null;
  if (!Array.isArray(list)) return null;
  const ids = new Set(list.map((g) => g?.id));
  return ids.size === list.length && [...ids].every((id2) => typeof id2 === "string" && id2) ? list : null;
}
function storable(records) {
  const ids = new Set(records.map((r) => r?.id));
  return ids.size === records.length && [...ids].every((id2) => typeof id2 === "string" && id2);
}
function revisionOf(value) {
  let rev = revisions.get(value);
  if (!rev) revisions.set(value, rev = token());
  return rev;
}
function changes(base, next) {
  const before = new Set(base.records), ids = new Set(next.records.map((r) => r.id));
  return {
    changed: next.records.filter((r) => !before.has(r)),
    removed: base.records.map((r) => r.id).filter((id2) => !ids.has(id2))
  };
}
function putChanges(store, key, list, base, next, index, unreadable2 = []) {
  if (!storable(next.records)) throw new Error("A saved record has no id of its own.");
  const { changed, removed } = changes(base, next);
  const entries = new Map(index.entries);
  for (const record of changed) {
    const rev = revisionOf(record), old = entries.get(record.id);
    if (old?.rev === rev) continue;
    const lost = unreadable2.find((u) => u.id === record.id);
    if (lost) store.put(lost.raw, `${list}//unread/${encodeURIComponent(record.id)}`);
    const parts = partsOf(key, record);
    const named = new Map((parts ?? []).map((part) => [part.id, revisionOf(part)]));
    for (const part of parts ?? []) {
      const partRev = named.get(part.id);
      if (old?.parts.get(part.id) !== partRev) store.put(JSON.stringify({ r: partRev, v: part }), partName(list, record.id, part.id));
    }
    for (const id2 of old?.parts.keys() ?? []) if (!named.has(id2)) store.delete(partName(list, record.id, id2));
    store.put(JSON.stringify(parts ? { r: rev, g: [...named], v: { ...record, graphics: 0 } } : { r: rev, v: record }), recordName(list, record.id));
    entries.set(record.id, { rev, parts: named });
  }
  for (const id2 of removed) {
    store.delete(recordName(list, id2));
    store.delete(partRange(list, id2));
    entries.delete(id2);
  }
  const after = { token: token(), entries: inOrder(base, next, entries) };
  store.put(indexText(after), indexName(list));
  return after;
}
function inOrder(base, next, entries) {
  const own = next.records.map((r) => r.id), mine = new Set(own);
  let order = own;
  if ([...entries.keys()].some((id2) => !mine.has(id2))) {
    const was = new Set(base.records.map((r) => r.id)), lead = own.findIndex((id2) => was.has(id2));
    const first = new Set(own.slice(0, Math.max(lead, 0)));
    order = [...first, ...[...entries.keys()].filter((id2) => !first.has(id2))];
  }
  return new Map(order.flatMap((id2) => {
    const entry = entries.get(id2);
    return entry ? [[id2, entry]] : [];
  }));
}
function assemble(raw, part) {
  try {
    const body = JSON.parse(raw);
    if (typeof body.r !== "string" || typeof body.v?.id !== "string") return null;
    if (body.g) {
      const graphics = body.g.map(([id2, rev]) => part(id2, rev));
      if (graphics.includes(null)) return null;
      body.v.graphics = graphics;
    }
    revisions.set(body.v, body.r);
    return { record: body.v, entry: { rev: body.r, parts: new Map(body.g) } };
  } catch {
    return null;
  }
}
function readPart(raw) {
  try {
    const part = JSON.parse(raw);
    revisions.set(part.v, part.r);
    return part.v;
  } catch {
    return null;
  }
}
async function loadRecords(store, list) {
  const index = await readIndex(store, list);
  if (!index) return null;
  const [names, values] = await Promise.all([asked(store.getAllKeys(listRange(list))), asked(store.getAll(listRange(list)))]);
  const stored = new Map(names.map((name, i) => [String(name), values[i]]));
  const ids = new Set(index.entries.keys());
  for (const name of stored.keys()) {
    const rest = name.slice(list.length + 1);
    if (rest && !rest.includes("/")) ids.add(decodeURIComponent(rest));
  }
  const records = [], entries = /* @__PURE__ */ new Map(), unreadable2 = [];
  for (const id2 of ids) {
    const raw = stored.get(recordName(list, id2));
    if (raw === void 0) continue;
    const found = assemble(raw, (part) => readPart(stored.get(partName(list, id2, part))));
    if (found) {
      records.push(found.record);
      entries.set(id2, found.entry);
    } else {
      unreadable2.push({ id: id2, raw });
      entries.set(id2, index.entries.get(id2) ?? { rev: "", parts: /* @__PURE__ */ new Map() });
    }
  }
  return { list: new HeldList(records), index: { token: index.token, entries }, unreadable: unreadable2 };
}
function staleIds(held2, index) {
  const out = new Set(index.entries.keys());
  for (const record of held2.records) {
    if (index.entries.get(record.id)?.rev === revisions.get(record) && revisions.has(record)) out.delete(record.id);
    else out.add(record.id);
  }
  return out;
}
async function refreshRecords(store, key, list, held2, ids, index) {
  const byId = new Map(held2.records.map((r) => [r.id, r]));
  await Promise.all([...ids].map(async (id2) => {
    const raw = await asked(store.get(recordName(list, id2)));
    if (raw === void 0) {
      byId.delete(id2);
      return;
    }
    const own = new Map((byId.has(id2) ? partsOf(key, byId.get(id2)) ?? [] : []).map((part) => [revisions.get(part), part]));
    let wanted = [];
    try {
      wanted = JSON.parse(raw).g ?? [];
    } catch {
    }
    const parts = new Map(await Promise.all(wanted.map(async ([part, rev]) => [part, own.get(rev) ?? readPart(await asked(store.get(partName(list, id2, part))))])));
    const found = assemble(raw, (part) => parts.get(part) ?? null);
    if (found) byId.set(id2, found.record);
  }));
  const order = [...index.entries.keys()].filter((id2) => byId.has(id2));
  const records = [...order, ...[...byId.keys()].filter((id2) => !index.entries.has(id2))].map((id2) => byId.get(id2));
  return records.length === held2.records.length && records.every((r, i) => r === held2.records[i]) ? held2 : new HeldList(records);
}
function digest(text2) {
  let a = 3735928559, b = 1103547991;
  for (let i = 0; i < text2.length; i++) {
    const c = text2.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ a >>> 16, 2246822507) ^ Math.imul(b ^ b >>> 13, 3266489909);
  b = Math.imul(b ^ b >>> 16, 2246822507) ^ Math.imul(a ^ a >>> 13, 3266489909);
  return `${text2.length.toString(36)}.${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
}
var convertedFrom = (text2, records) => ({ text: digest(text2), at: (/* @__PURE__ */ new Date()).toISOString(), records: Object.fromEntries(records.map((r) => [r.id, digest(JSON.stringify(r))])) });
var EMPTY = new HeldList([]);
async function mergeOlderText(store, list, text2, held2, copyOf) {
  const raw = await asked(store.get(fromName(list)));
  const from = typeof raw === "string" ? JSON.parse(raw) : { text: "", at: "", records: {} };
  if (from.text === digest(text2)) return null;
  const parsed = JSON.parse(text2);
  if (!Array.isArray(parsed) || !storable(parsed)) return null;
  const written = convertedFrom(text2, parsed);
  const out = [...held2.records];
  for (const theirs of parsed) {
    if (written.records[theirs.id] === from.records[theirs.id]) continue;
    const at = out.findIndex((r) => r.id === theirs.id), ours = out[at];
    if (!ours) {
      if (!theirs.deleted) out.push(theirs);
      continue;
    }
    const mine = digest(JSON.stringify(ours));
    if (mine === written.records[theirs.id]) continue;
    if (mine === from.records[theirs.id] || ours.deleted && !theirs.deleted) out[at] = theirs;
    else if (!theirs.deleted) out.push(copyOf(theirs));
  }
  return {
    next: shareList(out, [held2]),
    confirm: () => {
      store.put(JSON.stringify({ ...written, at: from.at || written.at, records: { ...from.records, ...written.records } }), fromName(list));
    }
  };
}

// src/model/closingSaves.ts
var CLOSING_SAVES_KEY = "spx-gfx-closing-saves";
var VERSION = 1;
var MOST_CHARACTERS = 5e5;
var digestOf = (record) => digest(JSON.stringify(record));
function parse(raw) {
  if (raw === null) return {};
  try {
    const note = JSON.parse(raw);
    return note?.v === VERSION && typeof note.lists === "object" && note.lists ? note.lists : null;
  } catch {
    return null;
  }
}
function keepClosing(name, key, bases, now) {
  try {
    const lists = parse(localStorage.getItem(name));
    if (!lists) return;
    const byId = bases.map((base) => new Map(base.map((record) => [record.id, record])));
    const changes2 = { ...lists[key] };
    for (const record of now) {
      const from = byId.map((base) => base.get(record.id)).filter((before) => before !== void 0 && !sameStored(record, before));
      if (typeof record.id !== "string" || !from.length) continue;
      const set = Object.fromEntries(Object.entries(record).filter(([member, value]) => from.some((before) => !sameStored(value, before[member]))));
      changes2[record.id] = { was: [...new Set(from.map(digestOf))], set, order: Object.keys(record) };
    }
    if (!Object.keys(changes2).length) return;
    const note = JSON.stringify({ v: VERSION, lists: { ...lists, [key]: changes2 } });
    if (note.length <= MOST_CHARACTERS) localStorage.setItem(name, note);
  } catch {
  }
}

// src/model/durableStore.ts
var STORE = "kv";
var DURABLE_KEYS = [
  "spx-gfx-graphics",
  // the graphics library (model/library.ts)
  "spx-gfx-shows",
  // productions (model/shows.ts)
  "spx-gfx-project",
  // the working graphic slot (model/project.ts)
  "spx-gfx-video-project",
  // the working video slot (model/videoProject.ts)
  "spx-gfx-video-saved",
  // saved videos (model/videoProject.ts)
  "spx-gfx-looks",
  // brand looks (model/packets.ts)
  "spx-gfx-packets",
  // the retired package store, still read by library.ts's v1 migration
  "spx-gfx-team-outbox"
  // unacknowledged team edits, scoped to the library's account
];
var durableKeySet = new Set(DURABLE_KEYS);
var namespace = libraryAccount();
function physical(key) {
  return accountKey(key, namespace);
}
var mirror = /* @__PURE__ */ new Map();
var indexes = /* @__PURE__ */ new Map();
var unreadable = /* @__PURE__ */ new Map();
var db = null;
var pending = /* @__PURE__ */ new Set();
var latestWrite = /* @__PURE__ */ new Map();
async function idbReadKey(target, key) {
  const raw = await idbReadRecord(target, key);
  return typeof raw === "string" ? raw : null;
}
function idbReadRecord(target, key) {
  return new Promise((resolve, reject) => {
    const tx = target.transaction(STORE, "readonly");
    const request = tx.objectStore(STORE).get(key);
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB read failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB read was aborted"));
  });
}
var pageClosing = false;
var unlanded = /* @__PURE__ */ new Map();
var savedClosing = /* @__PURE__ */ new Set();
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    pageClosing = true;
    for (const key of unlanded.keys()) noteClosing(key);
  }, { capture: true });
  window.addEventListener("pageshow", () => {
    pageClosing = false;
    for (const key of savedClosing) void adoptWrite(key, true, true).then(() => mergeOlderBuild(key));
    savedClosing.clear();
  }, { capture: true });
}
function noteClosing(key) {
  const writes = (unlanded.get(key) ?? []).filter((write) => write.account === namespace);
  if (!writes.length) return;
  const records = (value) => (value === null ? null : heldRecordsOf(key, value)) ?? [];
  try {
    keepClosing(accountKey(CLOSING_SAVES_KEY, namespace), key, writes.map(({ before }) => records(before)), records(writes[writes.length - 1].value));
  } catch {
  }
}
function holdAsRecords(key, loaded) {
  storeByRecord(key, true);
  indexes.set(key, loaded.index);
  unreadable.set(key, loaded.unreadable);
  mirror.set(key, loaded.list);
}
function holdAsText(key, text2) {
  storeByRecord(key, false);
  indexes.delete(key);
  unreadable.delete(key);
  if (text2 === null) mirror.delete(key);
  else mirror.set(key, text2);
}
function inTransaction(target, mode, run) {
  return new Promise((resolve, reject) => {
    const tx = target.transaction(STORE, mode);
    let answer, error;
    const stop = (e) => {
      error ??= e;
      try {
        tx.abort();
      } catch {
        reject(error);
      }
    };
    const only = () => error?.name === "AbortError";
    tx.onabort = () => reject(only() ? tx.error ?? error : error ?? tx.error ?? new Error("IndexedDB write was aborted"));
    try {
      void Promise.resolve(run(tx.objectStore(STORE))).then((value) => {
        answer = value;
      }, stop);
    } catch (e) {
      stop(e);
    }
    tx.oncomplete = () => resolve(answer);
  });
}
function readList(store, key, storedKey, held2, done, failed, edited) {
  const byRecords = isRecordKey(key) ? readIndex(store, storedKey) : null;
  const readText = () => {
    const text2 = store.get(storedKey);
    return () => {
      const answer = () => done({ value: typeof text2.result === "string" ? text2.result : null, foreign: text2.result !== void 0 && typeof text2.result !== "string" });
      if (text2.readyState === "done") answer();
      else text2.onsuccess = answer;
    };
  };
  const textAhead = held2 instanceof HeldList ? null : readText();
  if (!byRecords || !isRecordKey(key)) {
    textAhead();
    return;
  }
  byRecords.then(async (index) => {
    if (!index) {
      (textAhead ?? readText())();
      return;
    }
    if (!(held2 instanceof HeldList)) {
      const loaded = await loadRecords(store, storedKey);
      done({ value: loaded.list, index: loaded.index, unreadable: loaded.unreadable });
      return;
    }
    const stale = staleIds(held2, index), lost = unreadable.get(key);
    const value = edited && !edited.some((id2) => stale.has(id2)) ? held2 : await refreshRecords(store, key, storedKey, held2, stale, index);
    done({ value, index, unreadable: lost });
  }).catch(failed);
}
function holdStored(key, { value, index, unreadable: unreadable2 }) {
  if (!isRecordKey(key)) mirror.set(key, value);
  else if (index && value instanceof HeldList) holdAsRecords(key, { list: value, index, unreadable: unreadable2 ?? [] });
  else holdAsText(key, value);
}
var channel = null;
var ownWritesSynced = false;
var thisTab = uuid();
var announced = {};
function announceWrite(key) {
  const name = `${thisTab}/${key}`;
  announced[name] = (announced[name] ?? 0) + 1;
  channel?.postMessage({ key, synced: ownWritesSynced, byRecord: isRecordKey(key) && indexes.has(key), wrote: { [name]: announced[name] } });
}
async function adoptWrite(key, syncedElsewhere, onlyNews = false, wrote) {
  const target = db;
  if (!target || !durableKeySet.has(key)) return;
  const queued = latestWrite.get(key), account = namespace, storedKey = physical(key), held2 = mirror.get(key) ?? null;
  try {
    const read = await inTransaction(target, "readonly", (store) => new Promise((resolve, reject) => {
      readList(store, key, storedKey, held2, resolve, () => reject(new Error("unreadable")));
    }));
    if (namespace !== account) return;
    if (latestWrite.get(key) !== queued) {
      if (read.index) adoptLater(key, syncedElsewhere, onlyNews, wrote);
      return;
    }
    if (read.value === null) mirror.delete(key);
    else holdStored(key, { ...read, value: read.value });
    if (typeof window !== "undefined" && !(onlyNews && read.value === held2)) {
      const teamOnly = key === "spx-gfx-team-outbox";
      window.dispatchEvent(new CustomEvent("spx-data-changed", { detail: { syncedElsewhere, teamOnly, wrote } }));
    }
  } catch {
  }
}
function adoptLater(key, syncedElsewhere, onlyNews, wrote) {
  void flushDurableStore().then(() => adoptWrite(key, syncedElsewhere, onlyNews, wrote));
}
var conflictCopy = null;
async function mergeOlderBuild(key) {
  const target = db, account = namespace, copyOf = conflictCopy;
  if (!target || !copyOf || !indexes.has(key)) return;
  const storedKey = accountKey(key, account);
  try {
    const text2 = await idbReadKey(target, storedKey);
    if (text2 === null) return;
    const merged = await inTransaction(target, "readwrite", async (store) => {
      const loaded = await loadRecords(store, storedKey);
      const merge = loaded && await mergeOlderText(store, storedKey, text2, loaded.list, copyOf);
      if (!merge) return false;
      merge.confirm();
      if (merge.next === loaded.list) return false;
      putChanges(store, key, storedKey, loaded.list, merge.next, loaded.index, loaded.unreadable);
      return true;
    });
    if (!merged || namespace !== account) return;
    announceWrite(key);
    await adoptWrite(key, false);
  } catch {
  }
}
async function flushDurableStore() {
  while (pending.size > 0) await Promise.all([...pending]);
}

// src/model/rundownHistory.ts
var CUE_SETTINGS = [
  ["hotkey"],
  ["accentColor"],
  ["imageFit"],
  ["adjust"],
  ["handOrdered"],
  ["playback", "auto", "delayMs", "folderId", "alsoIn"]
];
var MERGED_APART = /* @__PURE__ */ new Set(["id", "label", "note", "values", ...CUE_SETTINGS.flat()]);

// src/assets/graphicSoundRuntime.ts
var SOUND_RUNTIME_JS = `// Capability: graphic-sound-v2
var noacgSoundContext = null;
var noacgSoundBuffers = {};
var noacgSoundPlaying = {};
var noacgSoundPreparing = null;
var noacgSoundError = null;
var noacgSoundQuiet = window.noacgSoundInitialQuiet === true;
var noacgSoundDisposed = false;
var noacgSoundCached = false;
var noacgSoundShows = 0;
var noacgSoundSuppressShot = false;

function noacgSoundStats() {
  var paths = {}, count = 0, bytes = 0, prepared = 0;
  noacgSoundDescriptors().forEach(function (s) {
    if (!s.enabled || paths[s.asset]) return;
    paths[s.asset] = true; count++;
    var buffer = noacgSoundBuffers[s.asset];
    if (buffer) { prepared++; bytes += buffer.length * buffer.numberOfChannels * 4; }
  });
  return { n: prepared, of: count, bytes: bytes, error: noacgSoundStatus() };
}
function noacgSoundNotify() {
  if (window.noacgSoundReport) window.noacgSoundReport(noacgSoundStats());
}

function noacgSoundBinding(key) {
  if (typeof NOACG_PRODUCTION_SOUNDS === 'undefined' || noacgSoundConfigError) return null;
  var visual = NOACG_PRODUCTION_SOUNDS.visuals[typeof noacgSoundVisual === 'undefined' ? 'graphic' : noacgSoundVisual];
  return visual && visual.bindings[key];
}
function noacgSoundDescriptors() {
  var sounds = [];
  function step(s) { if (s && s.sound) sounds.push(s.sound); }
  if (typeof NOACG_ANIM !== 'undefined') NOACG_ANIM.steps.forEach(step);
  if (typeof NOACG_ANIM !== 'undefined' && NOACG_ANIM.machine) NOACG_ANIM.machine.groups.forEach(function (g) {
    g.states.forEach(function (s) { step(s.timeline); });
    g.transitions.forEach(function (t) { if (t.sound) sounds.push(t.sound); });
  });
  if (typeof NOACG_PRODUCTION_SOUNDS !== 'undefined') Object.keys(NOACG_PRODUCTION_SOUNDS.visuals).forEach(function (key) {
    var bindings = NOACG_PRODUCTION_SOUNDS.visuals[key].bindings;
    Object.keys(bindings).forEach(function (trigger) { sounds.push(bindings[trigger]); });
  });
  return sounds;
}
function noacgSoundAudible() {
  return !noacgSoundDisposed && !noacgSoundCached && !noacgSoundQuiet && window.noacgSoundMode !== 'silent';
}
function noacgSoundPrepare() {
  if (window.noacgSoundMode === 'silent') return Promise.resolve();
  if (noacgSoundContext && noacgSoundContext.state === 'suspended' && !noacgSoundCached) {
    noacgSoundContext.resume().catch(function (e) { console.error(String(e.message || e)); });
  }
  if (noacgSoundPreparing) return noacgSoundPreparing;
  var sounds = noacgSoundDescriptors().filter(function (s) { return s.enabled; });
  if (!sounds.length) return Promise.resolve();
  try {
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) throw new Error('This output has no Web Audio support.');
    if (!noacgSoundContext) noacgSoundContext = new Ctx();
    noacgSoundContext.onstatechange = function () {
      if (noacgSoundContext.state !== 'running') noacgSoundStopAll();
      else noacgSoundRestore();
      noacgSoundNotify();
    };
    var paths = {};
    sounds = sounds.filter(function (s) { if (paths[s.asset]) return false; paths[s.asset] = true; return true; });
    noacgSoundPreparing = sounds.reduce(function (chain, s) { return chain.then(function () {
      var url = window.noacgResolveSound ? window.noacgResolveSound(s.asset) : s.asset;
      if (noacgSoundBuffers[s.asset]) return Promise.resolve();
      var bytesReady = window.noacgLoadSound ? window.noacgLoadSound(s.asset) : fetch(url).then(function (r) {
        if (!r.ok) throw new Error('Could not load sound ' + s.id);
        return r.arrayBuffer();
      });
      return bytesReady.then(function (bytes) {
        return new Promise(function (resolve, reject) {
          noacgSoundContext.decodeAudioData(bytes, function (buffer) {
            if (buffer.length * buffer.numberOfChannels * 4 > 67108864) { reject(new Error('Decoded sound exceeds 64 MiB: ' + s.id)); return; }
            var size = buffer.length * buffer.numberOfChannels * 4;
            if (noacgSoundStats().bytes + size > 536870912) { reject(new Error('Prepared sounds exceed 512 MiB. Reduce the sounds in this production.')); return; }
            var retain = window.noacgSoundRetain ? window.noacgSoundRetain(s.asset,size) : Promise.resolve();
            retain.then(function () {
              if (!noacgSoundDisposed) noacgSoundBuffers[s.asset] = buffer;
              resolve();
            },reject);
          }, function () { reject(new Error('Could not decode sound ' + s.id)); });
        });
      });
    }); }, Promise.resolve()).then(function () { noacgSoundError = null; noacgSoundRestore(); noacgSoundNotify(); }, function (e) {
      noacgSoundPreparing = null; noacgSoundError = String(e.message || e); noacgSoundNotify(); throw e;
    });
  } catch (e) {
    noacgSoundError = String(e.message || e);
    noacgSoundNotify();
    return Promise.reject(e);
  }
  return noacgSoundPreparing;
}
function noacgSoundStatus() {
  if (window.noacgSoundMode === 'silent') return null;
  if (typeof noacgSoundConfigError !== 'undefined' && noacgSoundConfigError) return noacgSoundConfigError;
  if (noacgSoundError) return noacgSoundError;
  if (!noacgSoundDescriptors().some(function (s) { return s.enabled; })) return null;
  if (!noacgSoundContext) return 'Sounds have not been prepared.';
  if (noacgSoundDescriptors().some(function (s) { return s.enabled && !noacgSoundBuffers[s.asset]; })) return 'Sounds are still decoding.';
  if (window.noacgSoundMode !== 'silent' && noacgSoundContext.state !== 'running') return 'Output audio is blocked. Enable audio in the receiving browser and prepare again.';
  return null;
}
function noacgSoundCanExecute() {
  if (!noacgSoundAudible()) return true;
  var error = noacgSoundStatus();
  if (error) console.error(error);
  return true;
}
function noacgSoundStop(key) {
  var p = noacgSoundPlaying[key];
  if (!p) return;
  delete noacgSoundPlaying[key];
  if (noacgSoundCached || noacgSoundContext.state !== 'running') {
    p.source.onended = null;
    try { p.source.stop(); } catch (e) {}
    p.source.disconnect(); p.gain.disconnect(); p.envelope.disconnect(); return;
  }
  var now = noacgSoundContext.currentTime;
  p.envelope.gain.cancelScheduledValues(now);
  p.envelope.gain.setValueAtTime(p.envelope.gain.value, now);
  p.envelope.gain.linearRampToValueAtTime(0, now + 0.05);
  try { p.source.stop(now + 0.05); } catch (e) {}
}
function noacgSoundStopAll() {
  Object.keys(noacgSoundPlaying).forEach(noacgSoundStop);
}
function noacgSoundLeave(group) {
  Object.keys(noacgSoundPlaying).forEach(function (key) {
    var p = noacgSoundPlaying[key];
    if (p.group === group && p.sound.mode === 'loop') noacgSoundStop(key);
  });
}
function noacgSoundStart(sound, group, restore) {
  if (!sound || !sound.enabled || !noacgSoundAudible()) return;
  if (typeof noacgSoundConfigError !== 'undefined' && noacgSoundConfigError) return;
  var key = group + ':' + sound.id, old = noacgSoundPlaying[key];
  if (restore && old && old.sound.mode === 'loop') return;
  noacgSoundStop(key);
  var buffer = noacgSoundBuffers[sound.asset];
  if (!buffer || !noacgSoundContext || noacgSoundContext.state !== 'running') {
    console.error(noacgSoundStatus() || ('Sound is not decoded: ' + sound.id)); return;
  }
  var source = noacgSoundContext.createBufferSource(), gain = noacgSoundContext.createGain(), envelope = noacgSoundContext.createGain();
  source.buffer = buffer; source.loop = sound.mode === 'loop';
  gain.gain.value = Math.pow(10, sound.levelDb / 20);
  envelope.gain.setValueAtTime(0, noacgSoundContext.currentTime);
  envelope.gain.linearRampToValueAtTime(1, noacgSoundContext.currentTime + 0.005);
  source.connect(gain); gain.connect(envelope); envelope.connect(noacgSoundContext.destination);
  var p = { source: source, gain: gain, envelope: envelope, sound: sound, group: group };
  noacgSoundPlaying[key] = p;
  source.onended = function () {
    if (noacgSoundPlaying[key] === p) delete noacgSoundPlaying[key];
    source.disconnect(); gain.disconnect(); envelope.disconnect();
  };
  source.start(0);
}
function noacgSoundExecute(sound, group, tl, edgeSound) {
  if (noacgSoundSuppressShot && (!sound || sound.mode !== 'loop')) return;
  if (!sound || !sound.enabled || !noacgSoundAudible()) return;
  if (!edgeSound && tl && tl.__noacgOutSoundAt > 0) {
    tl.call(function () { noacgSoundStart(sound, group); }, [], tl.__noacgOutSoundAt);
  } else noacgSoundStart(sound, group);
}
function noacgSoundRestore() {
  if (!noacgSoundAudible()) return;
  if (typeof noacgSoundQuiz === 'function' && noacgSoundQuiz()) {
    var quiz = noacgSoundQuiz(), current = noacgCurrent[noacgMachine.groups[0].id];
    noacgSoundPick = current === quiz.selectionState || current === 'locked' ? noacgSoundField(quiz.selected) : null;
  }
  if (typeof noacgSoundClockRestore === 'function') noacgSoundClockRestore();
  if (typeof noacgMachine === 'undefined') {
    var binding = noacgSoundBinding('in');
    if (typeof noacgSoundOnAir !== 'undefined' && noacgSoundOnAir && binding && binding.mode === 'loop') noacgSoundStart(binding,'visual',true);
    return;
  }
  noacgMachine.groups.forEach(function (group) {
    if (noacgCurrent[group.id] === group.initial) return;
    var step = noacgStepFor(group, noacgCurrent[group.id]);
    if (step && step.sound && step.sound.mode === 'loop') noacgSoundStart(step.sound, group.id, true);
  });
}
function noacgSoundSetQuiet(quiet) {
  if (noacgSoundQuiet === quiet) return;
  noacgSoundQuiet = quiet;
  if (quiet) noacgSoundStopAll();
  else noacgSoundRestore();
}
function noacgSoundDispose() {
  if (noacgSoundDisposed) return;
  noacgSoundDisposed = true;
  noacgSoundStopAll();
  if (typeof noacgCancelAllTimers !== 'undefined') noacgCancelAllTimers();
  if (typeof noacgQueue !== 'undefined') noacgQueue.length = 0;
  if (window.removeEventListener) {
    window.removeEventListener('pagehide', noacgSoundPageHide);
    window.removeEventListener('pageshow', noacgSoundPageShow);
  }
  if (noacgSoundContext) noacgSoundContext.close().catch(function () {});
}
// A page the browser keeps in its back-forward cache can come back: pause the audio, keep the
// decoded sounds, and resume on pageshow. Any other pagehide is the page going away.
function noacgSoundPageHide(event) {
  if (!event || !event.persisted) { noacgSoundDispose(); return; }
  if (noacgSoundDisposed) return;
  noacgSoundCached = true;
  noacgSoundShows++;
  noacgSoundStopAll();
  if (noacgSoundContext && noacgSoundContext.state !== 'closed') noacgSoundContext.suspend().catch(function () {});
}
// The page stays cached until resume settles: a suspend begun on pagehide can land after pageshow,
// and resume() is ordered behind it. A later pagehide makes an earlier show's result stale.
function noacgSoundPageShow(event) {
  if (!event || !event.persisted || !noacgSoundCached) return;
  var show = ++noacgSoundShows;
  function shown() { if (show !== noacgSoundShows) return false; noacgSoundCached = false; return true; }
  if (!noacgSoundContext) { shown(); return; }
  noacgSoundContext.resume().then(function () { if (shown()) { noacgSoundRestore(); noacgSoundNotify(); } }, function (e) {
    if (shown()) { console.error(String(e.message || e)); noacgSoundNotify(); }
  });
}
if (window.addEventListener) {
  window.addEventListener('pagehide', noacgSoundPageHide);
  window.addEventListener('pageshow', noacgSoundPageShow);
}
`;
var SOUND_RUNTIME_BEFORE_BFCACHE_JS = SOUND_RUNTIME_JS.replace("var noacgSoundCached = false;\nvar noacgSoundShows = 0;\n", "").replace(" && !noacgSoundCached && !noacgSoundQuiet", " && !noacgSoundQuiet").replace(" === 'suspended' && !noacgSoundCached) {", " === 'suspended') {").replace("  if (noacgSoundCached || noacgSoundContext.state", "  if (noacgSoundContext.state").replace("    window.removeEventListener('pagehide', noacgSoundPageHide);\n    window.removeEventListener('pageshow', noacgSoundPageShow);\n", "    window.removeEventListener('pagehide', noacgSoundDispose);\n").replace(/\/\/ A page the browser keeps[\s\S]*$/, "if (window.addEventListener) {\n  window.addEventListener('pagehide', noacgSoundDispose);\n}\n");
var SOUND_RUNTIME_BEFORE_PAGEHIDE_JS = SOUND_RUNTIME_BEFORE_BFCACHE_JS.replace("    window.removeEventListener('pagehide', noacgSoundDispose);\n", "$&    window.removeEventListener('unload', noacgSoundDispose);\n").replace("  window.addEventListener('pagehide', noacgSoundDispose);\n", "$&  window.addEventListener('unload', noacgSoundDispose);\n");

// src/assets/soundAssets.ts
var MAX_SOUND_BYTES = 20 * 1024 * 1024;
var MAX_DECODED_SOUND_BYTES = 64 * 1024 * 1024;
var WARN_DECODED_AUDIO_BYTES = 128 * 1024 * 1024;
var MAX_DECODED_AUDIO_BYTES = 512 * 1024 * 1024;

// src/model/cueShortcuts.ts
var OPERATOR_KEYS = [" ", "r", "u", "n", "0", "p", "h", "arrowup", "arrowdown", "escape", "/"];
var VERB_KEYS = new Set(OPERATOR_KEYS);

// src/model/practicePage.ts
var born = typeof window === "undefined" ? void 0 : window.__noacgPractice;
var practised = typeof born === "object" ? born.production : null;
var practisesCopy = typeof born === "object" && born.copy === true;
function memoryStorage(startFrom = () => null) {
  const kept = /* @__PURE__ */ new Map();
  return {
    getItem: (key) => {
      if (!kept.has(key)) kept.set(key, startFrom(key));
      return kept.get(key) ?? null;
    },
    setItem: (key, value) => void kept.set(key, String(value)),
    removeItem: (key) => void kept.set(key, null)
  };
}
var STARTS_FROM_THE_SHOW = /* @__PURE__ */ new Set([
  "spx-gfx-production-data",
  "spx-gfx-audience-inbox",
  "spx-gfx-audience-room"
]);
function pageStorage(practising, browser) {
  if (!practising) return browser;
  const memory = memoryStorage((key) => STARTS_FROM_THE_SHOW.has(key) ? browser()?.getItem(key) ?? null : null);
  return () => memory;
}
var pageLocal = pageStorage(practised !== null, () => typeof localStorage === "undefined" ? void 0 : localStorage);
var pageSession = pageStorage(practised !== null, () => typeof sessionStorage === "undefined" ? void 0 : sessionStorage);
var OWN = practised === null ? "" : `noacg-practice:${Math.random().toString(36).slice(2)}:`;

// src/control/makeSheet.ts
function pressedFields(js) {
  return new Set(eventButtons(js).flatMap((b) => [b.adjust, b.set, b.add, b.remove].flatMap((moved) => Object.keys(moved ?? {}))));
}

// src/model/deliveredData.ts
var SHEET_SHAPES = ["lines", "schedule", "standings", "credits", "values"];
var DELIVERED_DATA_LIMITS = { characters: 1e5, depth: 20, sheets: 20 };
var isRecord4 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var deeperThan = (value, depth) => typeof value === "object" && value !== null && (depth === 0 || Object.values(value).some((v) => deeperThan(v, depth - 1)));
function readDeliveredData(raw) {
  const out = {};
  if (raw.data !== void 0) {
    if (!isRecord4(raw.data)) return '`data` must be an object of the shared values, such as { "match": { "home": 0 } }.';
    if (deeperThan(raw.data, DELIVERED_DATA_LIMITS.depth)) return `\`data\` is nested deeper than ${DELIVERED_DATA_LIMITS.depth} levels.`;
    if (JSON.stringify(raw.data).length > DELIVERED_DATA_LIMITS.characters) return `\`data\` holds at most ${DELIVERED_DATA_LIMITS.characters} characters.`;
    if (Object.keys(raw.data).length) out.data = raw.data;
  }
  if (raw.bindings !== void 0) {
    const bad = '`bindings` must be { "<graphic>": { "<field id>": "<path in data>" } }.';
    if (!isRecord4(raw.bindings)) return bad;
    const bindings = [];
    for (const [graphic, fields] of Object.entries(raw.bindings)) {
      if (!isRecord4(fields) || Object.values(fields).some((p) => typeof p !== "string")) return bad;
      const paths = Object.entries(fields).map(([field, path]) => [field, path.trim()]);
      if (paths.length) bindings.push([graphic, Object.fromEntries(paths)]);
    }
    if (bindings.length) out.bindings = Object.fromEntries(bindings);
  }
  return out;
}
function sheetPath(d, path) {
  if (!d.sheets || !path.startsWith("sheet.")) return null;
  const [, name, ...leaf] = path.split(".");
  return { name, leaf: leaf.join(".") };
}
function connectSheets(d, mintId) {
  if (!d.sheets) return d.bindings ? { bindings: d.bindings } : {};
  const sources = d.sheets.map(({ name, sheetId, gid, published, shape }) => ({ id: mintId(), kind: "sheet", label: name, config: { sheetId, gid, ...published ? { published } : {}, shape } }));
  const moved = (path) => {
    const at = sheetPath(d, path);
    return at ? `${sourcePrefix(sources.find((s) => s.label === at.name).id, "sheet")}.${at.leaf}` : path;
  };
  const bindings = Object.fromEntries(Object.entries(d.bindings ?? {}).map(([graphic, fields]) => [graphic, Object.fromEntries(Object.entries(fields).map(([field, path]) => [field, moved(path)]))]));
  return { sources, bindings };
}

// src/control/deliveredSheets.ts
var isRecord5 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
function readDeliveredSheets(raw) {
  if (raw === void 0) return [];
  const bad = "`sheets` must be a list of { name, link, shape }.";
  if (!Array.isArray(raw)) return bad;
  if (raw.length > DELIVERED_DATA_LIMITS.sheets) return `At most ${DELIVERED_DATA_LIMITS.sheets} sheets.`;
  const sheets = [];
  for (const [i, s] of raw.entries()) {
    if (!isRecord5(s)) return bad;
    const name = typeof s.name === "string" ? s.name.trim() : "";
    if (!/^[A-Za-z0-9_-]{1,60}$/.test(name)) return `Sheet ${i + 1} needs a name of letters, digits, - and _, at most 60.`;
    const stray2 = Object.keys(s).find((k) => !["name", "link", "shape"].includes(k));
    if (stray2 !== void 0) return `Sheet "${name}" has no \`${stray2}\`. It takes \`name\`, \`link\` and \`shape\`.`;
    if (sheets.some((o) => o.name === name)) return `Two sheets are both named "${name}".`;
    if (!SHEET_SHAPES.some((shape) => shape === s.shape)) return `Sheet "${name}": \`shape\` is one of ${SHEET_SHAPES.join(", ")}.`;
    const read = parseSheetLink(typeof s.link === "string" ? s.link : "");
    if ("error" in read) return `Sheet "${name}": \`link\` is not a Google Sheets link.`;
    if (read.link.gid === null) return `Sheet "${name}": the link names no tab. Open the tab in the browser and copy the address, which ends in gid= and a number.`;
    const tabs = new Set([...s.link.matchAll(/[#&?]gid=(\d+)/g)].map((m) => m[1]));
    if (tabs.size > 1 || read.link.gid.length > 20 || read.link.sheetId.length > 200) return `Sheet "${name}": \`link\` names no one tab. Open the tab in the browser and copy the address.`;
    sheets.push({ name, shape: s.shape, ...read.link, gid: read.link.gid });
  }
  return sheets;
}

// src/model/deliveredCues.ts
var SHOW_ROW_KINDS = ["osc", "http", "midi", "companion", "clip"];
var SHOW_ROW_LIMITS = { devices: 50, deviceName: 120, name: 200 };
var isRecord6 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var typed = (v) => typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "string" ? v.trim() : null;
var stray = (raw, keys) => {
  const key = Object.keys(raw).find((k) => !keys.includes(k));
  return key === void 0 ? null : `has no \`${key}\`. It takes ${keys.map((k) => `\`${k}\``).join(", ")}.`;
};
var unstorable = (v) => typeof v === "string" ? /\0|[\ud800-\udfff]/u.test(v) : typeof v === "object" && v !== null && Object.values(v).some(unstorable);
var tidy2 = (text2) => text2.replace(/\s+/g, " ").trim();
var rowKinds = (raw) => isRecord6(raw) ? ["graphic", ...SHOW_ROW_KINDS].filter((k) => raw[k] !== void 0) : [];
var STUDIO_KEYS = ["control", "held", "sent", "source"];
function oscMessage(raw) {
  if (typeof raw.address !== "string") return 'needs an `address`, such as "/cue/go".';
  if (raw.args !== void 0 && !Array.isArray(raw.args)) return "`args` is a list of values.";
  const args = [];
  for (const a of raw.args ?? []) {
    if (typeof a === "string") args.push({ type: "s", value: a });
    else if (typeof a === "number" && Number.isInteger(a)) args.push({ type: "i", value: String(a) });
    else if (isRecord6(a) && Object.keys(a).length === 1 && typeof a.f === "number") args.push({ type: "f", value: String(a.f) });
    else return 'an argument is a text, a whole number, or { "f": 0.5 } for a decimal number.';
  }
  const message = { address: raw.address.trim(), args };
  return oscMessageProblem(message) ?? message;
}
var readers = {
  osc(raw, devices) {
    const bad = stray(raw, ["device", "address", "args", "out"]);
    if (bad) return bad;
    const device = typeof raw.device === "string" ? raw.device.trim() : "";
    if (!device) return "names its `device`, one of the `devices` beside the cues.";
    if (!devices.some((d) => d.name === device)) return `names the device "${device}", which is not one of the \`devices\`${devices.length ? `: ${devices.map((d) => `"${d.name}"`).join(", ")}` : " (none are given)"}.`;
    const message = oscMessage(raw);
    if (typeof message === "string") return message;
    if (raw.out === void 0) return { device, ...message };
    if (!isRecord6(raw.out)) return "`out` is { address, args? }, sent when the cue goes out.";
    const strayOut = stray(raw.out, ["address", "args"]);
    const out = strayOut ?? oscMessage(raw.out);
    return typeof out === "string" ? `\`out\`: ${out}` : { device, ...message, out };
  },
  http(raw) {
    const bad = stray(raw, ["method", "url", "body"]);
    if (bad) return bad;
    const method = raw.method === void 0 ? "POST" : raw.method;
    if (typeof method !== "string" || !HTTP_METHODS.includes(method)) return `\`method\` is one of ${HTTP_METHODS.join(", ")}.`;
    if (typeof raw.url !== "string") return "needs a `url`.";
    if (raw.body !== void 0 && typeof raw.body !== "string") return "`body` is a text.";
    if (raw.body && method === "GET") return "a GET has no `body`.";
    let url = raw.url.trim();
    try {
      url = new URL(url).href;
    } catch {
    }
    const request = { method, url, ...raw.body ? { body: raw.body } : {} };
    return httpControlProblem(request) ?? request;
  },
  midi(raw) {
    const bad = stray(raw, ["port", "type", "channel", "data1", "data2", "show"]);
    if (bad) return bad;
    if (!MIDI_TYPES.includes(raw.type)) return `\`type\` is one of ${MIDI_TYPES.join(", ")}.`;
    const type = raw.type;
    if (raw.show !== void 0 !== (type === "show")) return type === "show" ? 'a "show" message needs `show`: { command, cue?, list?, device?, format? }.' : '`show` goes with the type "show".';
    if (raw.port !== void 0 && typeof raw.port !== "string") return "`port` is the output's name, or left out for a person to choose.";
    if (typeof raw.port === "string" && raw.port.length > SHOW_ROW_LIMITS.name) return `\`port\` is at most ${SHOW_ROW_LIMITS.name} characters.`;
    const { v: _v, kind: _kind, ...empty } = emptyMidiControl();
    const midi = { ...empty, type, port: typeof raw.port === "string" ? raw.port.trim() : "" };
    if (type === "show") {
      if (["channel", "data1", "data2"].some((k) => raw[k] !== void 0)) return 'a "show" message has no channel or data.';
      if (!isRecord6(raw.show)) return "`show` is { command, cue?, list?, device?, format? }.";
      const strayShow = stray(raw.show, ["command", "cue", "list", "device", "format"]);
      if (strayShow) return `\`show\` ${strayShow}`;
      const { command, format = "lighting" } = raw.show;
      if (!MIDI_SHOW_COMMANDS.includes(command)) return `\`show.command\` is one of ${MIDI_SHOW_COMMANDS.join(", ")}.`;
      if (!MIDI_SHOW_FORMATS.includes(format)) return `\`show.format\` is one of ${MIDI_SHOW_FORMATS.join(", ")}.`;
      const show = { ...emptyMidiShow(), command, format };
      for (const key of ["cue", "list", "device"]) {
        if (raw.show[key] === void 0) continue;
        if (typeof raw.show[key] === "number" && !Number.isInteger(raw.show[key])) return `\`show.${key}\` with a point is written as a text, "12.10", exactly as the desk shows it.`;
        const value = typed(raw.show[key]);
        if (value === null) return `\`show.${key}\` is a number or a text.`;
        show[key] = value;
      }
      midi.show = show;
    } else {
      if (raw.channel === void 0) return "needs its `channel`, 1 to 16.";
      if (raw.data1 === void 0) return "needs `data1`: the note, controller or program.";
      if (type === "control" && raw.data2 === void 0) return "needs `data2`: the controller's value.";
      if (type === "program" && raw.data2 !== void 0) return "a program change has no `data2`.";
      for (const key of ["channel", "data1", "data2"]) {
        if (raw[key] === void 0) continue;
        const value = typed(raw[key]);
        if (value === null) return `\`${key}\` is a number.`;
        midi[key] = value;
      }
    }
    return midiMessage({ v: 1, kind: "midi", ...midi }).problem ?? midi;
  },
  companion(raw) {
    const bad = stray(raw, ["address", "page", "row", "column", "name", "pageName", "anyName"]);
    if (bad) return bad;
    const whole = (v, from, to) => typeof v === "number" && Number.isInteger(v) && v >= from && v <= to;
    if (!whole(raw.page, 1, 9999) || !whole(raw.row, 0, 999) || !whole(raw.column, 0, 999)) return "needs the button's `page` (from 1), `row` and `column` (from 0), as `noacg companion` lists them.";
    if (raw.address !== void 0 && typeof raw.address !== "string") return '`address` is Companion\'s address, such as "192.168.1.20:8000".';
    if (raw.anyName !== void 0 && typeof raw.anyName !== "boolean") return "`anyName` is true or false.";
    if ([raw.name, raw.pageName].some((n) => n !== void 0 && (typeof n !== "string" || n.length > SHOW_ROW_LIMITS.name))) return `\`name\` and \`pageName\` are texts of at most ${SHOW_ROW_LIMITS.name} characters.`;
    if (raw.name === void 0 && raw.anyName !== true) return 'needs the button\'s `name`, so a press goes to the button you meant. Say `"anyName": true` when its text changes by itself.';
    if (raw.pageName === void 0) return "needs `pageName`, the name of the button's page as `noacg companion` lists it.";
    const address = typeof raw.address === "string" && raw.address.trim() ? raw.address.trim() : COMPANION_ADDRESS;
    return companionAddressProblem(address) ?? {
      address,
      page: raw.page,
      row: raw.row,
      column: raw.column,
      name: tidy2(raw.name ?? ""),
      pageName: tidy2(raw.pageName),
      ...raw.anyName === true ? { anyName: true } : {}
    };
  },
  clip(raw) {
    const bad = stray(raw, ["name", "kind"]);
    if (bad) return bad;
    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    if (!name || name.length > SHOW_ROW_LIMITS.name) return `needs a \`name\` of 1-${SHOW_ROW_LIMITS.name} characters that says which file is wanted.`;
    if (raw.kind !== void 0 && raw.kind !== "clip" && raw.kind !== "sound") return '`kind` is "clip" or "sound".';
    return { name, kind: raw.kind === "sound" ? "sound" : "clip" };
  }
};
function readShowRow(raw, devices) {
  const kinds = rowKinds(raw);
  const kind = kinds[0];
  if (kinds.length !== 1) return `holds ${kinds.map((k) => `\`${k}\``).join(" and ")}. A cue is one of them.`;
  const extra = Object.keys(raw).find((k) => k !== kind && k !== "label" && k !== "note" && raw[k] !== void 0);
  if (extra !== void 0) return `has \`${extra}\` beside \`${kind}\`. Only \`label\` and \`note\` go there.`;
  if (unstorable(raw)) return "holds a character that cannot be stored.";
  const value = raw[kind];
  if (!isRecord6(value)) return `\`${kind}\` must be an object.`;
  const read = readers[kind](value, devices);
  return typeof read === "string" ? `\`${kind}\` ${read}` : { [kind]: read };
}
function readDevices(raw) {
  const bad = "`devices` must be a list of { name, host?, port? }.";
  if (raw === void 0) return [];
  if (!Array.isArray(raw)) return bad;
  if (raw.length > SHOW_ROW_LIMITS.devices) return `At most ${SHOW_ROW_LIMITS.devices} devices.`;
  const devices = [];
  for (const [i, d] of raw.entries()) {
    if (!isRecord6(d)) return bad;
    const name = typeof d.name === "string" ? d.name.trim() : "";
    if (!name || name.length > SHOW_ROW_LIMITS.deviceName) return `Device ${i + 1} needs a name of 1-${SHOW_ROW_LIMITS.deviceName} characters.`;
    const strayKey = stray(d, ["name", "host", "port"]);
    if (strayKey) return `Device "${name}" ${strayKey}`;
    if (devices.some((o) => o.name === name)) return `Two devices are both named "${name}".`;
    if (d.host !== void 0 && typeof d.host !== "string") return `Device "${name}": \`host\` is an IP address or a name.`;
    if (unstorable(d)) return `Device ${i + 1} holds a character that cannot be stored.`;
    if (typeof d.host === "string" && d.host.includes(":")) return `Device "${name}": \`host\` is the address alone. Its port goes in \`port\`.`;
    const host = typeof d.host === "string" ? d.host.trim() : "";
    const port = d.port === void 0 ? DEFAULT_PORT : d.port;
    const problem = destinationProblem({ name, host: host || "later", port });
    if (problem) return `Device "${name}": ${problem}`;
    devices.push({ name, ...host ? { host } : {}, ...d.port !== void 0 ? { port } : {} });
  }
  return devices;
}
var DEFAULT_PORT = 8e3;
var deliveredDestinations = (devices, mintId) => devices.map((d) => ({ id: mintId(), name: d.name, host: d.host ?? "", port: d.port ?? DEFAULT_PORT }));
function deliveredControl(row, destinations) {
  if (row.clip) return { v: 1, kind: "wanted", file: row.clip.kind, name: row.clip.name };
  const held2 = (message) => ({ v: 1, kind: "held", message });
  if (row.osc) {
    const { device, ...message } = row.osc;
    return held2({ v: 1, kind: "osc", destinationId: destinations.find((d) => d.name === device).id, ...message });
  }
  if (row.http) return held2({ v: 1, kind: "http", ...row.http });
  if (row.midi) return held2({ v: 1, kind: "midi", ...row.midi });
  if (row.companion) return held2({ v: 1, kind: "companion", ...row.companion });
  return null;
}

// src/model/productionHandover.ts
var HANDOVER_LIMITS = { folders: 100, pins: 100, name: 120 };
var isRecord7 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var text = (v) => typeof v === "string" ? v.trim() : "";
var quoted = (s) => `"${s}"`;
function readHandover(raw) {
  const out = {};
  if (raw.folders !== void 0) {
    const bad = "`folders` must be a list of { name, cues: [cue labels], mode? }.";
    if (!Array.isArray(raw.folders)) return bad;
    if (raw.folders.length > HANDOVER_LIMITS.folders) return `At most ${HANDOVER_LIMITS.folders} folders.`;
    const folders = [];
    for (const [i, f] of raw.folders.entries()) {
      if (!isRecord7(f)) return bad;
      const name = text(f.name);
      if (!name || name.length > HANDOVER_LIMITS.name) return `Folder ${i + 1} needs a name of 1-${HANDOVER_LIMITS.name} characters.`;
      if (!Array.isArray(f.cues) || f.cues.some((c) => typeof c !== "string" || !c.trim())) return `Folder ${quoted(name)} needs \`cues\`: a list of cue labels.`;
      const cues = [...new Set(f.cues.map((c) => c.trim()))];
      if (!cues.length) return `Folder ${quoted(name)} names no cues.`;
      if (f.mode !== void 0 && f.mode !== "manual" && f.mode !== "together") {
        return f.mode === "through" ? `Folder ${quoted(name)}: Play through ("through") is set in the studio, once its clips have their files. Use "manual" (One by one) or "together" (All together).` : `Folder ${quoted(name)}: \`mode\` is "manual" (One by one) or "together" (All together).`;
      }
      folders.push({ name, cues, ...f.mode === "together" ? { mode: "together" } : {} });
    }
    if (folders.length) out.folders = folders;
  }
  if (raw.pins !== void 0) {
    const bad = '`pins` must be a list of { cue: "<label>" }, { folder: "<name>" } or { graphic: "<name>" }.';
    if (!Array.isArray(raw.pins)) return bad;
    if (raw.pins.length > HANDOVER_LIMITS.pins) return `At most ${HANDOVER_LIMITS.pins} pins.`;
    const pins = [];
    const seen = /* @__PURE__ */ new Set();
    for (const p of raw.pins) {
      const kinds = isRecord7(p) ? ["cue", "folder", "graphic"].filter((k) => k in p) : [];
      if (!isRecord7(p) || kinds.length !== 1) return bad;
      const target = text(p[kinds[0]]);
      if (!target) return bad;
      const pin = { [kinds[0]]: target };
      const key = `${kinds[0]}:${target}`;
      if (seen.has(key)) continue;
      seen.add(key);
      pins.push(pin);
    }
    if (pins.length) out.pins = pins;
  }
  return out;
}
function hasHandover(h) {
  return Boolean(h?.folders?.length || h?.pins?.length);
}
function handoverRows(rundown, graphics) {
  const rows = rundown.map((c) => ({ label: (c.label ?? "").trim() || (c.graphic ?? ""), graphic: c.graphic ?? "" }));
  const covered = new Set(rundown.map((c) => c.graphic));
  for (const g of graphics) if (!covered.has(g)) rows.push({ label: g, graphic: g });
  return rows;
}
function resolveHandover(rows, h) {
  const rowOf = (label, by) => {
    const hits = rows.flatMap((r, i) => r.label === label ? [i] : []);
    if (hits.length === 1) return hits[0];
    if (!hits.length) return `${by} names the cue ${quoted(label)}, and no cue is labelled that.`;
    const named = hits.map((i) => `row ${i + 1}${rows[i].graphic ? ` (${rows[i].graphic})` : ""}`);
    return `${by} names the cue ${quoted(label)}, which ${hits.length} cues share: ${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}. Give each its own label.`;
  };
  const folders = [];
  const folderOfRow = /* @__PURE__ */ new Map();
  for (const f of h.folders ?? []) {
    const twin = folders.find((o) => o.name === f.name);
    if (twin) return `Two folders are both named ${quoted(f.name)}. Give each its own name.`;
    const picked = [];
    for (const label of f.cues) {
      const row = rowOf(label, `Folder ${quoted(f.name)}`);
      if (typeof row === "string") return row;
      const other = folderOfRow.get(row);
      if (other !== void 0) return `The cue ${quoted(label)} is in two folders: ${quoted(other)} and ${quoted(f.name)}. A cue is in one folder.`;
      folderOfRow.set(row, f.name);
      picked.push(row);
    }
    folders.push({ name: f.name, mode: f.mode ?? "manual", rows: picked.sort((a, b) => a - b) });
  }
  const pins = [];
  for (const p of h.pins ?? []) {
    if ("cue" in p) {
      const row = rowOf(p.cue, "A pin");
      if (typeof row === "string") return row;
      pins.push({ kind: "cue", row });
    } else if ("graphic" in p) {
      if (!rows.some((r) => r.graphic === p.graphic)) return `A pin names the graphic ${quoted(p.graphic)}, and no graphic is named that.`;
      pins.push({ kind: "graphic", graphic: p.graphic });
    } else {
      const folder = folders.findIndex((f) => f.name === p.folder);
      if (folder < 0) return `A pin names the folder ${quoted(p.folder)}, and no folder is named that.`;
      pins.push({ kind: "folder", folder });
    }
  }
  return { folders, pins };
}
function gatheredOrder(count3, resolved) {
  let order = Array.from({ length: count3 }, (_, i) => i);
  for (const f of resolved.folders) {
    const chosen = new Set(f.rows);
    const at = order.findIndex((r) => chosen.has(r));
    const rest = order.filter((r) => !chosen.has(r));
    order = [...rest.slice(0, at), ...order.filter((r) => chosen.has(r)), ...rest.slice(at)];
  }
  return order;
}

// src/model/productionDelivery.ts
var DEFAULT_LAYER = 20;
var MIN_LAYER = 1;
var MAX_LAYER = 100;
function seedValues(template) {
  const values = {};
  for (const f of template.fields) values[f.field] = f.value ?? "";
  return values;
}
function rundownCues(entries, graphics, request, mintId, destinations = []) {
  const cue = (i, label, given = {}) => ({
    id: mintId(),
    sourceId: entries[i].id,
    label,
    values: { ...seedValues(graphics[i].template), ...given.values ?? {} },
    ...given.note ? { note: given.note } : {},
    ...given.duration !== void 0 ? { auto: outAfter(given.duration) } : {}
  });
  const cues = [];
  for (const c of request.cues ?? []) {
    const control = c.graphic === void 0 ? deliveredControl(c, destinations) : null;
    if (control) {
      cues.push({ id: mintId(), sourceId: "", source: "control", label: c.label.trim(), values: {}, control, ...c.note ? { note: c.note } : {} });
      continue;
    }
    const i = graphics.findIndex((g) => g.name === c.graphic);
    if (i < 0) return `The cue "${c.label}" names "${c.graphic}", which is not in this delivery.`;
    cues.push(cue(i, c.label.trim() || entries[i].name, c));
  }
  const covered = new Set((request.cues ?? []).map((c) => c.graphic));
  graphics.forEach((g, i) => {
    if (!covered.has(g.name)) cues.push(cue(i, entries[i].name));
  });
  return cues;
}
function freeLayer(used) {
  for (let n = DEFAULT_LAYER; n <= MAX_LAYER; n++) if (!used.has(n)) return n;
  for (let n = MIN_LAYER; n < DEFAULT_LAYER; n++) if (!used.has(n)) return n;
  return DEFAULT_LAYER;
}
function deliveredProduction(input) {
  const { request, graphics, mintId, at } = input;
  const used = /* @__PURE__ */ new Set();
  for (const layer of request.layers ?? []) if (Number.isInteger(layer)) used.add(layer);
  const pool = graphics.map((g, i) => {
    const asked2 = request.layers?.[i];
    const layer = asked2 !== void 0 && Number.isInteger(asked2) ? asked2 : freeLayer(used);
    used.add(layer);
    return {
      id: mintId(),
      name: g.name,
      type: g.template.type,
      savedAt: at,
      template: g.template,
      graphicId: g.id,
      layer
    };
  });
  const destinations = deliveredDestinations(request.devices ?? [], mintId);
  const rows = rundownCues(pool, graphics, request, mintId, destinations);
  if (typeof rows === "string") throw new Error(rows);
  const { cues, folders, profile } = handedOver(rows, graphics, request, mintId);
  return {
    id: input.id,
    name: request.name.trim(),
    version: 2,
    graphics: pool,
    cues,
    ...folders ? { folders } : {},
    ...profile ? { profile } : {},
    ...request.data ? { data: request.data } : {},
    ...connectSheets(request, mintId),
    ...destinations.length ? { oscDestinations: destinations } : {},
    outputSetup: { v: 1, destinations: [] },
    updatedAt: at
  };
}
function handedOver(rows, graphics, request, mintId) {
  if (!hasHandover(request)) return { cues: rows };
  const resolved = resolveHandover(handoverRows(request.cues ?? [], graphics.map((g) => g.name)), request);
  if (typeof resolved === "string") throw new Error(resolved);
  const folders = resolved.folders.map((f) => ({ id: mintId(), name: f.name, mode: f.mode }));
  const folderOf = new Map(resolved.folders.flatMap((f, j) => f.rows.map((r) => [r, folders[j].id])));
  const cues = gatheredOrder(rows.length, resolved).map((r) => folderOf.has(r) ? { ...rows[r], folderId: folderOf.get(r) } : rows[r]);
  const profile = resolved.pins.reduce(
    (p, pin) => pin.kind === "graphic" ? withPinnedGraphic(p, pin.graphic, true, graphics.map((g) => g.name)) : withPinnedItem(p, pin.kind === "cue" ? { kind: "cue", id: rows[pin.row].id } : { kind: "folder", id: folders[pin.folder].id }, true),
    void 0
  );
  return { cues, ...folders.length ? { folders } : {}, ...profile ? { profile } : {} };
}
export {
  DURATION_RULE,
  FILE_MAX_BYTES,
  SHEET_TIMEOUT_MS,
  SHOW_ROW_KINDS,
  STUDIO_KEYS,
  asCell,
  bookFile,
  checkGraphicSheet,
  deliveredDuration,
  deliveredProduction,
  fileFormatOf,
  fillList,
  graphicDataSheet,
  graphicDataSheetFile,
  graphicListFormat,
  handoverRows,
  midiDataNames,
  parseCsvFile,
  parseJsonTable,
  parseSheetLink,
  parseWorkbook,
  parseXlsx,
  pressedFields,
  readDeliveredData,
  readDeliveredSheets,
  readDevices,
  readGraphicSheet,
  readHandover,
  readSheet,
  readShowRow,
  resolveHandover,
  same as sameWord,
  serializeCsv,
  sheetFields,
  tabNamesOf,
  valueOf,
  wordOf,
  xlsxFile
};
