// It imports the catalog, so any template change selects it.
// covers: src/templates/cornerBug/**, src/templates/types/identityBugs.ts
//
// A TAKE OF A LIVE STATUS BUG STARTS LIVE, WITH THE OPERATOR'S OWN STATUS WORD (#3275). The status
// states change the look through a call (bugStatusReplay and its siblings), which writes the word
// and a class; a Take puts back keyframes, hides and spans but never a call's effects. Before the
// fix an operator who switched to Replay, took the bug off and took it again aired REPLAY.
//
// Every design on the live-bug type, every status state, on the catalog emit: Take, the state's
// event, Out, Take. The second Take must read like the first, word and root classes both. The
// operator's Status is set to a word that is NOT the Live word, so a fix that paints the Live
// word over what the operator typed fails here too.

import { test, expect } from '@playwright/test';
import { toApp } from './_bench';
import { installDoor } from './_door';
import { installGraphicBody } from './_graphicBody';
import { graphicTemplate, ografFiles } from './_ografBuild';

// The OGraf test serves the package from an origin the app does not boot; it needs the door too.
test.beforeEach(({ context }) => installDoor(context));

const DESIGNS = ['bug09', 'bug10', 'bug11', 'bug12'];
const STATES = ['replay', 'standby'];

interface Look { word: string; classes: string; state: string }

test('a second Take of every live status design reads like the first, from every status state', async ({ page }) => {
  await toApp(page);
  const rows = await page.evaluate(async ([designs, states]) => {
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const all = Object.values(CATALOG).flat() as { id: string; create: (o: object) => unknown }[];
    const out: { design: string; state: string; first: Look; changed: Look; again: Look; edited: Look }[] = [];
    for (const id of designs) {
      for (const state of states) {
        const frame = document.createElement('iframe');
        frame.style.cssText = 'position:fixed;left:0;top:0;width:1280px;height:720px;border:0;opacity:0.01;';
        document.body.appendChild(frame);
        const variant = all.find((v) => v.id === id)!;
        await new Promise((res) => { frame.onload = res; frame.srcdoc = composeDocument(variant.create({}) as never); });
        // Driven like a playout: everything through the graphic's own globals.
        const w = frame.contentWindow as unknown as Record<string, (...a: unknown[]) => unknown>;
        const doc = frame.contentDocument!;
        // Run every running timeline to its end, so each call has fired (GSAP does not tick headless).
        const gsap = (w as unknown as { gsap: { globalTimeline: { getChildren: () => { progress: (n: number) => void }[] } } }).gsap;
        const settle = () => gsap.globalTimeline.getChildren().forEach((t) => t.progress(1));
        const look = (): Look => ({
          word: doc.getElementById('f0')!.textContent ?? '',
          classes: doc.querySelector('.corner-bug')!.className,
          state: JSON.stringify((w.noacgMachineState() as { groups: Record<string, string> }).groups),
        });
        // The operator's own Status: not the Live word, so painting the Live word over it fails.
        w.update({ f0: 'ON AIR' });
        w.play(); settle();
        const first = look();
        w.noacgDispatch(state); settle();
        const changed = look();
        w.stop(); settle();
        w.play(); settle();
        const again = look();
        // The operator edits Status while off air in a status state: the next Take shows the edit.
        w.noacgDispatch(state); settle();
        w.stop(); settle();
        w.update({ f0: 'EN DIRECT' });
        w.play(); settle();
        const edited = look();
        out.push({ design: id, state, first, changed, again, edited });
        frame.remove();
      }
    }
    return out;
  }, [DESIGNS, STATES] as const);

  expect(rows).toHaveLength(DESIGNS.length * STATES.length);
  for (const row of rows) {
    const at = `${row.design} ${row.state}`;
    expect(row.first.word, `${at}: the first Take airs the operator's Status`).toBe('ON AIR');
    expect(row.first.classes, `${at}: the first Take carries no status tag`).toBe('corner-bug');
    expect(row.changed.word, `${at}: the event paints its own word`).toBe(row.state.toUpperCase());
    expect(row.changed.classes, `${at}: the event tags the root`).toBe(`corner-bug is-${row.state}`);
    expect(row.again, `${at}: Out then Take reads like the first Take`).toEqual(row.first);
    expect(row.edited.word, `${at}: a Status edited off air airs on the next Take`).toBe('EN DIRECT');
    expect(row.edited.classes, `${at}: ...with no status tag`).toBe('corner-bug');
  }
});

test('the exported OGraf package takes the live status bug back to the operator\'s Status the same way', async ({ page }) => {
  // The other exports (HTML, SPX, CasparCG) ship the same template.js the studio frame above runs;
  // OGraf is the one that wraps it, in a shadow root behind its own actions.
  await toApp(page);
  const files = await ografFiles(page, await graphicTemplate(page, { kind: 'design', id: 'bug09' }));
  if (typeof files === 'string') throw new Error(files);
  const origin = 'http://ograf-live-bug.local';
  await page.route(`${origin}/**`, (route) => {
    const body = files.get(new URL(route.request().url()).pathname.replace(/^\//, ''));
    if (body == null) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ status: 200, contentType: 'application/javascript', headers: { 'access-control-allow-origin': '*' }, body });
  });
  await installGraphicBody(page);

  const looks = await page.evaluate(async (from) => {
    const mod = await import(`${from}/graphic.mjs`);
    customElements.define('ograf-live-bug-under-test', mod.default);
    type Driver = HTMLElement & {
      load(p: unknown): Promise<unknown>;
      updateAction(p: unknown): Promise<unknown>;
      playAction(p: unknown): Promise<unknown>;
      stopAction(p: unknown): Promise<unknown>;
      customAction(p: unknown): Promise<unknown>;
      dispose(p?: unknown): Promise<unknown>;
    };
    const el = document.createElement('ograf-live-bug-under-test') as Driver;
    document.body.appendChild(el);
    await el.load({ data: {}, renderType: 'realtime', renderCharacteristics: {} });
    const body = graphicBody(el);
    const look = () => ({ word: body.querySelector('#f0')!.textContent, classes: body.querySelector('.corner-bug')!.className });
    await el.updateAction({ data: { f0: 'ON AIR' }, skipAnimation: true });
    await el.playAction({ skipAnimation: true });
    const first = look();
    await el.customAction({ id: 'replay', skipAnimation: true });
    const changed = look();
    await el.stopAction({ skipAnimation: true });
    await el.playAction({ skipAnimation: true });
    const again = look();
    await el.dispose({});
    el.remove();
    return { first, changed, again };
  }, origin);

  expect(looks.first, 'the first Take').toEqual({ word: 'ON AIR', classes: 'corner-bug' });
  expect(looks.changed, 'Replay').toEqual({ word: 'REPLAY', classes: 'corner-bug is-replay' });
  expect(looks.again, 'Out then Take reads like the first Take').toEqual(looks.first);
});
