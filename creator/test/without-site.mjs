// What a person sees while noacg.studio cannot be reached: a template, an edit, Undo and Redo are checked with
// the kept copy of the page, and a quiet line says so. For window.mjs and window-package.mjs, which open the
// window with such a copy and without the site.
import assert from 'node:assert/strict';

const LINE = /^Checked without noacg\.studio, with the page of \d+ \w+( \d{4})?$/;

/** With an empty project open. @returns {Promise<string>} the line */
export async function withoutSite(window) {
  const view = () => window.evaluate(() => window.creator.do('view'));
  const checked = async () => {
    await window.waitForSelector('#state.good:has-text("Checked, no problem found") small', { timeout: 90_000 });
    const line = await window.innerText('#state small');
    assert.match(line, LINE);
    return line;
  };
  await window.click('#starts button:has-text("Templates")');
  await window.click('#kits .grid button:has-text("Sports")');
  for (const box of await window.locator('#kits input:not([value="st01"])').all()) await box.setChecked(false);
  await window.click('#kits .first');
  await window.waitForSelector('#strip button:has-text("Standings"), #picture iframe', { timeout: 90_000 });
  const line = await checked();
  const [{ name }] = (await view()).graphics;
  await window.evaluate((graphic) => window.creator.do('text', graphic, '#f0', 'Home league'), name);
  // It waits for its own check first.
  await window.waitForSelector('#state:has-text("Still to check")');
  await checked();
  await window.click('#undo');
  await checked();
  await window.click('#redo');
  await checked();
  assert.deepEqual(Object.keys((await view()).kept), [name]);
  // Nothing goes to a library without the site.
  await window.evaluate(() => window.creator.do('undo'));
  return line;
}
