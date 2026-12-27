// What a person brings to the open project, and what that does: files beside the message, tables that
// fill graphics, graphics from templates and packages, and projects from earlier test versions. Every
// change in the project is a step of undo through src/workbench.mjs.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setValues, valuesOf } from './handedit.mjs';
import { writeWhole } from './history.mjs';
import { BRAND, bring, brought, FOLDER, folderIn, givenNote, INTERVIEW, keepTable, keptNote, kindOf, LINKS, materialNote, NOT_YET, sheetNote, usesOf } from './material.mjs';
import { folderName, SPREADSHEETS } from './projects.mjs';
import { KITS, maker, oldProjects, readPackage, readSet, write } from './starts.mjs';
import { inWords } from './trouble.mjs';
import { changedValues, fill, fromCsv, graphicAbout, isSetSheet, isValueSheet, manyValues, placeOf, readLinks, readTable, sheetLink, sheetValues, toCsv, valueFile, valueRows, valuesFrom, xlsxFile } from './tables.mjs';

/** A person agrees only to a brand that the window can show to its end. */
const SHOWN = 50_000;
const canRead = (source) => Boolean(source?.file || source?.sheet);
/** The page of a Google Sheet, for the browser. */
const pageOf = ({ sheetId, gid }) => `https://docs.google.com/spreadsheets/d/${sheetId}/edit${gid ? `#gid=${gid}` : ''}`;
/** Whether a graphic is filled from this place. */
const sameSource = ({ file, sheet } = {}, source) => (source.sheet ? sheet?.sheetId === source.sheet.sheetId && sheet.gid === source.sheet.gid : Boolean(source.file && file) && path.relative(file, source.file) === '');
/** These of an object, with null for what is not there. */
const only = (all, names) => Object.fromEntries(names.map((name) => [name, all[name] ?? null]));
const list = (names) => new Intl.ListFormat('en').format(names);

export class Own {
  #left = new Map(); // by project
  #given = [];
  #dropped = null; // taken out of the message just now, and still in the project
  #ask = false;
  #busy = null;
  #old = null;

  /**
   * @param {import('./workbench.mjs').Workbench} bench
   * @param {object} [options]
   * @param {string} [options.old] where earlier test versions kept their projects
   * @param {typeof fetch} [options.request] for Google Sheets
   * @param {typeof maker} [options.make] opens NoaCG's own maker
   */
  constructor(bench, { old = path.join(os.homedir(), 'NoaCG Creator', 'Projects'), request = fetch, make = maker } = {}) {
    Object.assign(this, { bench, old, request, make });
  }

