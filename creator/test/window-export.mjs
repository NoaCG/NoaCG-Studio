#!/usr/bin/env node
// "Export" in the real window: which graphics go is chosen in the row and in the panel, several go into one ZIP, one with a
// fault waits for the person's word, and a backup file opens again in another project with its cues. The checks and the
// files are the real ones. Needs a screen (on Linux: xvfb-run) and a browser for the checks.
//   node test/window-export.mjs [folder for pictures]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import JSZip from 'jszip';
import { _electron } from 'playwright-core';
import { noacg } from '../src/check.mjs';

const pictures = process.argv[2];
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'creator export ')));
const project = path.join(root, 'shows', 'Evening news');
let app; let window; let step = 'start';

const see = async (name) => { step = name; if (pictures) await window.screenshot({ path: path.join(pictures, `export ${name}.png`) }); };
const view = () => window.evaluate(() => window.creator.do('view'));
const until = async (what, wanted, seconds = 25) => {
  let now;
  for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
    now = await what().catch((error) => error.message);
    if (now === wanted) return;
    await new Promise((resolve) => { setTimeout(resolve, 100); });
  }
  assert.equal(now, wanted, step);
};
const tile = (title) => `#strip .t button:has(span:text-is("${title}"))`;
const chosen = async () => (await window.locator('#strip .t:has(.tick:checked) button span').allInnerTexts()).join();
const pressed = (id) => window.getAttribute(id, 'aria-pressed');
const inside = async (file) => Object.keys((await JSZip.loadAsync(fs.readFileSync(file))).files);
const folders = async (file) => [...new Set((await inside(file)).map((name) => name.split('/')[0]))].sort().join();
/** The next file goes here. */
async function saveAs(name) {
  const file = path.join(root, name);
  await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async (_, options) => { globalThis.offered = path(options ?? _); return { filePath }; }; function path(one) { return one?.defaultPath ?? ''; } }, file);
  return file;
}
const offered = async () => path.basename(await app.evaluate(() => globalThis.offered));
async function openFolder(folder) {
  await app.evaluate(({ dialog }, at) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [at] }); }, folder);
  if (await window.isVisible('#home')) await window.click('#home');
  await window.click('#folder');
  await until(async () => (await view()).project?.name, path.basename(folder));
}
async function exportTo(place) {
  if (!await window.isVisible('#studio')) await window.click('#tostudio');
  await window.click(`#to-${place}`);
  await window.waitForSelector(`#place [data-place="${place}"]:visible`);
}

/** The row above the picture: a tick, a click with the key, and what is on the picture stays another thing. */
async function row() {
  await window.waitForSelector('#choice:has-text("click pictures to choose several")');
  assert.equal(await window.locator('#together').count(), 0);
  await see('1 nothing chosen');
  await window.click(tile('Strap'));
  await window.click(tile('Clock'), { modifiers: ['ControlOrMeta'] });
  assert.equal(await chosen(), 'Strap,Clock');
  assert.equal(await pressed(tile('Strap')), 'true', 'the picture stays');
  assert.equal(await window.innerText('#tostudio'), 'Export (2)');
  // A plain click shows another one, and what is chosen stays.
  await window.click(tile('Score'));
  assert.deepEqual([await chosen(), await pressed(tile('Score'))], ['Strap,Clock', 'true']);
  await see('2 two chosen, another shown');
  await window.click('#together');
  await until(() => window.locator('#picture iframe').count(), 2);
  await see('3 together');
  // The keyboard gets there too, and loses its place nowhere.
  await window.focus('#pick-score');
  await window.keyboard.press('Space');
  await until(chosen, 'Strap,Clock,Score');
  assert.equal(await window.evaluate(() => document.activeElement.id), 'pick-score');
  await until(() => window.locator('#picture iframe').count(), 3);
  await window.click('#pickall');
  assert.equal(await window.locator('#together').isDisabled(), true, 'an upright one is among them');
  await window.click('#picknone');
  assert.deepEqual([await chosen(), await window.innerText('#tostudio')], ['', 'Export']);
}

