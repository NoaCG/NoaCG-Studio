// What a person brings to the open project, and what that does: files beside the message, tables that
// fill graphics, graphics from templates and packages, and projects from earlier test versions. Every
// change in the project is a step of undo through src/workbench.mjs.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { joined, leftBehind, lieAsThere, namesFor, OVER, REPLACE, stayingAs } from './backup.mjs';
import { fieldsIn, isNamed, setValues, valuesOf, withName } from './handedit.mjs';
import { formOf, keepZip, knownIn } from './elsewhere.mjs';
import { writeWhole } from './history.mjs';
import { aboutLayers } from './layers.mjs';
import { BASICS } from './basics.mjs';
import { BRAND, bring, brought, FOLDER, folderIn, givenNote, INTERVIEW, keepTable, keptNote, kindOf, LINKS, materialNote, NOT_YET, pictureFor, sheetNote, usesOf, usesOfLayers } from './material.mjs';
import { keepLayers, Photoshop, PICTURE, until } from './photoshop.mjs';
import { folderName, SPREADSHEETS } from './projects.mjs';
import { fault, follow, readRundown, REMEMBERED, rewritten, RUNDOWN, stillSaying, toBoxes, writeRundown } from './show.mjs';
import { makeShowBook, planShowBook, readShowBook, typedIn } from './showbook.mjs';
import { freeName, KITS, maker, oldProjects, put, readBasics, readPackage, readSet, write } from './starts.mjs';
import { inWords } from './trouble.mjs';
import { aboutPart, bytesOf, changedValues, fill, followedRow, fromCsv, gave, graphicAbout, hasNames, isSetSheet, isUnknown, isValueSheet, manyValues, meantBy, nameIn, namesIn, partsOf, placeOf, readLinks, readTable, readTables, replacedValues, sameColumns, sheetLink, sheetValues, showsValue, stillThere, toCsv, valueFile, valueRows, valuesFrom, withoutColumn, xlsxFile } from './tables.mjs';

/** A page without a name of its own goes by its folder's. */
const calledIn = (html, name) => (/<title>/i.test(html) ? withName(html, name) : html);

/** A person agrees only to a brand that the window can show to its end. */
const SHOWN = 50_000;
/** Which sheet of its file a table came from. */
const sheetIn = ({ tab, only }) => (tab === undefined ? {} : { tab, ...(only && { only }) });
/** The sheet of an Excel file that Creator has just made. */
const onlyIn = async (file) => sheetIn((await readTables(file))[0]);
/** Whether something that was added before came from this sheet. */
const sameSheet = (before, read) => (before.tab === undefined ? read.first !== false : before.tab === read.tab || Boolean(before.only && read.only));
const canRead = (source) => Boolean(source?.file || source?.sheet);
/** The page of a Google Sheet, for the browser. */
const pageOf = ({ sheetId, gid }) => `https://docs.google.com/spreadsheets/d/${sheetId}/edit${gid ? `#gid=${gid}` : ''}`;
/** Whether a graphic is filled from the spreadsheet that was read here. */
const sameSource = ({ file, sheet, ...at } = {}, source, read) => (source.sheet ? sheet?.sheetId === source.sheet.sheetId && sheet.gid === source.sheet.gid : Boolean(source.file && file) && path.relative(file, source.file) === '' && sameSheet(at, read));
/** What a table came from: a file, a Google Sheet, or something pasted. All sheets of one file have the same. */
const originOf = ({ name, file, sheet, tab, label = name }) => (file ? path.resolve(file) : sheet ? pageOf(sheet) : tab === undefined ? label : label.replace(`, ${tab}`, ''));
/** Whether two tables are the same sheet in two files. */
const sheetLike = (one, other) => (alone(one) && alone(other)) || sameName(one, other);
const alone = ({ tab, only }) => tab === undefined || only === true;
const sameName = ({ tab }, other) => tab !== undefined && other.tab?.toLowerCase() === tab.toLowerCase();
/** These of an object, with null for what is not there. */
const only = (all, names) => Object.fromEntries(names.map((name) => [name, all[name] ?? null]));
/** Whether a connection can stay with these rows. */
const fits = (rows, about, link) => { try { fill(rows, about, link); return true; } catch { return false; } };
/** What a person wrote is the newer word until its cell says something else. A cell that cannot be read says nothing.
 *  @returns {{ kept: [string, object][], named: [string, object][] }} `named`: those whose cell says another word */
function byHandStill(hand, now, cells) {
  const kept = Object.entries(hand).filter(([field, { wrote, over }]) => [wrote].flat().includes(String(now[field] ?? '')) && (cells[field] === undefined || cells[field] === over));
  return { kept, named: kept.filter(([field]) => cells[field] !== undefined) };
}
const same = (one, two) => String(one ?? '').trim().toLowerCase() === String(two ?? '').trim().toLowerCase();
/** The texts that a table was just connected to and does not fill. */
function unfilled(fields, label) {
  if (!fields.length) return [];
  const names = fields.map(({ field, title }) => title || field);
  const one = names.length === 1;
  return [`${list(names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names)} ${one ? 'has' : 'have'} no column in ${label}, so ${one ? 'it keeps its text' : 'they keep their texts'}. ${one ? `Name a column “${names[0]}”` : 'Name columns after them'}, or ask the agent to connect ${one ? 'another one' : 'others'}.`];
}
/** Names the fields that keep a value from the table before, because the new one has nothing for them: they would
 *  be old beside new ones. When nobody knows what that table gave, it names every field that is left. */
function stays(about, had, values, held) {
  const gone = about.fields.filter(({ field }) => !Object.hasOwn(values, field) && (had ? Object.hasOwn(had, field) : String(held[field] ?? '').trim()));
  return gone.length ? [`Not in the new table, so unchanged: ${list(gone.map(({ field, title }) => title ?? field))}.`] : [];
}
/** The finished picture of what came, as a file in the folder: a Photoshop file has one beside its layers. */
const finished = ({ name, kind, about }) => (kind === 'picture' ? name : kind === 'layers' && about.picture ? `${name}/${PICTURE}` : null);
/** Whether a graphic is still filled from the same place. */
const samePlace = (one, other) => Boolean(one) === Boolean(other) && one?.file === other?.file && one?.sheet?.sheetId === other?.sheet?.sheetId;
/** Which cells of a spreadsheet cannot be read. */
const errorIn = ({ broken: { cells } }) => `${list(cells.length > 4 ? [...cells.slice(0, 3).map(({ at }) => at), `${cells.length - 3} more cells`] : cells.map(({ at }) => at))} ${cells.length === 1 ? 'has an error in it' : 'have errors in them'}`;
const list = (names) => new Intl.ListFormat('en').format(names);

/** What came into the project, with the use that the person chose for it before. */
function chosen(one, use) {
  if (one && use && usesOf(one.name).includes(use)) return Object.assign(one, { use, guessed: false });
  return one && use === 'artwork' && /\.pdf$/i.test(one.name) ? Object.assign(one, { own: true }) : one;
}

export class Own {
  #left = new Map(); // by project
  #given = [];
  #dropped = null; // taken out of the message just now, and still in the project
  #ask = false;
  #busy = null;
  #old = null;
  /** ZIPs with several graphics from elsewhere, of which the person chooses one. */
  #choosing = [];
  /** What the spreadsheet for the show needs to know first: { text, answers: [answer, label][], given }. */
  #asks = null;
  /** The names in tables, for as long as their files stay the same. */
  #heads = new Map();

