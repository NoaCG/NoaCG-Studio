// covers: src/export/targets/htmlOverlay.ts, src/assets/graphicSoundRuntime.ts
// focus
import { test, expect, type Page } from '@playwright/test';
import { relayServe, routeOrigin } from './_relay';

// The browser's ordinary rule: no sound before a press. Every other sound spec turns it off.
test.use({ launchOptions: { args: ['--autoplay-policy=document-user-activation-required'] } });

const HARNESS = `
  const { emitAnimRegion } = await __noacgImport('/src/templates/shared/animRuntime.ts');
  const { runtimeJs } = await __noacgImport('/src/templates/shared/base.ts');
  const { createBlankTemplate } = await __noacgImport('/src/templates/blank.ts');
  const { replaceDefinitionInHtml } = await __noacgImport('/src/model/spxDefinition.ts');
  const { htmlOverlayTarget } = await __noacgImport('/src/export/targets/htmlOverlay.ts');
  const sound = (id, mode = 'one-shot', levelDb = 0, enabled = true) => ({ id, asset: 'sounds/tone.wav', enabled, levelDb, mode });
  const step = (name, sound) => ({ name, duration: 0.05, ease: 'none', layers: { '#box': { opacity: [{ time: 0, value: 1 }] } }, ...(sound ? { sound } : {}) });
  function tone() {
    const n = 24000, bytes = new ArrayBuffer(44 + n * 2), v = new DataView(bytes);
    const str = (at, s) => [...s].forEach((c, i) => v.setUint8(at+i, c.charCodeAt(0)));
    str(0, 'RIFF'); v.setUint32(4, 36+n*2, true); str(8, 'WAVE'); str(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 48000, true); v.setUint32(28, 96000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    str(36, 'data'); v.setUint32(40, n*2, true);
    for(let i=0;i<n;i++) v.setInt16(44+i*2, Math.sin(i*2*Math.PI*1000/48000)*8000, true);
    return 'data:audio/wav;base64,' + btoa(String.fromCharCode(...new Uint8Array(bytes)));
  }
  function tpl(data) {
    const t = createBlankTemplate();
    t.name = 'Sound proof';
    t.html = replaceDefinitionInHtml('<!doctype html><html><head></head><body><div id="box">Sound proof</div></body></html>', t.settings, []);
    t.css = '#box { opacity: 0; color: white; font-size: 40px; }';
    t.js = runtimeJs(t.name, emitAnimRegion(data));
    t.assets = [{ path: 'sounds/tone.wav', data: tone() }];
    return t;
  }
  const linear = () => ({version:2, root:'#box', speed:1, steps:[step('In', sound('in')),step('Reveal',sound('reveal')),step('Out',sound('out'))]});
  function countdown() {
    const d = linear();
    d.machine = {groups:[{id:'main',initial:'off',defaultPath:['ready','hold','out'],states:[
      {id:'off'}, {id:'ready'}, {id:'hold'}, {id:'out'},
      {id:'running',timeline:step('Running',sound('tick','loop',-12))},
      {id:'paused',timeline:step('Paused')}, {id:'warning',timeline:step('Warning',sound('tick','loop',-12))}
    ],transitions:[
      {from:'ready',to:'running',trigger:'operator',event:'start'},
      {from:'running',to:'paused',trigger:'operator',event:'pause'},
      {from:'warning',to:'paused',trigger:'operator',event:'pause'},
      {from:'paused',to:'running',trigger:'operator',event:'resume'},
      {from:'running',to:'warning',trigger:'timer',after:0.1},
      {from:'running',to:'ready',trigger:'operator',event:'reset'},
      {from:'paused',to:'ready',trigger:'operator',event:'reset'},
      {from:'warning',to:'ready',trigger:'operator',event:'reset'}
    ]}]};
    return d;
  }
  const exported = async (t) => (await htmlOverlayTarget.build(t)).file(/\\.html$/).find(f => !/controlpanel/.test(f.name)).async('string');
`;