/** The same choice in the panel, and one ZIP of it. */
async function zips() {
  await window.click(tile('Strap'));
  await exportTo('casparcg');
  assert.deepEqual([await pressed('#goall'), await window.innerText('#casparcg')], ['true', 'Save 4 for CasparCG']);
  await see('4 all for CasparCG');
  await window.click('#goonly');
  assert.deepEqual([await chosen(), await window.innerText('#casparcg')], ['Strap', 'Save for CasparCG']);
  await window.click('#gosome');
  await window.check('#go-clock');
  assert.equal(await chosen(), 'Strap,Clock');
  await see('5 two for CasparCG');
  const caspar = await saveAs('two.zip');
  await window.click('#casparcg');
  await window.waitForSelector('#saved:has-text("Checking the graphics")');
  await see('6 checking');
  await window.waitForSelector('#saved:has-text("Saved as two.zip")', { timeout: 90_000 });
  assert.equal(await offered(), 'Evening news (2 graphics) for CasparCG.zip');
  assert.equal(await folders(caspar), 'clock,strap');
  for (const name of ['clock', 'strap']) assert.ok((await inside(caspar)).some((one) => one.startsWith(`${name}/`) && one.endsWith('GETTING-ON-AIR.md')), name);
  await see('7 saved');
  // The choice goes from place to place. Nothing chosen saves nothing.
  await exportTo('ograf');
  assert.equal(await window.innerText('#ograf'), 'Save 2 as OGraf');
  await window.click('#gonone');
  assert.deepEqual([await window.innerText('#ograf'), await window.isDisabled('#ograf')], ['Choose a graphic', true]);
  await window.click('#goall');
  // Stop leaves nothing behind.
  const stopped = await saveAs('stopped.zip');
  await window.click('#ograf');
  await window.click('#saved button:has-text("Stop")');
  await window.waitForSelector('#saved:has-text("Stopped. No file was written.")');
  assert.equal(fs.existsSync(stopped), false);
  // What an editing program cannot play is named, and saved all the same.
  const ograf = await saveAs('ograf.zip');
  // What stands below a picture goes into the file, and the graphic itself stays as it is.
  const page = path.join(project, 'strap', fs.readdirSync(path.join(project, 'strap')).find((name) => /\.html$/.test(name) && name !== 'controlpanel.html'));
  const was = fs.readFileSync(page, 'utf8');
  await window.keyboard.press('Escape');
  await window.click(tile('Strap'));
  const small = async () => (await view()).graphics.find(({ title }) => title === 'Strap')?.thumbnail;
  await until(async () => Boolean(await small()), true, 60);
  const before = await small();
  await window.frameLocator('#fields iframe').locator('.field[data-key="f0"] input').fill('Mira Vale');
  // The small picture of it says the same.
  await until(async () => await small() !== before, true, 60);
  await see('7a typed words on the small picture');
  if (pictures) for (const [name, picture] of [['before', before], ['typed', await small()]]) fs.writeFileSync(path.join(pictures, `export 7a ${name}.png`), Buffer.from(picture.split(',')[1], 'base64'));
  await exportTo('ograf');
  await window.click('#ograf');
  await window.waitForSelector('#saved:has-text("Saved as ograf.zip")', { timeout: 90_000 });
  assert.ok(await window.isVisible('#saved button:has-text("Show in folder")'));
  const pack = await JSZip.loadAsync(fs.readFileSync(ograf));
  const manifests = await Promise.all(Object.keys(pack.files).filter((name) => name.endsWith('.ograf.json')).map(async (file) => ({ ...JSON.parse(await pack.file(file).async('string')), file })));
  assert.deepEqual(manifests.map(({ file }) => path.basename(file)).sort(), ['Strap upright.ograf.json', 'clock.ograf.json', 'score.ograf.json', 'strap.ograf.json']);
  const said = (await window.innerText('#saved')).split('\n').find((line) => line.includes('DaVinci Resolve')) ?? '';
  for (const { name, supportsNonRealTime } of manifests) assert.equal(said.includes(`“${name}”`), !supportsNonRealTime, name);
  assert.equal(Object.values(manifests.find(({ file }) => path.basename(file) === 'strap.ograf.json').schema.properties)[0].default, 'Mira Vale');
  assert.equal(fs.readFileSync(page, 'utf8'), was);
  await see('7b saved as OGraf');
  // A page that keeps its words where Creator cannot write them: the person hears it also with the panel closed.
  const odd = was.replace(/("field":\s*"f0"[^}]*?),\s*"value":\s*"[^"]*"/, '$1').replace(/(id="f0"[^>]*>)[^<]*/, '$1<i>Mira</i>');
  assert.notEqual(odd, was);
  fs.writeFileSync(page, odd);
  await window.keyboard.press('Escape');
  await window.waitForTimeout(1500);
  await window.frameLocator('#fields iframe').locator('.field[data-key="f0"] input').fill('Ada Moon');
  await exportTo('ograf');
  await window.click('#ograf');
  await window.keyboard.press('Escape');
  await until(() => window.innerText('#drawing span'), 'The OGraf file is without what you typed', 90);
  await see('7c without the words');
  await exportTo('ograf');
  assert.match(await window.innerText('#saved'), /Saved as ograf\.zip[^]*What you typed below “Strap” is not in the file/);
  fs.writeFileSync(page, was);
  // The next export is asked what was typed, and that is told from the files that the panel has taken.
  await until(() => window.frameLocator('#fields iframe').locator('body').evaluate(() => typeof window.creatorFrom?.files?.f0), 'string');
  await window.keyboard.press('Escape');
}