  /**
   * @param {import('./workbench.mjs').Workbench} bench
   * @param {object} [options]
   * @param {string} [options.old] where earlier test versions kept their projects
   * @param {boolean} [options.first] whether the very first start opens a show
   * @param {typeof fetch} [options.request] for Google Sheets
   * @param {typeof maker} [options.make] opens NoaCG's own maker
   * @param {typeof import('./check.mjs').noacg} [options.run] for Photoshop files
   * @param {typeof import('../app/pages.mjs').readPage} [options.page] for Illustrator and PDF files. Without it the agent looks at them
   */
  constructor(bench, { old = path.join(os.homedir(), 'NoaCG Creator', 'Projects'), request = fetch, make = maker, first = true, run, page } = {}) {
    Object.assign(this, { bench, old, request, make, first });
    this.photoshop = new Photoshop({ run, changed: () => bench.onChange(), say: (text) => bench.sayToo(text), done: (...made) => this.#layers(...made), page, plain: (one) => this.#whole(one) });
  }

  async view(project) {
    if (!project) return { busy: this.#busy, old: await this.#earlier(), begins: await this.#begins() };
    const [tables, given, dropped, brand] = await Promise.all([this.#tables(project), this.#there(project), this.#there(project, this.#dropped ? [this.#dropped] : []), this.brand(project)]);
    return {
      busy: this.#busy,
      ask: this.#ask,
      choosing: this.#choosing.map(({ name, elsewhere }) => ({ name, templates: elsewhere.templates.map(({ at, title }) => ({ at, title })) }))[0] ?? this.photoshop.asks(project),
      given: [...given.map((one) => ({ name: one.name, label: `${one.label ?? one.name}${one.page ? `, ${one.page}` : ''}`, ...(finished(one) && { finished: true }), ...(one.use && { use: one.use, uses: one.uses ?? usesOf(one.name) }), ...(one.place && { place: one.place }) })), ...this.photoshop.of(project)],
      dropped: dropped.map(({ name, label = name }) => ({ name, label }))[0] ?? null,
      brand: brand && !brand.agreed ? brand.text.slice(0, SHOWN) : null,
      tables,
      newer: await this.#newer(project).catch(() => null),
      // The page asks again for the rows when this changes.
      links: tables.length ? await this.#text(project, LINKS) : '',
      sheets: Object.entries(project.sheets ?? {}).map(([name, { label, old }]) => [name, label, old === true]),
      book: { label: this.#showFile(project)?.label ?? null, fills: this.#showFile(project)?.fills ?? [], asks: this.#asks },
    };
  }

  /** What is beside the message waits there until its project is opened again. */
  leave(id) {
    this.photoshop.leave(id);
    this.#left.set(id, [this.#given, this.#ask]);
    this.#clear();
    this.#choosing = [];
  }

  enter(id) { [this.#given, this.#ask] = this.#left.get(id) ?? [[], false]; }

  #clear() {
    this.#asks = null;
    this.#given = [];
    this.#dropped = null;
    this.#ask = false;
  }

  // ── Beside the message ──

  /** @param {string[]} files places on this computer, chosen by the person
   *  @param {string[]} [passing] those of them that are only there for now, as a pasted file is
   *  @param {string} [use] what the person chose these files for, before they chose the files
   *  @returns {Promise<number>} how many of them have that use now, or will once they are read */
  async add(files, passing = [], use = null) {
    const wrong = [];
    let fit = 0;
    const { project } = this.bench;
    const batch = [];
    // Last, and their reading goes on after this: until then what the others say must not be lost.
    const layered = (file) => this.photoshop.takes(path.basename(file), use);
    const photoshop = files.filter(layered);
    if (photoshop.length) this.bench.say(null);
    for (const file of [...files.filter((one) => !layered(one)), ...photoshop]) {
      const name = path.basename(file);
      const tried = async (work) => { try { return await work(); } catch (error) { wrong.push(/^(EACCES|EPERM|EBUSY|ENOENT)$/.test(error.code) ? `${name} cannot be read now.` : error.message.includes(name) ? error.message : `${name}: ${error.message}`); return undefined; } };
      if (layered(file)) { this.#here(project); if (await tried(async () => { await this.photoshop.add(project, file, passing.includes(file), use); return true; })) fit += 1; continue; }
      const found = await tried(() => readPackage(file));
      this.#here(project);
      if (found?.elsewhere) await tried(() => this.#comes(name, found));
      else if (found) await tried(() => this.#build(`Opened ${name}`, found.graphics, found));
      else if (found === undefined) continue; // told above
      else if (await tried(async () => this.#addShow(file, passing.includes(file))) !== false) continue;
      else if (kindOf(name) === 'table') await tried(async () => this.#add(project, await readTables(file), passing.includes(file) ? {} : { file }, batch));
      else {
        await this.bench.step(`Added ${name}`, async ({ project }) => {
          const one = chosen(await tried(() => bring(project.folder, file)), use);
          if (one) this.#give(one);
          if (one && use && (one.use === use || one.own)) fit += 1;
          if (one?.name === BRAND) await this.agree(project);
          return [];
        });
      }
    }
    if (wrong.length) this.bench[photoshop.length ? 'sayToo' : 'say'](wrong.join(' '));
    return fit;
  }

  /** An Illustrator or PDF file that gave no layers, as it is: the agent looks at its page. Once nothing else is at
   *  work in the project. @returns {Promise<string|null>} what the person has to know */
  async #whole({ project: id, label, file, signal, use, page }) {
    const here = () => this.bench.project?.id === id;
    while (await until(() => !here() || !this.bench.working, signal)) {
      if (!here()) return null;
      let one = null;
      const { busy, error } = await this.bench.step(`Added ${label}`, async ({ project }) => {
        if (!signal.aborted) one = { ...chosen(await bring(project.folder, file), use), ...(page && { page }) };
        return [];
      }, { quiet: true });
      if (busy) continue;
      if (error) throw new Error(error);
      if (one && here()) { this.#give(one); this.bench.onChange(); }
      if (one && here() && signal.aborted) this.drop(one.name);
      return null;
    }
    return null;
  }

  /** The layers of a file, once nothing else is at work in the project.
   *  @returns {Promise<boolean>} whether they are there */
  async #layers({ project: id, label, file, signal, use }, made, about) {
    const here = () => this.bench.project?.id === id;
    while (await until(() => !here() || !this.bench.working, signal)) {
      if (!here()) return false;
      let kept = null;
      let material;
      const undo = () => kept?.fresh && fs.rm(path.join(material, kept.name), { recursive: true, force: true, maxRetries: 5 });
      const { busy, error, kept: stands } = await this.bench.step(`Added ${label}`, async ({ project }) => {
        if (signal.aborted) return [];
        material = await folderIn(project.folder);
        kept = await keepLayers(material, path.basename(file), made);
        if (signal.aborted) { await undo(); kept = null; }
        return [];
      }, { quiet: true });
      // An agent began just before it: once more, when that is done.
      if (busy) continue;
      if (error) {
        // What stands as a step is taken back with Undo.
        if (!stands) await undo();
        if (signal.aborted) return false;
        throw new Error(error);
      }
      if (!kept) return false;
      const uses = usesOfLayers(path.basename(file), about);
      const one = { name: kept.name, kind: 'layers', label, about, uses, use: use ?? uses[0] };
      if (here()) this.#give(one);
      // Taken out in the last moment: it is in the project now, and the window offers to delete it.
      if (here() && signal.aborted) this.drop(one.name);
      return true;
    }
    return false;
  }

  /** @param {string} text the address of a Google Sheet */
  async sheet(text) {
    const sheet = sheetLink(text);
    if (!sheet) throw new Error('This is not a link to a Google Sheet.');
    const { project } = this.bench;
    await this.during('Reading the Google Sheet', async () => this.#add(project, [await readTable({ sheet }, this.request)], { sheet }));
  }

  use(name, use) {
    const one = this.#given.find((given) => given.name === name);
    if (one && (one.uses ?? usesOf(name)).includes(use)) Object.assign(one, { use, guessed: false });
    this.bench.onChange();
  }

  /** A picture beside the message, for the page to show. @returns {Promise<{ src: string, width?: number, height?: number }|null>} */
  async look(name) {
    const { project } = this.bench;
    const [one] = project ? await this.#there(project, this.#given.filter((given) => given.name === name && finished(given))) : [];
    return one ? pictureFor(project.folder, finished(one)) : null;
  }

  /** Where a picture of only the graphic stands on the screen, in px of 1920 by 1080. */
  place(name, { x, y, width, height }) {
    const one = this.#given.find((given) => given.name === name);
    if (!one || ![x, y, width, height].every(Number.isInteger) || x < 0 || y < 0 || width < 1 || height < 1 || x + width > 1920 || y + height > 1080) return;
    one.place = { x, y, width, height };
    this.bench.onChange();
  }

  /** Takes something out of the message. It stays in the project, and the window says so. */
  drop(name) {
    if (this.photoshop.drop(name)) return;
    this.#dropped = this.#given.find((one) => one.name === name) ?? null;
    this.#given = this.#given.filter((one) => one.name !== name);
    this.bench.onChange();
  }

  /** Deletes the file that was just taken out of the message. Undo brings it back. */
  async erase(name) {
    if (this.#dropped?.name !== name) return;
    const { label = name } = this.#dropped;
    this.#dropped = null;
    await this.bench.step(`Deleted ${label}`, async ({ project }) => {
      await fs.rm(path.join(await folderIn(project.folder), name), { recursive: true, force: true, maxRetries: 5 });
      const links = await this.#links(project);
      const followers = Object.keys(links).filter((graphic) => partsOf(links[graphic]).some(({ table }) => table === name));
      for (const graphic of followers) {
        const { beside, ...link } = links[graphic];
        const [left] = [link, beside].filter((one) => one && one.table !== name);
        if (left) links[graphic] = left;
        else delete links[graphic];
      }
      if (followers.length) await this.#keepLinks(project, links);
      return [];
    });
  }

  // ── The brand ──

  /** @returns {Promise<{ text: string, mark: string, agreed: boolean }|null>} `agreed` when the person or an agent here wrote it, or the person took it */
  async brand({ folder, brands = [] }) {
    if (!(await brought(folder)).some(({ name }) => name === BRAND)) return null;
    const text = await fs.readFile(path.join(folder, FOLDER, BRAND), 'utf8').catch(() => null);
    if (text === null) return null;
    const mark = createHash('sha256').update(text).digest('hex');
    return { text, mark, agreed: brands.includes(mark) };
  }

  /** The brand file as it is now is the person's own. */
  async agree(project = this.bench.project) {
    const brand = await this.brand(project);
    if (brand && !brand.agreed) await this.bench.rememberFor(project.id, { brands: [...project.brands ?? [], brand.mark].slice(-50) });
    return brand;
  }

  /** The person takes the brand that came with the folder, and the next message tells the agent.
   *  @param {string} text what the window showed of it */
  async takeBrand(text) {
    const brand = await this.brand(this.bench.project);
    if (brand?.text.length > SHOWN) return this.bench.say('This file is too long for a brand. Make it shorter first.');
    if (brand?.text !== text) return this.bench.onChange();
    await this.agree();
    this.#give({ name: BRAND, kind: 'document' });
    this.bench.onChange();
  }

  /** Whether the agent asks before it makes something, for the next message. */
  ask(on) {
    this.#ask = on;
    this.bench.onChange();
  }

  /** For the message that goes out now. */
  async take(project) {
    const [given, ask] = [this.#given, this.#ask];
    this.#clear();
    return this.pack(project, given, ask);
  }

  /** @param {object[]} given what is beside a message @param {boolean} ask whether the agent asks first */
  async pack(project, given, ask) {
    const all = await brought(project.folder);
    const kept = (await this.#tables(project)).filter(({ again }) => again).map(({ name }) => name);
    const filled = this.bench.graphics.filter(({ name }) => project.sheets?.[name]).map(({ title }) => title);
    const [there, brand] = [await this.#there(project, given), await this.brand(project)];
    return {
      given, ask,
      names: there.map(({ name, label = name }) => label),
      first: materialNote(all, brand?.agreed),
      note: [givenNote(there), kept.length && keptNote(kept), filled.length && sheetNote(filled), brand && !brand.agreed && NOT_YET, ask && INTERVIEW].filter(Boolean).join('\n\n') || null,
    };
  }

  /** @param {string} id of the project, which can be out of sight by now */
  giveBack({ given, ask }, id) {
    if (this.bench.project?.id !== id) {
      const [there, asked] = this.#left.get(id) ?? [[], false];
      this.#left.set(id, [[...given, ...there], asked || ask]);
      return;
    }
    this.#given = [...given, ...this.#given];
    this.#ask ||= ask;
    this.bench.onChange();
  }

  /** What was beside a message that waits again, without what is gone.
   *  @param {{ given?: string[], brought?: { given: object[], ask: boolean } }} entry an older one has only the names
   *  @returns {Promise<{ given: object[], ask: boolean, names: string[], gone: string[] }>} */
  async again(project, { given: names = [], brought: had }) {
    const all = had ? had.given : (await brought(project.folder)).filter(({ name, kind }) => names.includes(name) && kind !== 'table');
    const given = await this.#there(project, all);
    const labels = given.map(({ name, label = name }) => label);
    return { given, ask: had?.ask ?? false, names: labels, gone: names.filter((name) => !labels.includes(name)) };
  }

  /** What came back from a message that no agent got goes with that one again, and stays beside no other.
   *  @param {{ given: object[], ask: boolean }[]} those what these messages have now */
  freed({ id }, those) {
    const free = ([given, ask]) => [given.filter(({ name }) => !those.some((one) => one.given.some((had) => had.name === name))), ask && !those.some((one) => one.ask)];
    if (this.bench.project?.id === id) [this.#given, this.#ask] = free([this.#given, this.#ask]);
    else if (this.#left.has(id)) this.#left.set(id, free(this.#left.get(id)));
  }

  /** Undo can take away a file that is beside the message. */
  async #there({ folder }, given = this.#given) {
    const all = given.length ? await brought(folder) : [];
    return given.filter(({ name }) => all.some((one) => one.name === name));
  }

  #give(one) {
    this.#dropped = null;
    // Another page of the same file.
    const before = this.#given.find(({ name }) => name === one.name)?.page;
    if (before && one.page && !before.split(' and ').includes(one.page)) one = { ...one, page: `${before} and ${one.page}` };
    this.#given = [...this.#given.filter(({ name }) => name !== one.name), one];
  }

  // ── Tables ──

  /** The rows of the table that a graphic follows, for choosing one. */
  async rows(graphic) {
    const { folder, entry } = this.bench.graphic(graphic);
    const { project } = this.bench;
    const link = (await this.#links(project))[graphic];
    if (!link) {
      const own = project.sheets?.[graphic];
      // A new one for the show is always there to be had: graphics that share a text are parted by it.
      if (own) return { sheet: { label: own.label, old: own.old === true || own.show === true } };
      return manyValues(await graphicAbout(folder, entry)) ? { many: true } : null;
    }
    try {
      const rows = await this.#rows(project, link.table);
      const { rows: each } = fill(rows, aboutPart(await graphicAbout(folder, entry), link), link);
      const at = placeOf(rows, link.row);
      return { table: link.table, rows: each.map(({ label, name, place }) => ({ label: name && !/\p{L}/u.test(label) ? [label, name.value].filter(Boolean).join(' · ') : label, place, now: place === at })) };
    } catch { return { table: link.table, rows: [] }; }
  }

  /** @param {string|null} table null lets the graphic go: its texts stay as they are */
  async follow(graphic, table) {
    const said = [];
    await this.bench.step(table ? `Table: ${table}` : 'No table', async ({ project }) => {
      const links = await this.#links(project);
      if (!table) {
        delete links[graphic];
        await this.#keepLinks(project, links);
        return [];
      }
      const { folder, entry } = this.bench.graphic(graphic);
      const was = links[graphic];
      const about = aboutPart(await graphicAbout(folder, entry), was);
      const rows = await this.#rows(project, table);
      const before = was && was.table !== table && await this.#rows(project, was.table).catch(() => [[]]);
      // A newer table with the columns of the one before takes its place, and the connection stays.
      if (before && fits(rows, about, was)) {
        links[graphic] = { ...was, table };
        const changed = await this.#renew(graphic, links[graphic], before, rows, said, { other: true });
        const more = await this.#besideToo(project, graphic, links[graphic], said);
        await this.#keepLinks(project, links);
        return changed || more ? [graphic] : [];
      }
      const link = was?.table === table ? was : { table, ...(was?.beside && { beside: was.beside }) };
      delete link.last;
      delete link.of;
      delete link.hand;
      let filled;
      try { filled = fill(rows, about, link); } catch (error) { throw new Error(`${error.message} The agent can connect them when you ask it to.`); }
      const [first] = filled.rows;
      links[graphic] = { ...link, ...(first && { row: first.mark }) };
      const values = { ...filled.values, ...first?.values };
      if (before) said.push(...stays(about, gave(before, about, was), values, await valuesOf(folder, entry)));
      // Said once: a design's sample text would stand on air beside the words of the table.
      else if (!was) said.push(...unfilled(withoutColumn(rows, about, link, filled).filter(({ field }) => !Object.hasOwn(this.bench.typedIn(graphic).fields, field)), project.sources?.[table]?.label ?? table));
      await this.#put(graphic, values);
      if (before) await this.#besideToo(project, graphic, links[graphic], said);
      await this.#keepLinks(project, links);
      return [graphic];
    });
    if (said.length) this.bench.say(said.join(' '));
  }

  /** When the first table of a graphic is one of another file now, the second goes along if that file has the same
   *  sheet. If not, the values that stay are named. Called inside a step.
   *  @returns {Promise<boolean>} whether the graphic changed */
  async #besideToo(project, graphic, link, said) {
    const { beside } = link;
    if (!beside) return false;
    const there = (await this.#tables(project)).map((one) => ({ ...project.sources?.[one.name], ...one }));
    const [old, is] = [beside.table, link.table].map((name) => there.find((one) => one.name === name));
    // All sheets of one Google Sheet are one file.
    const fileOf = (one) => one.sheet?.sheetId ?? originOf(one);
    if (!old || !is || fileOf(old) === fileOf(is)) return false;
    for (const to of there.filter((one) => fileOf(one) === fileOf(is) && sameName(old, one))) {
      const rows = await this.#rows(project, to.name);
      if (!hasNames(namesIn(rows), beside)) continue;
      const before = await this.#rows(project, old.name);
      beside.table = to.name;
      return this.#renew(graphic, beside, before, rows, said, { other: true, link });
    }
    const { folder, entry } = this.bench.graphic(graphic);
    const { fields } = aboutPart(await graphicAbout(folder, entry), link, beside);
    said.push(`Still from ${old.label}: ${list(fields.map(({ field, title }) => title ?? field))}.`);
    return false;
  }

  /** Remembers what a person wrote into a graphic that follows a table, so that a refresh leaves it.
   *  @param {() => Promise<void>} write changes the texts of the graphic */
  async byHand(project, graphic, write) {
    const { folder, entry } = this.bench.graphic(graphic);
    const before = await valuesOf(folder, entry);
    await write();
    const wrote = Object.entries(await valuesOf(folder, entry)).filter(([field, value]) => value !== before[field]);
    if (!wrote.length) return;
    const sheet = this.bench.project?.sheets?.[graphic];
    // With what its cell said last: once the spreadsheet says something else, that is the newer word. And with
    // all that was written since, because Undo goes back to an earlier one of them.
    if (sheet) await this.#keepSheet(graphic, { ...sheet, hand: { ...sheet.hand, ...Object.fromEntries(wrote.map(([field, value]) => [field, { wrote: [...new Set([sheet.hand?.[field]?.wrote ?? [], String(value)].flat())].slice(-50), over: sheet.cells?.[field] ?? sheet.hand?.[field]?.over ?? String(before[field] ?? '') }])) } });
    const links = await this.#links(project);
    if (!links[graphic]) return;
    for (const [field, value] of wrote) {
      const part = partsOf(links[graphic]).findLast(({ cells }) => cells && Object.hasOwn(cells, field)) ?? links[graphic];
      part.hand = { ...part.hand, [field]: String(value) };
    }
    await this.#keepLinks(project, links);
  }

  /** @param {number} place of the row in the table */
  async row(graphic, place) {
    const said = [];
    await this.bench.step('Another row', async ({ project }) => {
      const { folder, entry } = this.bench.graphic(graphic);
      const links = await this.#links(project);
      const rows = await this.#rows(project, links[graphic].table);
      const about = aboutPart(await graphicAbout(folder, entry), links[graphic]);
      const each = fill(rows, about, links[graphic]).rows;
      const one = each.find((row) => row.place === place);
      if (!one) throw new Error('This row is not there any more.');
      const had = gave(rows, about, links[graphic]);
      const from = Object.values(links[graphic].beside?.cells ?? {}).filter((name) => !same(one.name?.value, name) && each.some((row) => same(row.name?.value, name)));
      if (from.length) said.push(`Its values from ${this.bench.project.sources?.[links[graphic].beside.table]?.label ?? links[graphic].beside.table} are still those of ${list(from)}. Ask the agent to change that.`);
      links[graphic].row = one.mark;
      delete links[graphic].last;
      delete links[graphic].of;
      delete links[graphic].hand;
      const values = valuesFrom(rows, about, links[graphic]);
      const gone = about.fields.filter(({ field }) => had && Object.hasOwn(had, field) && !Object.hasOwn(values, field)).map(({ field, title }) => title ?? field);
      if (gone.length) said.push(`This row says nothing for ${list(gone)}, so what the row before had there stays.`);
      await this.#put(graphic, values);
      await this.#keepLinks(project, links);
      return [graphic];
    });
    if (said.length) this.bench.say(said.join(' '));
  }

  /** Where the person changes a table. One that an agent made becomes an Excel file of the person's own
   *  first, outside the project: undo in the project does not reach what they write there.
   *  @returns {Promise<{ file?: string, url?: string }>} */
  async edit(name) {
    const { project } = this.bench;
    const source = project?.sources?.[name];
    if (source?.sheet) return { url: pageOf(source.sheet) };
    const folder = this.#spreadsheets;
    if (source?.file && await fs.stat(source.file).catch(() => null)) return { file: source.file };
    if (source?.file && path.dirname(source.file) !== folder) throw new Error(`${path.basename(source.file)} is not where it was. Add it again.`);
    const file = await this.#newFile(`${project.name} ${path.parse(name).name}`, await xlsxFile(await this.#rows(project, name)));
    const sheet = await onlyIn(file);
    this.#here(project);
    await this.#from(name, { file, ...sheet }, source?.label ?? name);
    this.bench.say('Change the spreadsheet and save it. Then press Refresh here.');
    return { file };
  }

  get #spreadsheets() { return path.join(this.bench.projects.documents, SPREADSHEETS); }

  /** A spreadsheet of the person's own. It never takes the place of another one. */
  async #newFile(title, bytes) {
    await fs.mkdir(this.#spreadsheets, { recursive: true });
    for (let n = 1; ; n += 1) {
      const at = path.join(this.#spreadsheets, `${folderName(title)}${n === 1 ? '' : ` ${n}`}.xlsx`);
      try { await fs.writeFile(at, bytes, { flag: 'wx' }); return at; } catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
  }

  // ── One spreadsheet for all values of a graphic ──

  #keepSheet(graphic, sheet) { return this.bench.remember({ sheets: { ...this.bench.project.sheets, [graphic]: sheet } }); }

  /** The spreadsheet that fills a graphic, made with the values it has now when there is none.
   *  @param {boolean} [another] a new one, for a graphic that has other fields by now
   *  @returns {Promise<{ file?: string, url?: string }>} */
  async sheetFor(graphic, another = false) {
    const { project } = this.bench;
    const now = project.sheets?.[graphic];
    if (now?.show && another) return this.showSheet();
    if (now && !another) {
      if (now.show && !await fs.stat(now.file).catch(() => null)) {
        await this.#keepSheet(graphic, { ...now, old: true });
        throw new Error(`${path.basename(now.file)} is not where it was. Add it again, or press "New spreadsheet".`);
      }
      if (now.sheet) return { url: pageOf(now.sheet) };
      if (await fs.stat(now.file).catch(() => null)) return { file: now.file };
      // A colleague may still write into it. A new one in its place would go unnoticed.
      if (path.dirname(now.file) !== this.#spreadsheets) {
        // Brings the button.
        await this.#keepSheet(graphic, { ...now, old: true });
        throw new Error(`${path.basename(now.file)} is not where it was. Add it again, or press "New spreadsheet".`);
      }
    }
    const { folder, entry } = this.bench.graphic(graphic);
    const { title } = this.bench.graphics.find((one) => one.name === graphic);
    const file = await this.#newFile(`${project.name} ${title}`, await valueFile(await graphicAbout(folder, entry)));
    const sheet = await onlyIn(file);
    this.#here(project);
    await this.#keepSheet(graphic, { file, ...sheet, label: path.basename(file) });
    this.bench.say('Fill in the spreadsheet and save it. Then press Refresh here.');
    return { file };
  }

  /** Reads the values of a graphic from its spreadsheet. */
  async refreshFrom(graphic) {
    const { project } = this.bench;
    const sheets = project.sheets ?? {};
    if (sheets[graphic]?.show) return this.refreshShow();
    const { label, without, cells: _, ...source } = sheets[graphic] ?? {};
    if (!canRead(source)) throw new Error('Creator does not know where this spreadsheet is. Add it again.');
    await this.during('Reading the spreadsheet', async () => {
      const read = await readTable(source, this.request);
      this.#here(project);
      // One spreadsheet can fill all graphics of a set, and then it is read for all of them.
      const same = ({ name, elsewhere }) => name === graphic || (!elsewhere && without && sheets[name]?.without && sameSource(sheets[name], source, read));
      await this.#fillFrom(this.bench.graphics.filter(same).map(({ name }) => name), read, { file: source.file, sheet: source.sheet, ...sheetIn(read), label });
    });
  }

  /** @param {string[]} graphics
   *  @param {object} source
   *  @param {string[]} [said] what the person has to know already
   *  @param {Record<string, string[]>} [set] for the spreadsheet of a set: what each graphic does not find in it, such as a clock */
  async #fillFrom(graphics, read, source, said = [], set) {
    await this.bench.step(`Refreshed ${source.label}`, async () => {
      const was = await this.#filled();
      const changed = [];
      const heard = new Set();
      for (const graphic of graphics) {
        const told = [];
        if (await this.#fill(graphic, read, source, told, set?.[graphic])) changed.push(graphic);
        const { title } = this.bench.graphics.find((one) => one.name === graphic);
        // What is wrong with the spreadsheet itself is the same for each graphic.
        for (const one of told.filter((each) => !heard.has(each))) {
          heard.add(one);
          said.push(graphics.length > 1 ? `${title}: ${one}` : one);
        }
      }
      if (!changed.length && !said.length) said.push(`Nothing new in ${source.label}.`);
      said.push(...await this.#still(was, read.rows));
      return changed;
    });
    if (said.length) this.bench.say(said.join(' '));
  }

  /** Called inside a step. @param {string[]} said gets what the person has to know
   *  @param {string[]} [set] what this graphic of a set does not find in the spreadsheet of the set
   *  @returns {Promise<boolean>} whether the graphic changed */
  async #fill(graphic, read, { file, sheet, label, ...at }, said, set) {
    const { folder, entry } = this.bench.graphic(graphic);
    const about = await graphicAbout(folder, entry);
    const { values, unknown, missing: gone, problems } = await sheetValues(about, read);
    const now = await valuesOf(folder, entry);
    const { hand = {}, ...before } = this.bench.project.sheets?.[graphic] ?? {};
    const cells = { ...values };
    const without = set ?? before.without;
    const missing = gone.filter((one) => !without?.includes(one));
    const { kept, named } = byHandStill(hand, now, cells);
    for (const [field] of kept) delete values[field];
    if (named.length) said.push(`Changed by hand, so it stays: ${list(named.map(([field]) => about.fields.find((one) => one.field === field)?.title ?? field))}.`);
    if (missing.length) said.push(`Not in the spreadsheet: ${list(missing.length > 4 ? [...missing.slice(0, 3), `${missing.length - 3} more`] : missing)}. They stay as they were. "New spreadsheet" makes one with every value.`);
    if (unknown.length) said.push(`${errorIn(read)}, so ${list(unknown.map((field) => about.fields.find((one) => one.field === field)?.title ?? field))} ${unknown.length === 1 ? 'stays' : 'stay'} as before.`);
    said.push(...problems.map((one) => `${one}.`));
    // One that was pasted has no place to read it from again. Then the one from before stays.
    const from = file ? { file, ...sheetIn(at), label } : sheet ? { sheet, label } : before.label && { ...before, old: undefined };
    if (from) await this.#keepSheet(graphic, { ...from, cells: { ...(samePlace(before, from) && before.cells), ...cells }, ...(without && { without }), ...(missing.length && { old: true }), ...(kept.length && { hand: Object.fromEntries(kept) }) });
    return this.#put(graphic, values);
  }

  // ── One spreadsheet for the whole show ──

  /** The file of the show and the graphics that it fills. */
  #showFile({ sheets = {} }) {
    const mine = Object.entries(sheets).filter(([, { show }]) => show);
    return mine.length ? { file: mine[0][1].file, label: mine[0][1].label, fills: mine.map(([name]) => name) } : null;
  }

  /** The graphics with what has to be known to fill them. One from elsewhere is filled by nothing here. */
  #known(names) {
    return Promise.all(this.bench.graphics.filter(({ name, elsewhere }) => !elsewhere && (!names || names.includes(name))).map(async ({ name, title }) => {
      const { folder, entry } = this.bench.graphic(name);
      return { name, title, about: await graphicAbout(folder, entry) };
    }));
  }

  /** What the file of the show would change now.
   *  @param {string[]} names the graphics that it may fill */
  async #planShow(project, file, names) {
    const label = path.basename(file);
    const book = await readShowBook(await bytesOf(file));
    if (!book) throw new Error(`${label} is not a spreadsheet for a show any more. Make a new one.`);
    if (book.id !== project.id) throw new Error(`${label} was made for another project. Make a new one for this project.`);
    const links = await this.#links(project);
    // The file knows a graphic by the folder that it had then. A version that was chosen has the folder of another one now.
    const then = (name) => project.sheets?.[name]?.as ?? name;
    const now = new Map(this.bench.graphics.map(({ name }) => [then(name), name]));
    const uses = book.uses.map((use) => ({ ...use, graphic: now.get(use.graphic) ?? null }));
    const used = names.filter((name) => uses.some(({ graphic }) => graphic === name));
    const graphics = await this.#known(used.filter((name) => !links[name]));
    const plan = await planShowBook({ ...book, uses }, graphics);
    const sheets = {};
    const said = [...plan.said];
    const tabled = used.filter((name) => links[name]);
    if (tabled.length) said.push(`${list(tabled.map((name) => `${this.#titleOf(name)} (${project.sources?.[links[name].table]?.label ?? links[name].table})`))} ${tabled.length === 1 ? 'follows another table, so it stays' : 'follow other tables, so they stay'}.`);
    const gone = [...new Set(book.uses.filter(({ graphic }) => !now.has(graphic)).map(({ title }) => title))];
    if (gone.length) said.push(`${list(gone)} ${gone.length === 1 ? 'is' : 'are'} in the spreadsheet, but not in the project any more.`);
    for (const { name, title, about } of graphics) {
      const { hand = {}, as, ...before } = project.sheets?.[name] ?? {};
      // What a cell said last is kept while it cannot be read.
      const cells = plan.held.get(name);
      const { kept, named } = byHandStill(hand, Object.fromEntries(about.fields.map(({ field, value }) => [field, value])), cells);
      const values = plan.values.get(name);
      for (const [field] of kept) delete values[field];
      if (named.length) said.push(`${title} keeps what was changed by hand: ${list(named.map(([field]) => about.fields.find((one) => one.field === field)?.title ?? field))}.`);
      sheets[name] = { file, label, show: true, cells: { ...(before.file === file && before.cells), ...cells }, ...(as && { as }), ...(plan.lacks.includes(name) && { old: true }), ...(kept.length && { hand: Object.fromEntries(kept) }) };
    }
    /** Graphics that took a table from a sheet of their own, by those that share one. */
    const beside = book.apart.map(({ at, graphic }) => ({ name: now.get(graphic), like: uses.filter((use) => use.kind === 'list' && use.at === at).map((use) => use.graphic) })).filter(({ name }) => name);
    return { ...plan, said, sheets, tabled, beside };
  }

  #question(text, answers, given = {}) {
    this.#asks = { text, answers, given };
    this.bench.onChange();
  }

  /** Makes the spreadsheet for the show, or a new one.
   *  @param {string} [answer] to what was asked before
   *  @returns {Promise<{ file: string } | null>} null when something is asked first */
  async showSheet(answer) {
    const { project } = this.bench;
    const given = { ...this.#asks?.given, ...(['take', 'leave'].includes(answer) && { own: answer }), ...(answer === 'new' && { sure: true }) };
    this.#asks = null;
    if (answer === 'no') { this.bench.onChange(); return null; }
    if (answer === 'sorted') { await this.refreshShow(true, given.copy); return null; }
    const now = this.#showFile(project);
    if (now && !given.sure) {
      let plan;
      try { plan = await this.#planShow(project, now.file, now.fills); } catch (error) {
        this.#question(`${inWords(error)} What was typed in it and not read yet does not come into a new one.`, [['new', 'New spreadsheet'], ['no', 'Cancel']], given);
        return null;
      }
      if ([...plan.values.values()].some((values) => Object.keys(values).length)) throw new Error(`${now.label} has words that are not here yet. Press "Refresh" first.`);
    }
    const links = await this.#links(project);
    const sheets = project.sheets ?? {};
    const all = await this.#known();
    const own = all.filter(({ name }) => sheets[name] && !sheets[name].show && !links[name]);
    if (own.length && !given.own) {
      this.#question(`${list(own.map(({ title }) => title))} ${own.length === 1 ? 'has a spreadsheet of its own' : 'have spreadsheets of their own'}.`, [['take', 'Take them into this one'], ['leave', 'Leave them out'], ['no', 'Cancel']], given);
      return null;
    }
    const said = [];
    const out = new Set(all.filter(({ name }) => links[name]).map(({ name }) => name));
    if (out.size) said.push(`${list(all.filter(({ name }) => out.has(name)).map(({ name, title }) => `${title} (${project.sources?.[links[name].table]?.label ?? links[name].table})`))} ${out.size === 1 ? 'follows another table and is' : 'follow other tables and are'} not in it.`);
    if (given.own === 'leave') for (const { name } of own) out.add(name);
    if (given.own === 'take') {
      // What was typed there and not read yet comes along. The spreadsheet of a set comes whole or not at all.
      const groups = [...Map.groupBy(own, ({ name }) => (sheets[name].without ? sheets[name].file ?? sheets[name].sheet?.sheetId : name)).values()];
      const reads = [];
      for (const group of groups) {
        const { label, without: _, hand: __, old: ___, cells: ____, ...source } = sheets[group[0].name];
        try {
          if (!canRead(source)) throw new Error(`Creator does not know where ${label} is.`);
          const read = await readTable(source, this.request);
          reads.push({ group, read, from: { file: source.file, sheet: source.sheet, ...sheetIn(read), label } });
        } catch (error) {
          for (const { name } of group) out.add(name);
          said.push(`${list(group.map(({ title }) => title))} ${group.length === 1 ? 'is' : 'are'} not in it. ${inWords(error)}`);
        }
      }
      this.#here(project);
      await this.bench.step('Read the spreadsheets of the graphics', async () => {
        const changed = [];
        for (const { group, read, from } of reads) {
          for (const { name, title } of group) {
            const told = [];
            if (await this.#fill(name, read, from, told)) changed.push(name);
            said.push(...told.map((one) => `${title}: ${one}`));
          }
        }
        return changed;
      });
    }
    this.#here(project);
    const { bytes, fills, said: about } = await makeShowBook({ id: project.id, graphics: (await this.#known()).filter(({ name }) => !out.has(name)) });
    if (!fills.length) throw new Error('No graphic here has a text for a spreadsheet.');
    const file = await this.#newFile(`${project.name} show`, bytes);
    this.#here(project);
    const label = path.basename(file);
    const others = Object.entries(this.bench.project.sheets ?? {}).filter(([name, { show }]) => !show && !fills.includes(name));
    // What was written by hand stands in the cells now.
    const { sheets: mine } = await this.#planShow({ ...this.bench.project, sheets: {} }, file, fills);
    this.#here(project);
    await this.bench.remember({ sheets: { ...Object.fromEntries(others), ...mine } });
    this.bench.say(['Fill in the spreadsheet and save it. Then press Refresh here.', ...about, ...said].join(' '));
    return { file };
  }

  /** Reads the spreadsheet of the show into all its graphics, as one step.
   *  @param {boolean} [sorted] the person knows that words stand in other rows now
   *  @param {string} [copy] another file of this show, which takes the place of the one before */
  async refreshShow(sorted = false, copy) {
    const { project } = this.bench;
    const now = this.#showFile(project);
    const file = copy ?? now?.file;
    if (!file) throw new Error('There is no spreadsheet for this show yet.');
    const label = path.basename(file);
    this.#asks = null;
    await this.during('Reading the spreadsheet', async () => {
      const links = await this.#links(project);
      // Another graphic can have the folder name of one that was removed. So a copy fills those that the file before filled.
      const mine = now?.fills ?? this.bench.graphics.filter(({ name }) => !links[name] && !project.sheets?.[name]).map(({ name }) => name);
      const plan = await this.#planShow(project, file, mine);
      this.#here(project);
      if (plan.sorted && !sorted) return this.#question(`Several texts in ${label} stand in the rows of others. Were the rows sorted without their numbers? Nothing was changed.`, [['sorted', 'Use them as they are'], ['no', 'Cancel']], { copy });
      await this.bench.step(`Refreshed ${label}`, async () => {
        const was = await this.#filled();
        const before = new Map(await Promise.all(Object.keys(plan.sheets).map(async (name) => { const { folder, entry } = this.bench.graphic(name); return [name, await valuesOf(folder, entry)]; })));
        const said = [];
        const changed = [];
        for (const [name, values] of plan.values) if (Object.keys(values).length && await this.#put(name, values)) changed.push(name);
        const { sheets = {} } = this.bench.project;
        const rest = Object.entries(sheets).filter(([name, { show }]) => !show || plan.tabled.includes(name)).map(([name, sheet]) => [name, sheet.show ? { ...sheet, file, label } : sheet]);
        await this.bench.remember({ sheets: { ...Object.fromEntries(rest), ...plan.sheets } });
        if (changed.length) said.push(`Changed ${list(changed.map((name) => this.#titleOf(name)))}.`);
        const rundown = await readRundown(project.folder).catch(() => null);
        const cues = [];
        const news = [];
        for (const name of changed) {
          const { folder, entry } = this.bench.graphic(name);
          const is = await valuesOf(folder, entry);
          cues.push(...stillSaying(rundown, this.#titleOf(name), before.get(name), is));
          for (const [field, value] of Object.entries(is)) if (value !== before.get(name)[field]) news.push(`“${before.get(name)[field] ?? ''}” is “${value}” now`);
        }
        // An older copy brings old words back, so they are told.
        if (copy && now && copy !== now.file && news.length) { const each = [...new Set(news)]; said.push(`${each.slice(0, 5).join(', ')}${each.length > 5 ? `, and ${each.length - 5} more` : ''}.`); }
        said.push(...plan.said);
        for (const { name, like } of plan.beside) if (!changed.includes(name) && like.some((one) => changed.includes(one))) said.push(`${this.#titleOf(name)} shows this table too, but is typed apart, and nothing changed there.`);
        const missing = (await this.#known(this.bench.graphics.map(({ name }) => name).filter((name) => !links[name] && !this.bench.project.sheets?.[name]))).filter(({ about }) => typedIn(about).length).map(({ title }) => title);
        if (missing.length) said.push(`Not in the spreadsheet: ${list(missing)}.`);
        for (const { label: cue, text } of cues.slice(0, 3)) said.push(`The cue “${cue}” still says “${text}”.`);
        if (cues.length > 3) said.push(`${cues.length - 3} more cues still say old texts.`);
        said.push(...await this.#still(was, [...plan.held.values()].map((held) => Object.values(held).map(String)), Object.keys(plan.sheets)));
        const sent = new Set(Object.values(project[REMEMBERED.sent] ?? {}).flatMap(({ cues = [] }) => cues.map(({ graphic }) => graphic)));
        if (changed.some((name) => sent.has(this.#titleOf(name)))) said.push('Playout still has the old words, and an update leaves its cues as they are. Change them there, or use “Add again” in “Export”.');
        this.bench.say(said.length ? said.join(' ') : `Nothing new in ${label}.`);
        return changed;
      }, { even: Boolean(copy) });
    });
  }

  /** A person brings such a file: the one that is known already, or another copy of it.
   *  @returns {Promise<false | void>} false for any other file */
  async #addShow(file, passing) {
    if (!/\.xlsx$/i.test(file) || !await readShowBook(await bytesOf(file).catch(() => Buffer.alloc(0))).catch(() => true)) return false;
    if (passing) throw new Error('A pasted spreadsheet for a show cannot be read again. Add the file itself.');
    const now = this.#showFile(this.bench.project);
    const same = now && path.relative(now.file, file) === '';
    await this.refreshShow(false, same ? undefined : file);
  }

  /** The person brings such a spreadsheet, as a file or as a Google Sheet.
   *  @returns {Promise<string>} the graphic that it was made for */
  async #madeFor(project, read, source) {
    const sheets = project.sheets ?? {};
    const same = (one) => sameSource(one, source, read);
    const titles = (rows) => rows.map(([first = '']) => first.trim().toLowerCase()).filter(Boolean);
    const all = titles(read.rows);
    const fits = [];
    let mine = null;
    for (const { name, title } of this.bench.graphics.filter(({ elsewhere }) => !elsewhere)) {
      const { folder, entry } = this.bench.graphic(name);
      const about = await graphicAbout(folder, entry);
      const { values, missing } = await sheetValues(about, read);
      const known = titles(valueRows(about));
      const used = all.filter((one) => known.includes(one)).length;
      if (!Object.keys(values).length) continue;
      if (same(sheets[name])) mine ??= { name };
      // A small graphic with a "Title" finds one in every spreadsheet, and knows none of its other rows. In a
      // larger one the person can have rows of their own.
      if (!missing.length && (used > 3 || used * 2 >= all.length)) fits.push({ name, title, used });
    }
    const most = Math.max(...fits.map(({ used }) => used));
    const best = fits.filter(({ used }) => used === most);
    if (best.length === 1) mine ??= best[0];
    if (!mine && best.length) throw new Error(`${read.name} fits ${list(best.map(({ name, title }) => (best.some((one) => one.name !== name && one.title === title) ? name : title)))}. Keep one of them, then add it again.`);
    if (!mine) throw new Error(`${read.name} was made for another graphic, or this one has other values by now.`);
    return mine.name;
  }

  /** The spreadsheet of a set, brought by the person: it goes to every graphic that finds most of its values in it.
   *  @returns {Promise<boolean>} whether there is one */
  async #connectSet(project, read, source, said) {
    const set = {};
    for (const { name } of this.bench.graphics.filter(({ elsewhere }) => !elsewhere)) {
      const { folder, entry } = this.bench.graphic(name);
      const { values, missing } = await sheetValues(await graphicAbout(folder, entry), read);
      const found = Object.keys(values).length;
      if (found && found >= missing.length) set[name] = missing;
    }
    if (!Object.keys(set).length) return false;
    this.#here(project);
    await this.#fillFrom(Object.keys(set), read, { ...source, ...sheetIn(read), label: read.name }, said, set);
    return true;
  }

  /** Reads a table again from where it came from, and with it all others from the same Excel file. The second tables of
   *  the graphics that follow it come along: their button names only the first. */
  async refresh(name) {
    const { project } = this.bench;
    const source = project?.sources?.[name];
    if (!canRead(source)) throw new Error('Creator does not know where this table came from. Add it again.');
    await this.during('Reading the table', async () => {
      const there = (await this.#tables(project)).map((one) => one.name);
      const names = [];
      const reads = [];
      const read = async (first) => {
        const from = project.sources[first];
        const all = [first, ...from.file ? there.filter((one) => one !== first && project.sources[one]?.file && path.relative(project.sources[one].file, from.file) === '') : []];
        const got = from.file ? await readTables(from.file, all.map((one) => sheetIn(project.sources[one]))) : [await readTable(from, this.request)];
        names.push(...all);
        reads.push(...got);
      };
      await read(name);
      const seconds = Object.values(await this.#links(project)).map(partsOf).filter((parts) => parts.some(({ table }) => table === name)).flat().map(({ table }) => table);
      const lost = [];
      for (const one of new Set(seconds)) {
        if (names.includes(one) || !there.includes(one) || !canRead(project.sources[one])) continue;
        try { await read(one); } catch (error) { lost.push(`${project.sources[one].label ?? one} could not be read, so its values stay. ${inWords(error)}`); }
      }
      this.#here(project);
      if (reads.every(({ problem }) => problem)) throw new Error([...reads.slice(0, 3).map(({ problem }) => problem), ...(reads.length > 3 ? [`${reads.length - 3} more sheets cannot be read either.`] : [])].join(' '));
      const said = lost;
      const title = reads[0].file ?? reads[0].name;
      await this.bench.step(`Refreshed ${title}`, async ({ project }) => {
        const was = await this.#filled();
        const { changed, fresh } = await this.#again(project, reads.map((read, i) => ({ name: names[i], read, source: { file: project.sources[names[i]].file, sheet: project.sources[names[i]].sheet, ...sheetIn(read) } })), said);
        if (!fresh && !said.length) said.push(`Nothing new in ${title}.`);
        said.push(...await this.#still(was));
        return changed;
      });
      if (said.length) this.bench.say(said.join(' '));
    });
  }

  /** Tables that were added before are read again. The others get names of their own.
   *  @param {object[]} found all tables of one file, or one Google Sheet
   *  @param {object[]} [batch] what the same press added before it */
  async #add(project, found, source, batch = []) {
    const reads = found.filter(({ rows }) => rows);
    if (!reads.length) throw new Error((found.find(({ blank }) => !blank) ?? found[0]).problem);
    const said = found.filter(({ problem, blank }) => problem && !blank).map(({ problem }) => problem);
    if (reads.length === 1 && isSetSheet(reads[0].rows) && await this.#connectSet(project, reads[0], source, said)) return;
    // A sheet with the values of one graphic goes to that graphic, and is no table.
    const fills = new Map();
    for (const read of reads.filter(({ rows }) => isValueSheet(rows))) {
      try {
        const graphic = await this.#madeFor(project, read, source);
        if (!fills.has(graphic)) fills.set(graphic, read);
        else said.push(`${read.name} is for the same graphic as ${fills.get(graphic).name}, so it was left out.`);
      } catch (error) {
        if (reads.length === 1) throw error;
        said.push(error.message);
      }
    }
    const filling = ([graphic, read]) => [graphic, read, { ...source, ...sheetIn(read), label: read.name }];
    if (reads.length === 1 && fills.size) {
      this.#here(project);
      const [graphic, read, from] = filling([...fills][0]);
      return this.#fillFrom([graphic], read, from, said);
    }
    const all = project.sources ?? {};
    const tables = await this.#tables(project);
    const before = await this.#before(tables.filter(({ name }) => all[name]).map(({ name }) => ({ ...all[name], name })), reads, source);
    const labels = tables.map(({ label }) => label.toLowerCase());
    const taken = (label) => labels.includes(label.toLowerCase());
    const goes = [];
    for (const read of reads.filter(({ rows }) => !isValueSheet(rows))) {
      const fits = before.filter(({ name }) => !goes.some((one) => one.name === name));
      // The one with the name of the sheet is nearer than one that only was the first.
      const there = fits.find(({ tab }) => tab !== undefined && tab === read.tab) ?? fits.find((one) => sameSheet(one, read)) ?? null;
      // Two with one name are told apart by their folder, or else by a number.
      let label = there ? there.label ?? read.name : read.name;
      if (!there && taken(label) && source.file) label = `${read.name} (${path.basename(path.dirname(source.file))})`;
      for (let n = 2; !there && taken(label); n += 1) label = `${read.name} (${n})`;
      labels.push(label.toLowerCase());
      const only = read.only && (there?.tab === undefined || there.only);
      goes.push({ name: there?.name ?? null, read, label, source: { ...source, ...sheetIn({ tab: read.tab, only }) } });
    }
    this.#here(project);
    if (!goes.length && !fills.size) throw new Error(said.join(' '));
    const known = goes.filter(({ name }) => name);
    const again = known.length === goes.length;
    const title = reads[0].file ?? reads[0].name;
    await this.bench.step(`${again ? 'Refreshed' : 'Added'} ${title}`, async ({ project }) => {
      const was = await this.#filled();
      const { changed, fresh } = await this.#again(project, known, said);
      for (const one of fills) {
        const [graphic, read, from] = filling(one);
        if (await this.#fill(graphic, read, from, said)) changed.push(graphic);
      }
      if (again && !fresh && !changed.length && !said.length) said.push(`Nothing new in ${title}.`);
      said.push(...await this.#still(was));
      for (const one of goes.filter(({ name }) => !name)) {
        const { file = one.read.name, tab, only } = one.read;
        const name = await keepTable(project.folder, tab === undefined || only ? file : `${path.parse(file).name} ${tab}`, toCsv(one.read.rows));
        await this.#from(name, one.source, one.label);
        one.name = name;
        if (one.read.broken) said.push(`${one.label}: ${errorIn(one.read)}, so ${one.read.broken.cells.length === 1 ? 'it counts' : 'they count'} as empty.`);
      }
      return [...new Set(changed)];
    });
    // One that graphics follow already was only read again.
    const names = goes.map(({ name }) => name).filter(Boolean);
    const links = Object.values(await this.#links(project)).flatMap(partsOf);
    if (names.length && !links.some(({ table }) => names.includes(table))) {
      const mine = { tables: names, before: (await this.#tables(project)).map(({ name }) => name).filter((name) => !names.includes(name)) };
      const olds = (await this.#matches(project, [mine])).flatMap(({ name, instead }) => instead.map((old) => ({ ...old, by: name })));
      // One that fits nothing leaves the question about another file open.
      if (olds.some(({ differs }) => !differs.length)) {
        // It takes the place of the questions about the same files. One about another file stays.
        const known = project.newer ?? [];
        const asked = (all) => all.flatMap(({ instead }) => instead).filter(({ differs }) => !differs.length).map(({ id }) => id);
        const now = asked(await this.#matches(project, [mine]));
        const others = [];
        for (const one of known) if (batch.includes(one) || asked(await this.#matches(project, [one])).some((id) => !now.includes(id))) others.push(one);
        batch.push(mine);
        await this.bench.rememberFor(project.id, { newer: [...others, mine] });
      }
      for (const { name, by, differs } of olds) if (differs.length) said.push(`The graphics still follow ${name}. In ${by} these sheets are missing or have other names: ${list(differs)}.`);
    }
    for (const { name, label, read } of goes) if (name) this.#give({ name, label, kind: 'table', columns: read.rows[0].filter((one) => one.trim()), rows: read.rows.length - 1 });
    if (said.length) this.bench.say(said.join(' '));
    else this.bench.onChange();
  }

  /** The tables that came from the same file or Google Sheet before. */
  async #before(tables, [read], source) {
    if (source.sheet) return tables.filter(({ sheet }) => sheet?.sheetId === source.sheet.sheetId && sheet.gid === source.sheet.gid);
    if (!source.file) {
      const file = (read.file ?? read.name).toLowerCase();
      return tables.filter(({ sheet, file: at, label = '', tab }) => !sheet && !at && [file, `${file}, ${tab?.toLowerCase()}`].includes(label.toLowerCase()));
    }
    const at = (place) => tables.filter(({ sheet, file }) => !sheet && file && path.relative(file, place) === '');
    const here = at(source.file);
    if (here.length) return here;
    // A file that was moved is the same one. Two with one name in two folders are not.
    for (const { sheet, file } of tables) if (!sheet && file && path.basename(file).toLowerCase() === path.basename(source.file).toLowerCase() && !await fs.stat(file).catch(() => null)) return at(file);
    return [];
  }

  /** What was read for one project does not go into another one that was opened in the meantime. */
  #here(project) {
    if (this.bench.project !== project) throw new Error('You left the project before this was read, so nothing was added.');
  }

  #from(name, source, label) {
    return this.bench.remember({ sources: { ...this.bench.project.sources, [name]: { ...source, label } } });
  }

  /** Puts new readings in the place of tables, and what changed into the graphics that follow them.
   *  Called inside a step.
   *  @param {{ name: string, read: object, source: object }[]} tables
   *  @param {string[]} said gets what the person has to know
   *  @returns {Promise<{ changed: string[], fresh: boolean }>} the graphics that changed, and whether a table did */
  async #again(project, tables, said) {
    const links = await this.#links(project);
    const had = JSON.stringify(links);
    const changed = [];
    let fresh = false;
    for (const { name, read, source } of tables) {
      const followers = Object.entries(links).filter(([graphic]) => this.bench.graphics.some((one) => one.name === graphic)).flatMap(([graphic, link]) => partsOf(link).filter(({ table }) => table === name).map((part) => [graphic, part, link]));
      const titles = () => list([...new Set(followers.map(([graphic]) => this.#titleOf(graphic)))]);
      if (read.problem) {
        said.push(`${read.problem}${followers.length ? ` What it had stays in ${titles()}.` : ''}`);
        continue;
      }
      const before = await this.#rows(project, name).catch(() => [[]]);
      // All or nothing: with a part of the table, new and old numbers would be on air beside each other.
      if ((await Promise.all(followers.map(([graphic, part, link]) => this.#unknown(graphic, part, link, read, before)))).some(Boolean)) {
        said.push(`${read.name}: ${errorIn(read)}, so nothing was taken from it. What it had stays in ${titles()}.`);
        continue;
      }
      await this.#from(name, source, project.sources[name].label);
      const text = toCsv(read.rows);
      if (text === toCsv(before)) continue;
      fresh = true;
      for (const [graphic, part, link] of followers) if (await this.#renew(graphic, part, before, read.rows, said, { link }) && !changed.includes(graphic)) changed.push(graphic);
      await writeWhole(path.join(await folderIn(project.folder), name), text);
    }
    if (JSON.stringify(links) !== had) await this.#keepLinks(project, links);
    return { changed, fresh };
  }

  async #unknown(graphic, part, link, read, before) {
    if (!read.broken) return false;
    const { folder, entry } = this.bench.graphic(graphic);
    return isUnknown(read, aboutPart(await graphicAbout(folder, entry), link, part), part, before);
  }

  /** The texts of all graphics now, without numbers and colors. Of a menu all that it offers: a team can be a choice there. */
  async #texts() {
    return Object.fromEntries(await Promise.all(this.bench.graphics.filter(({ elsewhere }) => !elsewhere).map(async ({ name }) => {
      try { const { folder, entry } = this.bench.graphic(name); const { fields } = await graphicAbout(folder, entry); return [name, Object.fromEntries(fields.filter(({ ftype }) => ['textfield', 'textarea', 'dropdown'].includes(ftype)).map(({ field, ftype, value, items }) => [field, ftype === 'dropdown' ? (items ?? []).map((one) => one.text).join('\n') : value]))]; } catch { return [name, {}]; }
    })));
  }

  /** What is there before a spreadsheet is read again: the texts of all graphics, and those that came from one. */
  async #filled() {
    const { project } = this.bench;
    const texts = await this.#texts();
    const sheets = Object.keys(project.sheets ?? {}).flatMap((graphic) => Object.values(texts[graphic] ?? {}));
    return { texts, read: [...await this.#used(), sheets] };
  }

  /** The rows of all tables that graphics follow. */
  async #used() {
    const { project } = this.bench;
    const used = new Set(Object.values(await this.#links(project)).flatMap(partsOf).map(({ table }) => table));
    return (await Promise.all([...used].map((name) => this.#rows(project, name).catch(() => [])))).flat();
  }

  /** Names the graphics that still show a text which a spreadsheet has just replaced in another one.
   *  @param {string[][]} [read] a spreadsheet that is not one of the tables
   *  @param {string[]} [cells] the graphics that the spreadsheet for the show fills */
  async #still(was, read = [], cells = []) {
    const all = stillThere(was.texts, await this.#texts(), was.read, [...read, ...await this.#used()], Object.keys({ ...await this.#links(this.bench.project), ...this.bench.project.sheets }), cells);
    const more = all.length > 3 ? [`${all.length - 3} more old texts are still in other graphics.`] : [];
    return [...all.slice(0, 3).map(({ text, graphics }) => `“${text}” is still in ${list(graphics.map((one) => this.#titleOf(one)))}.`), ...more];
  }

  /** Puts values into a graphic. Its only cue in the running order says the new ones too, where it said the old: a
   *  show goes to Studio with the words of its cues. Called inside a step.
   *  @returns {Promise<boolean>} whether the graphic changed */
  async #put(graphic, values) {
    const { folder, entry } = this.bench.graphic(graphic);
    const was = await valuesOf(folder, entry);
    if (!await setValues(folder, entry, values)) return false;
    const title = this.#titleOf(graphic);
    const is = await valuesOf(folder, entry);
    if (this.bench.graphics.filter((one) => one.title === title).length !== 1) return true;
    await follow(this.bench.project.folder, (rundown) => rewritten(rundown, title, was, is));
    await this.keepStill(this.bench.project, title, was, is);
    return true;
  }

  /** "Export" names the cues that still say a replaced text: by then the person may have forgotten. */
  async keepStill(project, title, was, is) {
    const still = stillSaying(await readRundown(project.folder).catch(() => null), title, was, is).map((one) => ({ title, ...one }));
    if (still.length) await this.bench.rememberFor(project.id, { [REMEMBERED.still]: [...project[REMEMBERED.still] ?? [], ...still].slice(-100) });
  }

  #titleOf(graphic) { return this.bench.graphics.find((one) => one.name === graphic)?.title ?? graphic; }

  /** Puts what a newer reading changed into one graphic. Called inside a step.
   *  @param {object} part is changed: it keeps the last values for as long as the row of the graphic is gone
   *  @param {string[]} said gets what the person has to know
   *  @param {object} [how]
   *  @param {boolean} [how.other] whether it is another table, and not a new reading of the same one
   *  @param {object} [how.link] the connection of the graphic that this is a part of
   *  @returns {Promise<boolean>} whether the graphic changed */
  async #renew(graphic, part, before, after, said, { other = false, link = part } = {}) {
    const title = this.#titleOf(graphic);
    let from = null;
    try {
      const { folder, entry } = this.bench.graphic(graphic);
      const about = aboutPart(await graphicAbout(folder, entry), link, part);
      // Kept for as long as nothing is taken, and with it whom the graphic shows.
      const showed = part.last;
      const had = gave(before, about, part);
      if (had) Object.assign(part, { last: had, of: meantBy(part) });
      from = nameIn(before, about, part);
      const held = await valuesOf(folder, entry);
      const { row, was, now: is, there } = followedRow(before, after, about, part, other);
      // Another one's numbers beside a name that was typed here would be on air as one.
      const typed = was && Object.entries(had ?? showed ?? {}).some(([field, value]) => same(value, was) && part.hand?.[field] === String(held[field] ?? '') && held[field] && held[field] !== value && !same(held[field], is));
      if (typed || (was && Object.values(link.beside?.cells ?? {}).some((name) => same(name, was)))) throw new Error(`Its row shows ${is} now and not ${was}, and ${typed ? 'the name on it was typed by hand' : `another table gives it the values of ${was}`}. Choose a row again.`);
      const next = row ? { ...part, row } : part;
      const now = valuesFrom(after, about, next);
      const name = from ? null : nameIn(after, about, next);
      if (name && !had && Object.entries(part.hand ?? {}).some(([field, wrote]) => same(now[field], name.value) && wrote === held[field] && !same(wrote, name.value))) throw new Error(`Its row shows ${name.value} now, the name on it was typed by hand, and the table before is not there to compare. Choose a row again.`);
      const { values, kept } = changedValues(before, after, about, part, held, next);
      if (row) part.row = row;
      delete part.last;
      delete part.of;
      const wrote = await this.#put(graphic, values);
      // Beside the values of another table, what was typed is named also when both tables say the same.
      if (other) for (const { field, title } of about.fields) if (part.hand?.[field] === String(held[field] ?? '') && now[field] !== undefined && now[field] !== part.hand[field] && !kept.includes(title ?? field)) kept.push(title ?? field);
      // A table of one row, such as the match of today, has nobody else in it.
      if (was && Math.max(before.length, after.length) > 2) said.push(`${title} shows ${is} now. It was ${was}.${there ? ` Choose the row of ${was} to follow it.` : ''}`);
      if (kept.length) said.push(`${title} keeps what was changed by hand: ${list(kept)}.`);
      if (had || other) said.push(...stays(about, had, now, held).map((one) => `${title}: ${one}`));
      return wrote;
    } catch (error) {
      if (error.twice) part.row = { ...part.row, twice: true };
      if (from) part.row = { ...part.row, from };
      const { label = part.table } = this.bench.project.sources?.[part.table] ?? {};
      said.push(`${link.beside ? `${title}: what comes from ${label}` : title} stays as it was. ${inWords(error)}`);
      return false;
    }
  }

  // ── A newer file with another name ──

  /** Which file was added that could take the place of another one that graphics follow. The person decides.
   *  @returns {Promise<{ id: string, name: string, instead: { id: string, name: string, graphics: number }[] }|null>} */
  async #newer(project) {
    for (const { id, name, instead } of await this.#matches(project)) {
      const fit = instead.filter(({ differs }) => !differs.length);
      if (fit.length) return { id, name, instead: fit.map((old) => ({ id: old.id, name: old.name, graphics: old.followers.length })) };
    }
    return null;
  }

  /** The files that were added last, each with those that graphics follow and that share a sheet with it.
   *  @param {{ tables: string[], before: string[] }[]} [added] for each file its tables, and those that were there */
  async #matches(project, added = project.newer ?? []) {
    if (!added.length) return [];
    const links = Object.entries(await this.#links(project)).filter(([graphic]) => this.bench.graphics.some(({ name }) => name === graphic)).flatMap(([graphic, link]) => partsOf(link).map((part) => [graphic, part]));
    const followed = (name) => links.some(([, { table }]) => table === name);
    if (!added.some(({ before }) => before.some(followed))) return [];
    const there = (await this.#tables(project)).map((one) => ({ ...project.sources?.[one.name], ...one }));
    const headed = (all) => Promise.all(all.map(async (one) => ({ ...one, ...await this.#names(project, one) })));
    const nameOf = ({ file, tab, label }) => (file ? path.basename(file) : tab === undefined ? label : label.replace(`, ${tab}`, ''));
    const found = [];
    for (const { tables, before } of added) {
      const sheets = await headed(there.filter(({ name }) => tables.includes(name)));
      if (!sheets.length) continue;
      const olds = [...Map.groupBy(await headed(there.filter(({ name }) => before.includes(name) && followed(name))), originOf)].filter(([origin]) => origin !== originOf(sheets[0]));
      // Two files with one name are told apart by their folders.
      const twice = olds.some(([, [old]]) => nameOf(old) === nameOf(sheets[0]));
      const clear = (one) => (twice && one.file && nameOf(one) === nameOf(sheets[0]) ? `${nameOf(one)} (${path.basename(path.dirname(one.file))})` : nameOf(one));
      const instead = olds.flatMap(([, used]) => {
        // The first row of a sheet with names beside its values can be a heading that changes with the time.
        const taken = (old) => links.filter(([, { table }]) => table === old.name).map(([, link]) => link);
        const fit = (old, one) => taken(old).every((link) => hasNames(one.names, link) && (sameColumns(old.head, one.head) || (link.cells && !link.columns && !link.lists)));
        const pairs = used.map((old) => ({ from: old, to: sheets.find((one) => sheetLike(old, one) && fit(old, one)) }));
        // Two files with one sheet each and other columns have nothing to do with each other.
        if (!pairs.some(({ from, to }) => to || sheets.some((one) => sameName(from, one) && !(alone(from) && alone(one))))) return [];
        return [{ id: used[0].name, name: clear(used[0]), pairs, followers: [...new Set(links.filter(([, { table }]) => used.some(({ name }) => name === table)).map(([graphic]) => graphic))], differs: pairs.filter(({ to }) => !to).map(({ from }) => from.tab ?? from.label) }];
      });
      found.push({ id: sheets[0].name, name: clear(sheets[0]), tables, instead });
    }
    return found;
  }

  /** The names over the columns of a table and in front of its rows. The window asks often, and a table can be large. */
  async #names(project, { name, stamp }) {
    const at = path.join(project.folder, name);
    if (this.#heads.get(at)?.stamp !== stamp) {
      const rows = await this.#rows(project, name).catch(() => []);
      this.#heads.set(at, { stamp, head: rows[0] ?? [], names: namesIn(rows) });
    }
    const { head, names } = this.#heads.get(at);
    return { head, names };
  }

  /** The person's answer. All graphics change in one step, and what they followed before stays in the project.
   *  @param {string} id of the file that was added
   *  @param {string|null} from the file that it takes the place of, or null for none */
  async takeNewer(id, from) {
    const said = [];
    await this.bench.step('Newer file', async ({ project }) => {
      const found = (await this.#matches(project)).find((one) => one.id === id);
      if (from === null) {
        await this.bench.rememberFor(project.id, { newer: (project.newer ?? []).filter(({ tables }) => !tables.includes(id)) });
        return [];
      }
      const old = found?.instead.find((one) => one.id === from && !one.differs.length);
      if (!old) throw new Error('These files changed in the meantime. Add the newer one again.');
      const changed = [];
      const moved = new Set();
      const was = await this.#filled();
      const links = await this.#links(project);
      // All are read before the first graphic changes.
      const pairs = await Promise.all(old.pairs.map(async ({ from: { name }, to }) => ({ name, to, before: await this.#rows(project, name), after: await this.#rows(project, to.name) })));
      for (const { name, to, before, after } of pairs) {
        for (const graphic of old.followers) {
          for (const part of partsOf(links[graphic]).filter((one) => one.table === name && !moved.has(one))) {
            moved.add(part);
            part.table = to.name;
            if (await this.#renew(graphic, part, before, after, said, { other: true, link: links[graphic] }) && !changed.includes(graphic)) changed.push(graphic);
          }
        }
      }
      for (const graphic of old.followers) if (await this.#besideToo(project, graphic, links[graphic], said) && !changed.includes(graphic)) changed.push(graphic);
      await this.#keepLinks(project, links);
      said.unshift(`${old.followers.length === 1 ? '1 graphic is' : `${old.followers.length} graphics are`} connected to ${found.name} now.`);
      const others = this.bench.graphics.filter(({ name }) => !partsOf(links[name]).some(({ table }) => found.tables.includes(table))).map(({ title }) => title);
      if (others.length) said.push(`Not connected to it, so unchanged: ${list(others)}.`);
      said.push(...await this.#still(was), ...await this.#leftOver(project, from, found.tables, links));
      return changed;
    });
    if (said.length) this.bench.say(said.join(' '));
  }

  /** Names the values of an older file that a graphic still shows while the newer one has others for the same names.
   *  An agent can have written them by hand, from a sheet that no graphic follows. */
  async #leftOver(project, from, tables, links) {
    const there = (await this.#tables(project)).map((one) => ({ ...project.sources?.[one.name], ...one }));
    const olds = there.filter((one) => originOf(one) === originOf(there.find(({ name }) => name === from)));
    const news = there.filter(({ name }) => tables.includes(name));
    const replaced = (await Promise.all(olds.map(async (old) => {
      const to = news.find((one) => sheetLike(old, one));
      return to ? replacedValues(await this.#rows(project, old.name), await this.#rows(project, to.name)) : [];
    }))).flat().map(({ old }) => old);
    const said = [];
    for (const graphic of Object.keys(links).filter((name) => this.bench.graphics.some((one) => one.name === name))) {
      const { folder, entry } = this.bench.graphic(graphic);
      const { fields } = await graphicAbout(folder, entry);
      const held = await valuesOf(folder, entry);
      const given = new Set((await Promise.all(partsOf(links[graphic]).map(async (part) => { try { return Object.keys(valuesFrom(await this.#rows(project, part.table), aboutPart({ fields }, links[graphic], part), part)); } catch { return []; } }))).flat());
      const old = fields.filter(({ field, ftype }) => !given.has(field) && ftype !== 'hidden' && replaced.some((one) => showsValue(held[field], one)));
      if (old.length) said.push(`Still from the older file in ${this.#titleOf(graphic)}: ${list(old.map(({ field, title }) => `${title ?? field} (${String(held[field]).slice(0, 40)})`))}. Type the new ${old.length === 1 ? 'value' : 'values'}, or ask the agent to connect ${old.length === 1 ? 'it' : 'them'}.`);
    }
    return said;
  }

  async #tables({ folder, sources = {} }) {
    const all = (await brought(folder)).filter(({ kind }) => kind === 'table');
    return Promise.all(all.map(async ({ name }) => ({ name, label: sources[name]?.label ?? name, again: canRead(sources[name]), stamp: (await fs.stat(path.join(folder, FOLDER, name)).catch(() => null))?.mtimeMs ?? 0 })));
  }

  #text({ folder }, name) { return fs.readFile(path.join(folder, FOLDER, name), 'utf8').catch(() => ''); }
  async #links(project) { return readLinks(await this.#text(project, LINKS)); }
  async #rows(project, name) {
    if (!(await this.#tables(project)).some((one) => one.name === name)) throw new Error('This table is not there any more.');
    const rows = fromCsv(await this.#text(project, name));
    return rows.length ? rows : [[]];
  }
  async #keepLinks({ folder }, links) {
    await writeWhole(path.join(await folderIn(folder), LINKS), `${JSON.stringify(links, null, 2)}\n`);
  }

  /** A graphic was removed: one with its name later does not take over its table. Called inside that step.
   *  @param {string} folder of the project */
  async forget(folder, graphic) {
    await this.#letGo(folder, graphic);
    const links = await this.#links({ folder });
    if (!Object.hasOwn(links, graphic)) return;
    delete links[graphic];
    await this.#keepLinks({ folder }, links);
  }

  async #letGo(folder, graphic) {
    const { project } = this.bench;
    if (project?.folder !== folder || !project.sheets?.[graphic]) return;
    const { [graphic]: _, ...sheets } = project.sheets;
    await this.bench.remember({ sheets });
  }

  /** What a step did to the spreadsheets of the graphics is kept with that step, for Undo and Redo.
   *  @param {object|null} step
   *  @param {object} was the spreadsheets before it
   *  @param {object[]} steps all that can still be undone or done again
   *  @param {string} [swap] the folder that another graphic took over */
  async recorded(step, was = {}, steps, swap) {
    const now = this.bench.project.sheets ?? {};
    const names = Object.keys({ ...was, ...now, ...(swap && { [swap]: null }) }).filter((name) => name === swap || JSON.stringify(was[name]) !== JSON.stringify(now[name]));
    if (step && names.length) await this.#beside(step, { before: only(was, names), after: only(now, names), ...(swap && { swap }) }, steps);
  }

  #beside(step, change, steps, more) {
    const kept = Object.entries(this.bench.project.aside ?? {}).filter(([at]) => steps.some((one) => one.at === at));
    return this.bench.remember({ aside: { ...Object.fromEntries(kept), [step.at]: change }, ...more });
  }

  /** After Undo or Redo of a step: the spreadsheets that it changed, and those of graphics that went with it.
   *  @param {string[]} before the graphics before it */
  async stepped(step, way, before, steps) {
    const { project, graphics } = this.bench;
    const [from, to] = way === 'undo' ? ['after', 'before'] : ['before', 'after'];
    const { sheets = {}, aside } = project;
    const kept = aside?.[step.at];
    // A new spreadsheet that was made since is no part of the step.
    const mine = (all) => Object.fromEntries(Object.entries(all ?? {}).filter(([name]) => samePlace(kept[from]?.[name], sheets[name])));
    // It read the words of the other graphic that had this folder until now.
    const swapped = kept?.swap && sheets[kept.swap]?.show && !samePlace(kept[from]?.[kept.swap], sheets[kept.swap]);
    const change = kept && { [from]: mine(kept[from]), [to]: mine(kept[to]) };
    const gone = before.filter((name) => sheets[name] && !graphics.some((one) => one.name === name));
    const names = [...new Set([...Object.keys(change?.[to] ?? {}), ...gone, ...(swapped ? [kept.swap] : [])])];
    if (!names.length) return;
    // What the cells said last is about the file, which no Undo changes.
    const last = ([name, sheet]) => [name, sheet && sheets[name]?.cells && sheet.as === sheets[name].as && samePlace(sheet, sheets[name]) && name !== kept?.swap ? { ...sheet, cells: sheets[name].cells } : sheet];
    const then = Object.fromEntries(Object.entries({ ...only({}, names), ...change?.[to] }).map(last));
    // One file fills the show. A connection to the one before it does not come back beside the present one.
    const file = Object.entries(sheets).find(([name, { show }]) => show && !names.includes(name))?.[1].file;
    if (file) for (const name of names) if (then[name]?.show && then[name].file !== file) then[name] = null;
    await this.#beside(step, { [from]: only(sheets, names), [to]: then, ...(kept?.swap && { swap: kept.swap }) }, steps, { sheets: Object.fromEntries(Object.entries({ ...sheets, ...then }).filter(([, sheet]) => sheet)) });
  }

  /** A graphic got another folder, and its table goes with it. Called inside that step.
   *  @param {object} [sheet] the spreadsheet of the one that was there, for a graphic that has none
   *  @param {string} [entry] the page of the graphic */
  async moved(folder, from, to, sheet, entry) {
    const { project } = this.bench;
    const own = project?.sheets?.[from];
    // The file for the show does not know a version that came later. It fills one only when that says what its cells say.
    const says = async () => { const is = await valuesOf(path.join(folder, from), entry); return Object.entries(sheet.cells ?? {}).every(([field, word]) => is[field] === word); };
    const goes = own?.show ? { ...own, as: own.as ?? from } : own ?? (sheet?.show && !await says() ? undefined : sheet);
    if (project?.folder === folder && goes) await this.#keepSheet(to, goes);
    await this.#letGo(folder, from);
    const links = await this.#links({ folder });
    if (!Object.hasOwn(links, from)) return;
    links[to] = links[from];
    delete links[from];
    await this.#keepLinks({ folder }, links);
  }

  // ── Templates, packages and earlier projects ──

  kits() { return KITS; }

  /** @param {string} id of a kit
   *  @param {string[]} designs which of its graphics
   *  @param {object} [look] the colors and the typeface, for a kit that takes them */
  async start(id, designs, look) {
    const kit = KITS.find((one) => one.id === id);
    const wanted = kit?.graphics.filter(({ design }) => designs.includes(design)) ?? [];
    if (!wanted.length) throw new Error('Choose a graphic first.');
    const label = wanted.length === 1 ? `Added ${wanted[0].name}` : `Added ${wanted.length} graphics from ${kit.name}`;
    if (kit.looks) return this.#build(label, readBasics(designs, look));
    if (!kit.set) return this.#build(label, wanted.map((one) => ({ ...one, palette: kit.palette })));
    const { project } = this.bench;
    const { graphics, workbook } = await this.during(`Loading ${kit.name}`, () => readSet(kit, wanted.map(({ name }) => name), this.request));
    this.#here(project);
    await this.#build(label, graphics, workbook && { workbook: { name: kit.name, bytes: workbook } });
  }

  /** Whether nobody has had a project in this Creator yet, also none that is off the list now. */
  async #begins() { return this.first && !(await this.#earlier()).length && !(await this.bench.projects.list({ removed: true })).length; }

  /** The very first start: a small finished show, as an ordinary project. */
  async begin() {
    if (this.bench.project || !await this.#begins()) return;
    await this.during('Making your first show', () => this.#newProject('My first show', { graphics: readBasics(BASICS.graphics.map(({ design }) => design)), cues: BASICS.show.map((graphic) => ({ graphic, label: graphic })) }));
  }

  /** A graphic that was made elsewhere. Of several in one ZIP the person chooses one. */
  async #comes(name, { elsewhere, note }) {
    if (elsewhere.templates.length === 1) return this.#takeIn(name, elsewhere, elsewhere.templates[0], note);
    this.#choosing = [...this.#choosing.filter((one) => one.name !== name), { name, elsewhere, note }];
    return this.bench.onChange();
  }

  /** @param {string|null} at the page or manifest that was chosen, or null for none */
  async choose(at) {
    const [one, ...others] = this.#choosing;
    if (!one) return this.photoshop.choose(this.bench.project, at);
    const template = one.elsewhere.templates.find((each) => each.at === at);
    if (at !== null && !template) return;
    this.#choosing = others;
    if (template) await this.#takeIn(one.name, one.elsewhere, template, one.note);
    else this.bench.onChange();
  }

  /** The files go into the project as they came, and the ZIP itself is kept, for the way out. */
  async #takeIn(file, { bytes, files, top, out, single }, { format, at, title }, note) {
    let done = false;
    await this.bench.step(`Opened ${title}`, async ({ project, history }) => {
      const known = project.elsewhere ?? {};
      const folder = await freeName(project.folder, title, Object.keys(known));
      const zip = await keepZip(this.bench.projects.came(project.id), bytes);
      // Known before its files are there: nothing may take it for one of NoaCG's, whatever happens now.
      const elsewhere = { ...known, [folder]: { format, at, title, zip, top, out, file, ...(single && { single }) } };
      history.form = Math.max(history.form, formOf(elsewhere));
      // Also those that cannot be shown at the moment.
      const now = knownIn(project.folder, project);
      const here = now.names.filter((name) => !now.elsewhere[name]);
      await this.bench.remember({ ours: [...new Set([...project.ours ?? [], ...here])], elsewhere });
      try { await put(path.join(project.folder, folder), files); } catch (error) { await fs.rm(path.join(project.folder, folder), { recursive: true, force: true, maxRetries: 5 }); throw error; }
      done = true;
      return [folder];
    });
    if (note && done) this.bench.say(note);
  }

  async #build(label, all, { tables = [], note, workbook, backup } = {}) {
    let done = false;
    let said = note;
    try {
      await this.bench.step(label, async ({ project }) => {
        const file = workbook && await this.#newFile(`${project.name} ${workbook.name}`, workbook.bytes);
        const there = backup && { graphics: [...this.bench.graphics], ...await readRundown(project.folder).then((rundown) => ({ rundown }), () => ({ rundown: null, broken: true })) };
        const names = backup && namesFor(all.map(({ name }) => name), there.graphics.map(({ title }) => title), there.rundown);
        // One that keeps its name keeps its page: what it says of itself is not always its name.
        const graphics = backup ? all.map((one) => ({ ...one, layer: backup.layers.get(one.name.trim()) })).map((one, i) => (names[i] === one.name && isNamed(one.template.html, one.name) ? one : { ...one, name: names[i], template: { ...one.template, name: names[i], settings: { ...one.template.settings, description: names[i] }, html: calledIn(one.template.html, names[i]) } })) : all;
        const { made, sources } = await this.#write(project.folder, graphics, tables).catch(async (error) => { if (file) await fs.rm(file, { force: true }); throw error; });
        if (tables.length) await this.bench.remember({ sources: { ...project.sources, ...sources } });
        if (file) await this.bench.remember({ sheets: { ...this.bench.project.sheets, ...await this.#sheetsOf(file, made, graphics) } });
        if (backup) said = await this.#showCame(project, backup, there, all.map(({ name }) => name.trim()), names, made);
        done = true;
        // What NoaCG makes is checked already. A package from elsewhere is not, and a backup can hold one with a fault.
        return backup ? made : made.filter((_, i) => graphics[i].files);
      });
    } finally { this.#work(null); }
    if (said && done) this.bench.say(said);
  }

  /** The running order of a backup file comes to the project's. Called inside a step, with the graphics there already.
   *  @returns {Promise<string | undefined>} what the person has to know of it */
  async #showCame({ id, folder }, { show, left, stays: said, layers }, { graphics, rundown, broken }, were, names, made) {
    let lost = [...left];
    // Without a word in the file each of them stays up. Where the project names those that stay, they have to be named too.
    const stays = said ?? (rundown?.stays ? Object.fromEntries(were.map((name) => [name, true])) : null);
    const here = new Map(were.map((name, i) => [name, names[i]]));
    let next = rundown;
    if (broken && show) lost.push(`the running order, because ${RUNDOWN} in this project cannot be read`);
    else if (show) {
      const came = joined(rundown, show, here, graphics.map(({ title }) => title));
      lost.push(...came.left);
      next = came.rundown ?? rundown;
    }
    // Studio counts by the folders where nothing is said.
    const all = [...graphics.map(({ name, title }) => [name, title]), ...made.map((name, i) => [name, names[i]])].sort(([a], [b]) => (a < b ? -1 : 1));
    const about = broken ? [] : await aboutLayers(all.map(([name]) => path.join(folder, name)), all.map(([name]) => name), all.map(([, title]) => title));
    // What replaces what is the same only where nothing else was before.
    if (!broken && (stays !== 'other' || !graphics.length) && lieAsThere(next, about, { stays, layers }, here)) lost = lost.filter((one) => one !== OVER);
    // One with a fault is for the person or the agent to repair, and stays as it is.
    else if (stays === 'other' || (stays && (broken || fault(rundown, graphics.map(({ title }) => title))))) lost.push(REPLACE);
    else if (!broken) {
      const came = stayingAs(next, about, { stays, layers }, here);
      next = came.rundown;
      if (!came.over && !lost.includes(OVER)) lost.unshift(OVER);
      if (!came.said) lost.push(REPLACE);
    }
    // What a person typed below a picture goes out in its cue, so it comes back below the picture.
    if (!broken) for (const [i, name] of made.entries()) {
      const { rundown: after, fields } = toBoxes(next, names[i], Object.fromEntries((await fieldsIn(path.join(folder, name)) ?? []).map(({ field, value }) => [field, value])));
      if (!Object.keys(fields).length) continue;
      next = after;
      this.bench.keepTyped(id, name, fields);
    }
    if (next !== rundown) await writeRundown(folder, next);
    const other = names.filter((name, i) => name !== were[i]).map((name) => `“${name}”`);
    const named = other.length === 1 ? `“${were[names.findIndex((name, i) => name !== were[i])]}” is ${other[0]} here, because the name was taken.`
      : `Names that were taken got a number: ${new Intl.ListFormat('en').format([...other.slice(0, 3), ...(other.length > 3 ? [`${other.length - 3} more`] : [])])}.`;
    return [other.length > 0 && named, leftBehind(lost)].filter(Boolean).join(' ') || undefined;
  }

  /** What each new graphic of a set keeps of its Excel file, for "Refresh".
   *  @param {string} file the person's own copy */
  async #sheetsOf(file, made, graphics) {
    const [read] = await readTables(file);
    return Object.fromEntries(await Promise.all(graphics.map(async ({ template: { type, fields, js } }, i) => {
      const { missing } = await sheetValues({ type, fields, template: { js }, assets: [] }, read);
      return [made[i], { file, ...sheetIn(read), label: path.basename(file), without: missing }];
    })));
  }

  /** @returns {Promise<{ made: string[], sources: object }>} the folders of the graphics, and where their tables come from */
  async #write(folder, graphics, tables) {
    const making = graphics.some((one) => !one.files);
    const made = await write(folder, graphics, { make: this.make, used: Object.keys(this.bench.project?.elsewhere ?? {}), progress: (n, all) => { if (making) this.#work(all === 1 ? 'Making the graphic' : `Making graphic ${n} of ${all}`); } });
    const sources = {};
    if (tables.length) {
      const links = await this.#links({ folder });
      for (const table of tables) {
        const name = await keepTable(folder, table.name, table.csv);
        if (table.sheet) sources[name] = { sheet: table.sheet, label: table.name };
        for (const { at, ...link } of table.links) links[made[at]] = { table: name, ...link };
      }
      await this.#keepLinks({ folder }, links);
    }
    return { made, sources };
  }

  async #earlier() {
    this.#old ??= await oldProjects(this.old);
    if (!this.#old.length) return [];
    const taken = new Set((await this.bench.projects.list()).map(({ from }) => from));
    return this.#old.filter(({ id }) => !taken.has(id)).map(({ id, name, opened }) => ({ id, name, opened }));
  }

  /** Makes a new project from an earlier one, which stays as it is. */
  async openEarlier(id) {
    const one = this.#old?.find((old) => old.id === id);
    if (!one) throw new Error('This project is not there any more.');
    if (this.#busy) return;
    await this.during(`Opening ${one.name}`, () => this.#fromEarlier(one));
  }

  /** Says above the page what takes a while. */
  async during(text, work) {
    this.#work(text);
    try { return await work(); } finally { this.#work(null); }
  }

  async #fromEarlier({ id, file }) {
    const { title, ...all } = await readPackage(file);
    await this.#newProject(title, all, { from: id });
  }

  /** A project that begins with these graphics. They are made beside the projects first, so that a failure leaves no half project. */
  async #newProject(title, { graphics, tables = [], cues }, about = {}) {
    const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-creator-'));
    try {
      const { sources } = await this.#write(scratch, graphics, tables);
      if (cues) await writeRundown(scratch, { cues });
      const project = await this.bench.projects.create(title, scratch);
      await this.bench.projects.update(project.id, { ...about, sources });
      await this.bench.open(project.id);
    } finally {
      await fs.rm(scratch, { recursive: true, force: true, maxRetries: 5 });
    }
  }

  #work(text) {
    this.#busy = text;
    this.bench.onChange();
  }
}
