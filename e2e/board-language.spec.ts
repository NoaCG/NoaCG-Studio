// covers: src/templates/infographics/**

import { test, expect } from '@playwright/test';

// A data board says everything it prints in the language its Board language field names
// (templates/infographics/boardWords.ts, issue #972). The boards are discovered by that field, so
// a new one is held to this the day it lands.

interface Said { id: string; en: string[]; fi: string[]; sv: string[]; typed: string[]; back: string[]; count: string[]; data: string[] }

const SWEEP = `(async () => {
  const { INFOGRAPHICS } = await __noacgImport('/src/templates/infographics/index.ts');
  const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
  const out = [];
  for (const variant of INFOGRAPHICS) {
    const tpl = variant.create({});
    const language = tpl.fields.find((f) => f.title === 'Board language');
    if (!language) continue;
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;left:-4000px;top:0;width:1920px;height:1080px;';
    document.body.appendChild(f);
    await new Promise((res) => { f.onload = res; f.srcdoc = composeDocument(tpl, {}); });
    const win = f.contentWindow, doc = win.document;
    // Every drawn word, one per element that holds text of its own.
    const said = () => [...doc.querySelectorAll('.infographic-box *')]
      .map((el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join('').trim())
      .filter((t) => /[^\\W\\d_]/.test(t));
    const say = (data) => { win.update(JSON.stringify(data)); return said(); };
    const defaults = Object.fromEntries(tpl.fields.map((x) => [x.field, x.value]));
    const words = tpl.fields.filter((x) => x.ftype === 'textfield').map((x) => x.field);
    out.push({
      id: variant.id,
      en: say(defaults),
      fi: say({ [language.field]: 'fi' }),
      sv: say({ [language.field]: 'sv' }),
      typed: say(Object.fromEntries(words.map((id) => [id, 'TYPED {n}']))),
      back: say({ ...defaults }),
      // Tonight's figure inside the board's own phrase is not a typed phrase.
      count: say({ ...Object.fromEntries(words.map((id) => [id, defaults[id].replace(/\\d+/, '77')])), [language.field]: 'fi' }),
      // Names somebody types - parties, districts, candidates - and a bare unit are not words.
      data: tpl.fields.filter((x) => x.ftype === 'textarea' || / (name|party)$/.test(x.title) || x.title === 'Unit' && x.value.length === 1)
        .flatMap((x) => x.value.split('\\n').map((l) => l.split('|')[0].trim())),
    });
    f.remove();
  }
  return out;
})()`;

test('every board says its own words in Finnish and Swedish, and typed words as typed', async ({ page }) => {
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const boards = (await page.evaluate(SWEEP)) as Said[];

  // The five election boards, the four of the Election kit and the five goal meters.
  expect(boards.length).toBeGreaterThanOrEqual(14);
  for (const b of boards) {
    const english = b.en.filter((t) => !b.data.includes(t));
    expect(english.length, `${b.id} prints words`).toBeGreaterThan(0);
    for (const language of ['fi', 'sv'] as const) {
      expect(b[language].filter((t) => english.includes(t)), `${b.id} in ${language}`).toEqual([]);
      expect(b[language].length, `${b.id} in ${language} says as much as in English`).toBe(b.en.length);
      expect(b[language].join(' ')).not.toContain('{n}');
    }
    // Still in Swedish here: a typed word wins over the board's own.
    for (const t of b.typed.filter((x) => !b.data.includes(x))) expect(t, b.id).toMatch(/^TYPED/);
    expect(b.count.filter((t) => english.some((e) => /\d/.test(e) && e.replace(/\d+/, '77') === t)), b.id).toEqual([]);
    expect(b.back, `${b.id} back in English`).toEqual(b.en);
  }
});

test('exactly a majority is said in words, in every language', async ({ page }) => {
  await page.goto('/app');
  await page.keyboard.press('Escape');
  const said = await page.evaluate(async () => {
    const { variantById } = await import('/src/templates/catalog.ts' as string);
    const { composeDocument } = await import('/src/preview/composeDocument.ts' as string);
    const out: Record<string, string[]> = {};
    for (const id of ['ig35', 'ig44']) {
      const frame = document.createElement('iframe');
      frame.srcdoc = composeDocument(variantById(id).create({}), {});
      await new Promise((done) => { frame.onload = done; document.body.append(frame); });
      const win = frame.contentWindow as Window & { update(data: string): void };
      const language = win.document.querySelector('[data-number-style]')!.id;
      const read = (data: object) => {
        win.update(JSON.stringify(data));
        return win.document.getElementById('infographic-margin')!.textContent!;
      };
      out[id] = ['en', 'fi', 'sv'].map((code) => read({ f0: '101', f1: '101', [language]: code }));
      out[id].push(read({ f0: '102', [language]: 'en' }), read({ f0: '100' }));
      frame.remove();
    }
    return out;
  });
  for (const id of ['ig35', 'ig44']) {
    expect(said[id], id).toEqual(['MAJORITY', 'ENEMMISTÖ', 'MAJORITET', '+1 OVER', '1 SHORT']);
  }
});