/** SPX takes the shapes one after the other. */
async function spx() {
  await exportTo('spx');
  await window.waitForSelector('#gowide:has-text("3 wide")[aria-pressed=true]');
  assert.equal(await window.innerText('#spx'), 'Save 3 for SPX');
  await window.click('#goupright');
  await until(() => window.innerText('#spx'), 'Save for SPX');
  await see('8 SPX by shape');
  await window.click('#gowide');
  await until(() => window.innerText('#spxbehind'), 'Not in this file: what you typed in the fields of “Strap” (it has several cues), folders, pins, and notes.');
  await window.keyboard.press('Escape');
}

/** The person's own graphics take both shapes, so that place stays when only the other shape is chosen. */
async function mine() {
  await exportTo('studio');
  await window.click('#studioplan button:has-text("Sign in")');
  await window.click('#studiowhere label:has-text("My graphics, no rundown")');
  await window.waitForSelector('#studioplan button:text-is("Add 4 to my graphics")');
  await window.click('#gosome');
  await window.click('#gonone');
  await window.check('#go-phone');
  await window.waitForSelector('#studioplan button:text-is("Add to my graphics")');
  assert.equal(await window.isChecked('#studiowhere input[value=library]'), true);
  await see('8b only mine');
  await window.click('#studiowhere label:has-text("New rundown")');
  await until(async () => /upright/.test(await window.inputValue('#production')), true);
  await window.keyboard.press('Escape');
  await window.click('#picknone');
}

/** One with a fault: the check finds it, and the person says what becomes of it. */
async function faulty() {
  const page = path.join(project, 'score', 'js', 'template.js');
  const was = fs.readFileSync(page, 'utf8');
  fs.writeFileSync(page, `${was}\nthrow new Error('It does not run');\n`);
  await until(async () => (await view()).checks.score === 'passed', false);
  await exportTo('casparcg');
  const file = await saveAs('faulty.zip');
  await window.click('#casparcg');
  await window.waitForSelector('#saved:has-text("Not saved. This one needs attention:"):has-text("Score")', { timeout: 90_000 });
  assert.equal(fs.existsSync(file), false);
  await see('9 one needs attention');
  await window.click('#saved button:has-text("Save without it")');
  await window.waitForSelector('#saved:has-text("Saved as faulty.zip")', { timeout: 90_000 });
  assert.equal(await folders(file), 'clock,strap,strap_upright');
  await window.click('#casparcg');
  await window.click('#saved button:has-text("Save anyway")');
  await window.waitForSelector('#saved:has-text("Saved as faulty.zip")', { timeout: 90_000 });
  assert.equal(await folders(file), 'clock,score,strap,strap_upright');
  // SPX takes none with a fault, so it has no such way.
  await exportTo('spx');
  await window.click('#spx');
  await window.waitForSelector('#saved button:has-text("Save without it")');
  assert.equal(await window.locator('#saved button:has-text("Save anyway")').count(), 0);
  // A backup keeps it as it is. Playout takes no file with a graphic that its own check refuses, so that is said.
  await exportTo('pack');
  await window.waitForSelector('#place :text("“Score” needs attention, and goes in as it is. NoaCG Playout may refuse the file until it is repaired.")');
  await exportTo('spx');
  await window.click('#spx');
  await window.click('#saved button:has-text("Repair")');
  await until(() => window.inputValue('#message'), 'The check found something in “Score”. Repair it.');
  await window.fill('#message', '');
  fs.writeFileSync(page, was);
}