/** The exported page of `graphic`, open in a browser that keeps it silent, with every sound start counted. */
async function openExport(page: Page, graphic: string, query = ''): Promise<Page> {
  await page.goto('/app');
  const html = await page.evaluate(`(async () => { ${HARNESS} return exported(${graphic}); })()`) as string;
  const out = await page.context().newPage();
  await out.addInitScript(`window.starts = []; const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function () { window.starts.push(this.loop ? 'loop' : 'shot'); return start.apply(this, arguments); };`);
  await routeOrigin(out, 'http://sound-press.local', relayServe(new Map([['graphic.html', html]])).serve);
  await out.goto(`http://sound-press.local/graphic.html${query}`);
  if (!query) await expect.poll(() => out.evaluate('window.noacgStepsPlayed'), { message: 'it plays by itself' }).toBe(1);
  await expect.poll(() => out.evaluate('noacgSoundStatus()')).toContain('blocked');
  expect(await out.evaluate('starts')).toEqual([]);
  return out;
}
const settled = (page: Page) => page.waitForTimeout(300);

for (const press of ['click', 'key'] as const) {
  test(`a ${press} on an exported page turns its sounds on, and plays none that was missed (#5258)`, async ({ page }) => {
    const out = await openExport(page, 'tpl(linear())');
    if (press === 'click') await out.mouse.click(200, 200);
    else await out.keyboard.press('a');
    await expect.poll(() => out.evaluate('noacgSoundStatus()')).toBeNull();
    await settled(out);
    expect(await out.evaluate('starts'), 'the missed entrance stays silent').toEqual([]);
    await out.evaluate('next()');
    expect(await out.evaluate('starts'), 'the next cue is heard').toEqual(['shot']);
    await out.mouse.click(200, 200); await settled(out);
    expect(await out.evaluate('starts'), 'a later press does nothing').toEqual(['shot']);
  });
}

test('a press joins the loop that belongs to what is on screen, once (#5258)', async ({ page }) => {
  const out = await openExport(page, "(() => { const d = countdown(); d.machine.groups[0].transitions = d.machine.groups[0].transitions.filter(t => t.trigger !== 'timer'); return tpl(d); })()");
  await out.evaluate("noacgDispatch('start')");
  expect(await out.evaluate('starts')).toEqual([]);
  await out.mouse.click(200, 200);
  await expect.poll(() => out.evaluate('starts')).toEqual(['loop']);
  await out.mouse.click(200, 200); await settled(out);
  expect(await out.evaluate('starts')).toEqual(['loop']);
});

test('a press still turns the sounds on after the page was left and came back with Back (#5258)', async ({ page }) => {
  const out = await openExport(page, 'tpl(linear())');
  // `evaluate` counts as a press, so the browser's answer is stood in: unanswered until the click lands,
  // and then every resume asked for before it is answered too.
  await out.evaluate(`{ const context = noacgSoundContext, resume = context.resume.bind(context), waiting = []; let allowed = false;
    context.resume = () => allowed ? resume().then(() => { waiting.splice(0).forEach(done => done()); }) : new Promise(done => waiting.push(done));
    window.addEventListener('pointerup', () => { allowed = true; }, true);
    for (const type of ['pagehide', 'pageshow']) window.dispatchEvent(new PageTransitionEvent(type, { persisted: true })); }`);
  await settled(out);
  expect(await out.evaluate('noacgSoundContext.state')).toBe('suspended');
  await out.mouse.click(200, 200);
  await expect.poll(() => out.evaluate('[noacgSoundStatus(), noacgSoundCached]')).toEqual([null, false]);
  await out.evaluate('next()');
  expect(await out.evaluate('starts')).toEqual(['shot']);
});

test('a page the controller runs is unlocked by a press too, and plays from its next cue (#5258)', async ({ page }) => {
  const out = await openExport(page, 'tpl(linear())', '?stream=program');
  await out.evaluate('play()'); expect(await out.evaluate('starts')).toEqual([]);
  await out.mouse.click(200, 200);
  await expect.poll(() => out.evaluate('noacgSoundStatus()')).toBeNull();
  await settled(out); expect(await out.evaluate('starts')).toEqual([]);
  await out.evaluate('next()'); expect(await out.evaluate('starts')).toEqual(['shot']);
});

test('an export opened again in Studio carries the press once, and a silent graphic not at all (#5258)', async ({ page }) => {
  await page.goto('/app');
  const counts = await page.evaluate(`(async () => { ${HARNESS}
    const { importHtmlTemplate } = await __noacgImport('/src/model/importTemplate.ts');
    const blocks = html => html.split('id="noacg-sound-press"').length - 1;
    const first = await exported(tpl(linear()));
    const back = importHtmlTemplate('graphic.html', first);
    const silent = tpl(linear()); silent.assets = [];
    return [blocks(first), JSON.stringify(back).split('Sound after a press').length - 1, blocks(await exported(silent))];
  })()`);
  expect(counts).toEqual([1, 0, 0]);
});