  async view(project) {
    if (!project) return { busy: this.#busy, old: await this.#earlier() };
    const [tables, given, dropped, brand] = await Promise.all([this.#tables(project), this.#there(project), this.#there(project, this.#dropped ? [this.#dropped] : []), this.brand(project)]);
    return {
      busy: this.#busy,
      ask: this.#ask,
      given: given.map(({ name, label = name, use }) => ({ name, label, ...(use && { use, uses: usesOf(name) }) })),
      dropped: dropped.map(({ name, label = name }) => ({ name, label }))[0] ?? null,
      brand: brand && !brand.agreed ? brand.text.slice(0, SHOWN) : null,
      tables,
      // The page asks again for the rows when this changes.
      links: tables.length ? await this.#text(project, LINKS) : '',
      sheets: Object.entries(project.sheets ?? {}).map(([name, { label, old }]) => [name, label, old === true]),
    };
  }

  /** What is beside the message waits there until its project is opened again. */
  leave(id) {
    this.#left.set(id, [this.#given, this.#ask]);
    this.#clear();
  }

  enter(id) { [this.#given, this.#ask] = this.#left.get(id) ?? [[], false]; }

  #clear() {
    this.#given = [];
    this.#dropped = null;
    this.#ask = false;
  }

  // ── Beside the message ──

  /** @param {string[]} files places on this computer, chosen by the person
   *  @param {string[]} [passing] those of them that are only there for now, as a pasted file is */
  async add(files, passing = []) {
    const wrong = [];
    const { project } = this.bench;
    for (const file of files) {
      const name = path.basename(file);
      const tried = async (work) => { try { return await work(); } catch (error) { wrong.push(/^(EACCES|EPERM|EBUSY|ENOENT)$/.test(error.code) ? `${name} cannot be read now.` : error.message.includes(name) ? error.message : `${name}: ${error.message}`); return undefined; } };
      const found = await tried(() => readPackage(file));
      this.#here(project);
      if (found) await tried(() => this.#build(`Opened ${name}`, found.graphics, found));
      else if (found === undefined) continue; // told above
      else if (kindOf(name) === 'table') await tried(async () => this.#table(project, await readTable({ file }, this.request), passing.includes(file) ? {} : { file }));
      else {
        await this.bench.step(`Added ${name}`, async ({ project }) => {
          const one = await tried(() => bring(project.folder, file));
          if (one) this.#give(one);
          if (one?.name === BRAND) await this.agree(project);
          return [];
        });
      }
    }
    if (wrong.length) this.bench.say(wrong.join(' '));
  }

  /** @param {string} text the address of a Google Sheet */
  async sheet(text) {
    const sheet = sheetLink(text);
    if (!sheet) throw new Error('This is not a link to a Google Sheet.');
    const { project } = this.bench;
    await this.during('Reading the Google Sheet', async () => this.#table(project, await readTable({ sheet }, this.request), { sheet }));
  }

  use(name, use) {
    const one = this.#given.find((given) => given.name === name);
    if (one && usesOf(name).includes(use)) one.use = use;
    this.bench.onChange();
  }

  /** Takes something out of the message. It stays in the project, and the window says so. */
  drop(name) {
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
      await fs.rm(path.join(await folderIn(project.folder), name), { force: true, maxRetries: 5 });
      const links = await this.#links(project);
      const followers = Object.keys(links).filter((graphic) => links[graphic].table === name);
      for (const graphic of followers) delete links[graphic];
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

  /** Undo can take away a file that is beside the message. */
  async #there({ folder }, given = this.#given) {
    const all = given.length ? await brought(folder) : [];
    return given.filter(({ name }) => all.some((one) => one.name === name));
  }

  #give(one) {
    this.#dropped = null;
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
      if (own) return { sheet: { label: own.label, old: own.old === true } };
      return manyValues(await graphicAbout(folder, entry)) ? { many: true } : null;
    }
    try {
      const rows = await this.#rows(project, link.table);
      const { rows: each } = fill(rows, await graphicAbout(folder, entry), link);
      const at = placeOf(rows, link.row);
      return { table: link.table, rows: each.map(({ label, place }) => ({ label, place, now: place === at })) };
    } catch { return { table: link.table, rows: [] }; }
  }

  /** @param {string|null} table null lets the graphic go: its texts stay as they are */
  follow(graphic, table) {
    return this.bench.step(table ? `Table: ${table}` : 'No table', async ({ project }) => {
      const links = await this.#links(project);
      if (!table) {
        delete links[graphic];
        await this.#keepLinks(project, links);
        return [];
      }
      const { folder, entry } = this.bench.graphic(graphic);
      const about = await graphicAbout(folder, entry);
      const rows = await this.#rows(project, table);
      const link = links[graphic]?.table === table ? links[graphic] : { table };
      delete link.last;
      delete link.hand;
      let filled;
      try { filled = fill(rows, about, link); } catch (error) { throw new Error(`${error.message} The agent can connect them when you ask it to.`); }
      const [first] = filled.rows;
      links[graphic] = { ...link, ...(first && { row: first.mark }) };
      await setValues(folder, entry, { ...filled.values, ...first?.values });
      await this.#keepLinks(project, links);
      return [graphic];
    });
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
    // With what stood there before: once the spreadsheet says something else, that is the newer word.
    if (sheet) await this.#keepSheet(graphic, { ...sheet, hand: { ...sheet.hand, ...Object.fromEntries(wrote.map(([field, value]) => [field, { wrote: String(value), over: sheet.hand?.[field]?.over ?? String(before[field] ?? '') }])) } });
    const links = await this.#links(project);
    if (!links[graphic]) return;
    links[graphic].hand = { ...links[graphic].hand, ...Object.fromEntries(wrote.map(([field, value]) => [field, String(value)])) };
    await this.#keepLinks(project, links);
  }

  /** @param {number} place of the row in the table */
  row(graphic, place) {
    return this.bench.step('Another row', async ({ project }) => {
      const { folder, entry } = this.bench.graphic(graphic);
      const links = await this.#links(project);
      const rows = await this.#rows(project, links[graphic].table);
      const about = await graphicAbout(folder, entry);
      const one = fill(rows, about, links[graphic]).rows.find((row) => row.place === place);
      if (!one) throw new Error('This row is not there any more.');
      links[graphic].row = one.mark;
      delete links[graphic].last;
      delete links[graphic].hand;
      await setValues(folder, entry, valuesFrom(rows, about, links[graphic]));
      await this.#keepLinks(project, links);
      return [graphic];
    });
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
    this.#here(project);
    await this.#from(name, { file }, source?.label ?? name);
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
    if (now && !another) {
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
    this.#here(project);
    await this.#keepSheet(graphic, { file, label: path.basename(file) });
    this.bench.say('Fill in the spreadsheet and save it. Then press Refresh here.');
    return { file };
  }

  /** Reads the values of a graphic from its spreadsheet. */
  async refreshFrom(graphic) {
    const { project } = this.bench;
    const sheets = project.sheets ?? {};
    const { label, without, ...source } = sheets[graphic] ?? {};
    if (!canRead(source)) throw new Error('Creator does not know where this spreadsheet is. Add it again.');
    await this.during('Reading the spreadsheet', async () => {
      const read = await readTable(source, this.request);
      this.#here(project);
      // One spreadsheet can fill all graphics of a set, and then it is read for all of them.
      const same = ({ name }) => name === graphic || (without && sheets[name]?.without && sameSource(sheets[name], source));
      await this.#fillFrom(this.bench.graphics.filter(same).map(({ name }) => name), read, { ...source, label });
    });
  }

  /** @param {string[]} graphics
   *  @param {object} source
   *  @param {Record<string, string[]>} [set] for the spreadsheet of a set: what each graphic does not find in it, such as a clock */
  async #fillFrom(graphics, read, source, set) {
    const said = [];
    await this.bench.step(`Refreshed ${source.label}`, async () => {
      const changed = [];
      for (const graphic of graphics) {
        const told = [];
        if (await this.#fillOne(graphic, read, source, set?.[graphic], told)) changed.push(graphic);
        const { title } = this.bench.graphics.find((one) => one.name === graphic);
        // What is wrong with the spreadsheet itself is the same for each graphic.
        for (const one of told) if (!said.some(([, other]) => other === one)) said.push([title, one]);
      }
      if (!changed.length && !said.length) said.push(['', `Nothing new in ${source.label}.`]);
      return changed;
    });
    if (said.length) this.bench.say(said.map(([title, one]) => (title && graphics.length > 1 ? `${title}: ${one}` : one)).join(' '));
  }

  /** @returns {Promise<boolean>} whether the graphic has other values now */
  async #fillOne(graphic, read, { file, sheet, label }, set, said) {
    const { folder, entry } = this.bench.graphic(graphic);
    const about = await graphicAbout(folder, entry);
    const { values, missing: gone, problems } = await sheetValues(about, read);
    const now = await valuesOf(folder, entry);
    const { hand = {}, ...before } = this.bench.project.sheets?.[graphic] ?? {};
    const without = set ?? before.without;
    const missing = gone.filter((one) => !without?.includes(one));
    const kept = Object.entries(hand).filter(([field, { wrote, over }]) => String(now[field] ?? '') === wrote && values[field] === over);
    for (const [field] of kept) delete values[field];
    if (kept.length) said.push(`Changed by hand, so it stays: ${list(kept.map(([field]) => about.fields.find((one) => one.field === field)?.title ?? field))}.`);
    if (missing.length) said.push(`Not in the spreadsheet: ${list(missing.length > 4 ? [...missing.slice(0, 3), `${missing.length - 3} more`] : missing)}. They stay as they were. "New spreadsheet" makes one with every value.`);
    said.push(...problems.map((one) => `${one}.`));
    // One that was pasted has no place to read it from again. Then the one from before stays.
    const from = file ? { file, label } : sheet ? { sheet, label } : before.label && { ...before, old: undefined };
    if (from) await this.#keepSheet(graphic, { ...from, ...(without && { without }), ...(missing.length && { old: true }), ...(kept.length && { hand: Object.fromEntries(kept) }) });
    return setValues(folder, entry, values);
  }

  /** The person brings such a spreadsheet, as a file or as a Google Sheet. It goes to the graphic that it was made for. */
  async #connect(project, read, source) {
    const sheets = project.sheets ?? {};
    const same = (one) => sameSource(one, source);
    const titles = (rows) => rows.map(([first = '']) => first.trim().toLowerCase()).filter(Boolean);
    const all = titles(read.rows);
    const fits = [];
    let mine = null;
    for (const { name, title } of this.bench.graphics) {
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
    this.#here(project);
    await this.#fillFrom([mine.name], read, { ...source, label: read.name });
  }

  /** The spreadsheet of a set, brought by the person: it goes to every graphic that finds most of its values in it.
   *  @returns {Promise<boolean>} whether there is one */
  async #connectSet(project, read, source) {
    const set = {};
    for (const { name } of this.bench.graphics) {
      const { folder, entry } = this.bench.graphic(name);
      const { values, missing } = await sheetValues(await graphicAbout(folder, entry), read);
      const found = Object.keys(values).length;
      if (found && found >= missing.length) set[name] = missing;
    }
    if (!Object.keys(set).length) return false;
    this.#here(project);
    await this.#fillFrom(Object.keys(set), read, { ...source, label: read.name }, set);
    return true;
  }

  /** Reads a table again from where it came from. */
  async refresh(name) {
    const { project } = this.bench;
    const source = project?.sources?.[name];
    if (!canRead(source)) throw new Error('Creator does not know where this table came from. Add it again.');
    await this.during('Reading the table', async () => {
      const read = await readTable(source, this.request);
      this.#here(project);
      await this.#again(name, read, source);
    });
  }

  /** A table that was added before is read again. Another one gets a name of its own. */
  async #table(project, read, source) {
    if (isValueSheet(read.rows)) return this.#connect(project, read, source);
    if (isSetSheet(read.rows) && await this.#connectSet(project, read, source)) return;
    const all = project.sources ?? {};
    const tables = await this.#tables(project);
    const named = (label) => label?.toLowerCase() === read.name.toLowerCase();
    const same = async ({ sheet, file, label }) => {
      if (source.sheet || sheet) return sheet?.sheetId === source.sheet?.sheetId && sheet?.gid === source.sheet?.gid;
      if (!source.file || !file) return !source.file && !file && named(label);
      // A file that was moved is the same one. Two with one name in two folders are not.
      return path.relative(file, source.file) === '' || (path.basename(file).toLowerCase() === path.basename(source.file).toLowerCase() && !await fs.stat(file).catch(() => null));
    };
    let there = null;
    for (const { name } of tables) if (!there && all[name] && await same(all[name])) there = name;
    // Two with one name are told apart by their folder, or else by a number.
    const taken = (label) => tables.some((one) => one.label.toLowerCase() === label.toLowerCase());
    let label = there ? all[there].label : read.name;
    if (!there && taken(label) && source.file) label = `${read.name} (${path.basename(path.dirname(source.file))})`;
    for (let n = 2; !there && taken(label); n += 1) label = `${read.name} (${n})`;
    this.#here(project);
    if (there) await this.#again(there, read, source);
    let name = there;
    if (!there) {
      await this.bench.step(`Added ${read.name}`, async ({ project }) => {
        name = await keepTable(project.folder, read.name, toCsv(read.rows));
        await this.#from(name, source, label);
        return [];
      });
    }
    if (!name) return;
    this.#give({ name, label, kind: 'table', columns: read.rows[0].filter((one) => one.trim()), rows: read.rows.length - 1 });
    if (read.note) this.bench.say(read.note);
    else this.bench.onChange();
  }

  /** What was read for one project does not go into another one that was opened in the meantime. */
  #here(project) {
    if (this.bench.project !== project) throw new Error('You left the project before this was read, so nothing was added.');
  }

  #from(name, source, label) {
    return this.bench.remember({ sources: { ...this.bench.project.sources, [name]: { ...source, label } } });
  }

  async #again(name, read, source) {
    const said = [];
    await this.bench.step(`Refreshed ${read.name}`, async ({ project }) => {
      await this.#from(name, source, project.sources[name].label);
      const before = await this.#rows(project, name).catch(() => read.rows.slice(0, 1));
      const text = toCsv(read.rows);
      if (text === toCsv(before)) { said.push(`Nothing new in ${read.name}.`); return []; }
      const changed = [];
      const links = await this.#links(project);
      const had = JSON.stringify(links);
      for (const [graphic, link] of Object.entries(links)) {
        const title = this.bench.graphics.find((one) => one.name === graphic)?.title ?? graphic;
        if (link.table !== name || !this.bench.graphics.some((one) => one.name === graphic)) continue;
        try {
          const { folder, entry } = this.bench.graphic(graphic);
          const about = await graphicAbout(folder, entry);
          // Kept for as long as its row is gone.
          try { link.last = valuesFrom(before, about, link); } catch { /* it was gone before, or never there */ }
          const { values, kept } = changedValues(before, read.rows, about, link, await valuesOf(folder, entry));
          delete link.last;
          if (await setValues(folder, entry, values)) changed.push(graphic);
          if (kept.length) said.push(`${title} keeps what was changed by hand: ${list(kept)}.`);
        } catch (error) { said.push(`${title} stays as it was. ${inWords(error)}`); }
      }
      await writeWhole(path.join(await folderIn(project.folder), name), text);
      if (JSON.stringify(links) !== had) await this.#keepLinks(project, links);
      return changed;
    });
    if (said.length) this.bench.say(said.join(' '));
  }

  async #tables({ folder, sources = {} }) {
    const all = (await brought(folder)).filter(({ kind }) => kind === 'table');
    return Promise.all(all.map(async ({ name }) => ({ name, label: sources[name]?.label ?? name, again: canRead(sources[name]), stamp: (await fs.stat(path.join(folder, FOLDER, name)).catch(() => null))?.mtimeMs ?? 0 })));
  }