/** A backup of all, opened in a new project and once more in the same. */
async function backup() {
  const field = (name) => window.frameLocator('#fields iframe').locator(`.field[data-key="${name}"] input`);
  const shown = () => window.frameLocator('#picture iframe').locator('#f0').first().innerText();
  await window.click(tile('Clock'));
  const sample = await field('f0').inputValue();
  await field('f0').fill('Aino Laine');
  await field('f0').press('Enter');
  await until(shown, 'Aino Laine');
  await exportTo('pack');
  await window.waitForSelector('#to-pack:has-text("Backup file")');
  await see('10 backup');
  const file = await saveAs('night backup.json');
  await window.click('#pack');
  await window.waitForSelector('#saved:has-text("Saved as night backup.json")', { timeout: 60_000 });
  assert.equal(await offered(), 'Evening news backup.json');
  await window.keyboard.press('Escape');
  const other = path.join(root, 'shows', 'Other computer');
  fs.mkdirSync(other);
  await openFolder(other);
  const bring = async (count) => {
    await window.evaluate(([name, text]) => {
      const data = new DataTransfer();
      data.items.add(new File([text], name));
      document.querySelector('#canvas').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
    }, [path.basename(file), fs.readFileSync(file, 'utf8')]);
    await until(async () => (await view()).graphics.length, count, 60);
  };
  const order = (at) => JSON.parse(fs.readFileSync(path.join(at, 'rundown.json'), 'utf8'));
  await bring(4);
  const { stays: _, ...wanted } = order(project);
  assert.deepEqual((({ stays: __, ...came }) => came)(order(other)), wanted);
  // The words that were typed stand on the picture and below it, also once the project is opened again.
  for (const again of [false, true]) {
    if (again) await openFolder(other);
    await window.click(tile('Clock'));
    await until(() => field('f0').inputValue(), 'Aino Laine');
    await until(shown, 'Aino Laine');
    await see(`11 on another computer${again ? ', opened again' : ''}`);
  }
  assert.notEqual(sample, 'Aino Laine');
  await bring(8);
  await until(async () => (await window.innerText('#notice')).startsWith('Names that were taken got a number: “'), true);
  const twice = order(other);
  assert.deepEqual([twice.cues.length, twice.folders.map(({ name }) => name).join(), twice.pins.length], [wanted.cues.length * 2, 'Guests,Guests 2', 2]);
  await see('12 the same once more');
  await window.click('#undo');
  await until(async () => (await view()).graphics.length, 4);
  assert.deepEqual((({ stays: __, ...came }) => came)(order(other)), wanted);
}

try {
  if (pictures) fs.mkdirSync(pictures, { recursive: true });
  const make = async (folder, ...how) => { const made = await noacg(['scaffold', ...how, '--out', path.join(project, folder)]); assert.ok(made.ok, made.output); };
  await Promise.all([
    make('strap', '--type', 'lower-third', '--name', 'Strap'), make('clock', '--type', 'lower-third', '--name', 'Clock'),
    make('score', '--type', 'lower-third', '--name', 'Score'), make('phone', '--type', 'lower-third', '--name', 'Strap upright', '--resolution', '1080x1920'),
  ]);
  fs.writeFileSync(path.join(project, 'rundown.json'), JSON.stringify({
    cues: [{ graphic: 'Strap', label: 'Anna', values: { f0: 'Anna Virtanen' } }, { graphic: 'Strap', label: 'Ben', values: { f0: 'Ben Hill' }, note: 'After the film' }, { graphic: 'Clock', label: 'Clock' }, { graphic: 'Score', label: 'Score' }, { graphic: 'Strap upright', label: 'Phone' }],
    folders: [{ name: 'Guests', cues: ['Anna', 'Ben'] }], pins: [{ cue: 'Clock' }],
  }));
  fs.writeFileSync(path.join(root, 'signed.txt'), 'yes');
  app = await _electron.launch({
    executablePath: electron,
    args: [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), ...(process.env.CREATOR_SHARP ? ['--force-device-scale-factor=2'] : []), fileURLToPath(new URL('window-start.mjs', import.meta.url))],
    env: { ...process.env, CREATOR_TEST: root, STAND_IN_GRAPHIC: path.join(project, 'strap') },
  });
  window = await app.firstWindow();
  window.setDefaultTimeout(20_000);
  window.on('pageerror', (error) => { throw error; });
  await window.waitForSelector('#newproject');
  await openFolder(project);
  await until(async () => (await view()).graphics.length, 4);
  for (const journey of [row, zips, spx, mine, faulty, backup]) await journey();
  console.log('Export went through the window.');
} catch (error) {
  console.error(`After "${step}":`, error);
  await see('fault').catch(() => {});
  process.exitCode = 1;
} finally {
  await app?.close().catch(() => {});
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
