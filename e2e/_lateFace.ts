import { expect, type Page } from '@playwright/test';

// A FACE THAT LANDS AFTER THE PAGE SETTLED (#3020, #775). A face is fetched only once some text
// needs it, so a value written by update() that needs a face nothing used at load (a latin-ext
// letter, a line hidden at load in its own family) starts that face after document.fonts.ready.
// This mounts a catalog design twice, the way the preview composes it, and writes the same value
// into both in a face (Playfair Display, under its own name) declared just before the update():
//  - LATE: the face's file is held back (lateFaceRoute), so update() measures the fallback.
//  - FROM THE START: the face is loaded before the update().
// A runtime that refits when the face lands reads the same in both.

/** Hold the late face's file back long enough that update() surely measures the fallback. */
export async function lateFaceRoute(page: Page): Promise<void> {
  await page.route('**/fonts/playfair-display.woff2*', async (route) => {
    await new Promise((r) => setTimeout(r, 1000));
    await route.continue();
  });
}

export interface LateFaceReading {
  /** The late face's status right after update(): 'loading' proves it was late. */
  lateStatus: string;
  /** Every element holding text: id or class, font size, laid-out width and height. */
  late: string[];
  fromStart: string[];
}

/** Mount `id`, write `payload` with a late face and with the face there from the start. A string
 *  payload is written into every text field. */
export async function lateFaceReading(page: Page, id: string, payload: Record<string, string> | string): Promise<LateFaceReading> {
  return page.evaluate(async ({ id, payload }) => {
    const { variantById } = await __noacgImport('/src/templates/catalog.ts');
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const tpl = variantById(id)!.create({});
    const values = typeof payload === 'string'
      ? Object.fromEntries(tpl.fields.filter((f) => f.ftype === 'textfield' || f.ftype === 'textarea').map((f) => [f.field, payload]))
      : payload;
    const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    async function run(faceFirst: boolean) {
      const frame = document.createElement('iframe');
      frame.style.cssText = `position:fixed;left:-10000px;top:0;border:0;width:${tpl.resolution.width}px;height:${tpl.resolution.height}px`;
      await new Promise((r) => { frame.onload = r; frame.srcdoc = composeDocument(tpl); document.body.append(frame); });
      const win = frame.contentWindow as unknown as Window & { update(data: string): void };
      const doc = frame.contentDocument!;
      await doc.fonts.ready;
      await frames();
      const style = doc.createElement('style');
      style.textContent = '@font-face{font-family:LateFace;src:url(/fonts/playfair-display.woff2);font-weight:100 900}' +
        'body,body *{font-family:LateFace,Arial,sans-serif!important}';
      doc.head.append(style);
      if (faceFirst) await doc.fonts.load('16px LateFace');
      win.update(JSON.stringify(values));
      const face = () => [...doc.fonts].find((f) => f.family === 'LateFace')!;
      const lateStatus = face().status;
      // Nothing laid out asked for the face: no event will come, so answer now and let the
      // status assertion say why.
      if (lateStatus === 'unloaded') { frame.remove(); return { lateStatus, read: [] }; }
      while (face().status === 'loading') {
        await new Promise((r) => { for (const type of ['loadingdone', 'loadingerror']) doc.fonts.addEventListener(type, r, { once: true }); });
      }
      await doc.fonts.ready;
      await frames();
      const read = [...doc.body.querySelectorAll<HTMLElement>('*')]
        .filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()))
        .map((el) => {
          const box = el.getBoundingClientRect();
          return `${el.id || el.className}: ${getComputedStyle(el).fontSize} ${Math.round(box.width)}x${Math.round(box.height)}`;
        });
      frame.remove();
      return { lateStatus, read };
    }
    const late = await run(false), fromStart = await run(true);
    return { lateStatus: late.lateStatus, late: late.read, fromStart: fromStart.read };
  }, { id, payload });
}

/** The late face was late, and the design ends as it does with the face there from the start. */
export async function expectLateFaceMatches(page: Page, id: string, payload: Record<string, string> | string): Promise<void> {
  const got = await lateFaceReading(page, id, payload);
  expect(got.lateStatus, `${id}: the face was not late, so this measures nothing`).toBe('loading');
  expect(got.late, id).toEqual(got.fromStart);
}