  #text({ folder }, name) { return fs.readFile(path.join(folder, FOLDER, name), 'utf8').catch(() => ''); }
  async #links(project) { return readLinks(await this.#text(project, LINKS)); }
  async #rows(project, name) {
    if (!(await this.#tables(project)).some((one) => one.name === name)) throw new Error('This table is not there any more.');
    return fromCsv(await this.#text(project, name));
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
   *  @param {object[]} steps all that can still be undone or done again */
  async recorded(step, was = {}, steps) {
    const now = this.bench.project.sheets ?? {};
    const names = Object.keys({ ...was, ...now }).filter((name) => JSON.stringify(was[name]) !== JSON.stringify(now[name]));
    if (step && names.length) await this.#beside(step, { before: only(was, names), after: only(now, names) }, steps);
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
    const change = aside?.[step.at];
    const gone = before.filter((name) => sheets[name] && !graphics.some((one) => one.name === name));
    const names = [...new Set([...Object.keys(change?.[to] ?? {}), ...gone])];
    if (!names.length) return;
    const then = { ...only({}, names), ...change?.[to] };
    await this.#beside(step, { [from]: only(sheets, names), [to]: then }, steps, { sheets: Object.fromEntries(Object.entries({ ...sheets, ...then }).filter(([, sheet]) => sheet)) });
  }

  /** A graphic got another folder, and its table goes with it. Called inside that step.
   *  @param {object} [sheet] the spreadsheet of the one that was there, for a graphic that has none */
  async moved(folder, from, to, sheet) {
    const { project } = this.bench;
    const goes = project?.sheets?.[from] ?? sheet;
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
   *  @param {string[]} designs which of its graphics */
  async start(id, designs) {
    const kit = KITS.find((one) => one.id === id);
    const wanted = kit?.graphics.filter(({ design }) => designs.includes(design)) ?? [];
    if (!wanted.length) throw new Error('Choose a graphic first.');
    const label = wanted.length === 1 ? `Added ${wanted[0].name}` : `Added ${wanted.length} graphics from ${kit.name}`;
    if (!kit.set) return this.#build(label, wanted.map((one) => ({ ...one, palette: kit.palette })));
    const { project } = this.bench;
    const { graphics, workbook } = await this.during(`Loading ${kit.name}`, () => readSet(kit, wanted.map(({ name }) => name), this.request));
    this.#here(project);
    await this.#build(label, graphics, { workbook: { name: kit.name, bytes: workbook } });
  }

  async #build(label, graphics, { tables = [], note, workbook } = {}) {
    let done = false;
    try {
      await this.bench.step(label, async ({ project }) => {
        const file = workbook && await this.#newFile(`${project.name} ${workbook.name}`, workbook.bytes);
        const { made, sources } = await this.#write(project.folder, graphics, tables).catch(async (error) => { if (file) await fs.rm(file, { force: true }); throw error; });
        if (tables.length) await this.bench.remember({ sources: { ...project.sources, ...sources } });
        if (file) await this.bench.remember({ sheets: { ...this.bench.project.sheets, ...await this.#sheetsOf(file, made, graphics) } });
        done = true;
        // What NoaCG makes is checked already. A package from elsewhere is not.
        return made.filter((_, i) => graphics[i].files);
      });
    } finally { this.#work(null); }
    if (note && done) this.bench.say(note);
  }

  /** What each new graphic of a set keeps of its Excel file, for "Refresh".
   *  @param {string} file the person's own copy */
  async #sheetsOf(file, made, graphics) {
    const read = await readTable({ file });
    return Object.fromEntries(await Promise.all(graphics.map(async ({ template: { type, fields, js } }, i) => {
      const { missing } = await sheetValues({ type, fields, template: { js }, assets: [] }, read);
      return [made[i], { file, label: path.basename(file), without: missing }];
    })));
  }

  /** @returns {Promise<{ made: string[], sources: object }>} the folders of the graphics, and where their tables come from */
  async #write(folder, graphics, tables) {
    const making = graphics.some((one) => !one.files);
    const made = await write(folder, graphics, { make: this.make, progress: (n, all) => { if (making) this.#work(all === 1 ? 'Making the graphic' : `Making graphic ${n} of ${all}`); } });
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
    const { title, graphics, tables } = await readPackage(file);
    // Made beside the projects first, so that a failure leaves no half project.
    const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'noacg-creator-'));
    try {
      const { sources } = await this.#write(scratch, graphics, tables);
      const project = await this.bench.projects.create(title);
      await fs.cp(scratch, project.folder, { recursive: true });
      await this.bench.projects.update(project.id, { from: id, sources });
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
