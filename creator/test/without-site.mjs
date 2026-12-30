// What a person sees while noacg.studio cannot be reached: a template, an edit, Undo and Redo are checked with
// the kept copy of the page, and a quiet line says so. What needs the internet says that. For window.mjs and window-package.mjs, which open the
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
  await window.waitForSelector('#picture iframe', { timeout: 90_000 });
  // Made here, so it is checked after its first edit.
  const [{ name }] = (await view()).graphics;
  const edit = async (text) => {
    await window.evaluate((words) => window.creator.do('text', ...words), [name, '#f0', text]);
    // It waits for its own check first.
    await window.waitForSelector('#state:has-text("Still to check")');
    return checked();
  };
  const line = await edit('Home league');
  await edit('Away league');
  await window.click('#undo');
  await checked();
  await window.click('#redo');
  assert.equal(await checked(), line);
  // Nobody is signed in here. With a sign-in the words are the same (studio.test.mjs).
  await window.click('#tostudio');
  await window.click('#to-studio');
  await window.waitForSelector('#studioplan .bad:has-text("noacg.studio could not be reached. Check the internet connection")', { timeout: 30_000 });
  await window.click('#studioplan button:has-text("Try again")');
  await window.waitForSelector('#studioplan .bad:has-text("noacg.studio could not be reached")', { timeout: 30_000 });
  assert.equal(await window.locator('#studioplan button:has-text("Sign in")').count(), 0);
  await window.keyboard.press('Escape');
  return line;
}
