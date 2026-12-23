// THE 30-MINUTE ELECTION SHOW a dashboard is proved with (docs/work-specs/operator-dashboards/spec.md):
// video, audio, lower thirds, a results map, changing data, a countdown, late graphics, credits and a
// lighting cue that reaches no light. Every name and figure is made up. The graphics are the election
// pack's, the newsroom pack's strap, two catalog graphics and the two district graphics below; the
// clips and the OSC message go to the faked NoaCG Bridge (e2e/_fakeBridge.ts), never to a device.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { settleDurableWrites } from '../_durable';
import { electionCandidates } from './_shows';

const readPack = (name: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../public/packs/${name}.noacgpack.json`, import.meta.url)), 'utf8'));

export const DISTRICTS = ['Northfield', 'Harbour East', 'Harbour West', 'Lakeside', 'Old Town', 'Riverbend', 'Millbrook', 'Westmoor', 'Southport', 'The Islands'];
const PARTIES = [['Civic Alliance', '#2F6FD6'], ['Labour Union', '#D1495B'], ['Green Forum', '#3A9D5D'], ['Centre List', '#D9A441']] as const;
const two = (n: number) => String(n + 1).padStart(2, '0');

export interface District { land: string; district: string; name: string; counted: string; [k: string]: string }
/** The districts at one moment of the count: `round` moves every figure a little. */
export function districtResults(round = 0): District[] {
  return DISTRICTS.map((name, d) => {
    const shares = PARTIES.map(([party, colour], p) => ({ party, colour, share: 18 + ((d * 7 + p * 11 + round * (p === 1 ? 3 : 1)) % 23) + ((d + p + round) % 10) / 10 })).sort((a, b) => b.share - a.share);
    const row: District = { land: 'L', district: two(d), name, counted: `${Math.min(100, 42 + d * 3 + round * 11)}% counted` };
    shares.forEach((s, i) => { row[`p${i + 1}`] = s.party; row[`s${i + 1}`] = `${s.share.toFixed(1)}%`; row[`c${i + 1}`] = s.colour; });
    return row;
  });
}
export const people = () => electionCandidates().map((p) => ({ ...p, affiliation: `${PARTIES[(Number(p.district) + p.candidate) % 4][0]} · ${DISTRICTS[Number(p.district) - 1]}`, color: PARTIES[(Number(p.district) + p.candidate) % 4][1] }));

/** A made-up country: a jittered 3 by 4 grid without two of its corners. */
function regions(): { d: string; x: number; y: number }[] {
  const at = (c: number, r: number) => [c * 170 + ((c * 37 + r * 53) % 46) - 23, r * 170 + ((c * 61 + r * 29) % 50) - 25];
  const cells = [[1, 0], [2, 0], [0, 1], [1, 1], [2, 1], [0, 2], [1, 2], [2, 2], [0, 3], [1, 3]];
  return cells.map(([c, r]) => {
    const pts = [at(c, r), at(c + 1, r), at(c + 1, r + 1), at(c, r + 1)];
    return { d: `M${pts.map((p) => p.join(' ')).join(' L')} Z`, x: Math.round(pts.reduce((s, p) => s + p[0], 0) / 4), y: Math.round(pts.reduce((s, p) => s + p[1], 0) / 4) };
  });
}

const fieldsJs = (description: string, layer: number, fields: [string, string, string][]) => `<script>
  window.SPXGCTemplateDefinition = ${JSON.stringify({ description, playserver: 'OVERLAY', playchannel: '1', playlayer: String(layer), webplayout: String(layer), out: 'manual', DataFields: fields.map(([field, title, value]) => ({ field, ftype: 'textfield', title, value })) }, null, 2)};
</script>`;
const LIFECYCLE = (paint: string, root: string) => `(function () {
  var motion = null;
  function value(id) { var el = document.getElementById(id); return el ? el.textContent : ''; }
  function paint() { ${paint} }
  window.update = function (data) {
    var parsed = typeof data === 'string' ? JSON.parse(data) : data;
    for (var key in parsed || {}) { var el = document.getElementById(key); if (el) { el.textContent = parsed[key]; } }
    paint();
  };
  window.play = function () { if (motion) { motion.kill(); } paint(); motion = gsap.timeline(); motion.fromTo('${root}', { autoAlpha: 0, x: -30 }, { autoAlpha: 1, x: 0, duration: 0.5, ease: 'power3.out' }); };
  window.stop = function () { if (motion) { motion.kill(); } motion = gsap.timeline(); motion.to('${root}', { autoAlpha: 0, x: -20, duration: 0.35, ease: 'power2.in' }); };
  window.next = function () {};
  paint();
})();`;
const PANEL = `html, body { margin: 0; width: 1920px; height: 1080px; overflow: hidden; background: transparent; }
.panel { position: absolute; visibility: hidden; box-sizing: border-box; font-family: 'Segoe UI', Arial, sans-serif; color: #f3f6fa; background: #0c1828; border-radius: 8px; }
.data { display: none; }`;
const FRAME = { resolution: { width: 1920, height: 1080 }, fps: 50 };

const mapGraphic = () => {
  const shapes = regions();
  const colours = DISTRICTS.map((_, i) => [`f${10 + i}`, `Colour ${two(i)}`, '#31445c'] as [string, string, string]);
  return {
    name: 'District map', type: 'infographic', layer: 12, ...FRAME,
    html: `${fieldsJs('District map', 12, [['f0', 'District', ''], ['f1', 'Leading', ''], ['f2', 'Share', ''], ['f3', 'Counted', ''], ['f4', 'District number', ''], ...colours])}
<div class="panel map"><svg viewBox="-30 -30 570 740">${shapes.map((s, i) => `<path id="d${two(i)}" d="${s.d}"/>`).join('')}</svg>
<div class="name" id="f0"></div><div class="lead"><span id="f1"></span> <b id="f2"></b></div><div class="counted" id="f3"></div>
<div class="data"><span id="f4"></span>${colours.map(([id]) => `<span id="${id}"></span>`).join('')}</div></div>`,
    css: `${PANEL}
.map { left: 120px; top: 90px; width: 640px; height: 860px; padding: 24px 36px; }
.map svg { width: 100%; height: 640px; }
.map path { stroke: #0c1828; stroke-width: 5; opacity: 0.5; }
.map path.on { opacity: 1; stroke: #ffffff; stroke-width: 9; }
.name { font-size: 46px; font-weight: 800; margin-top: 8px; }
.lead { font-size: 28px; margin-top: 4px; } .counted { font-size: 22px; color: #93a6bd; margin-top: 6px; }`,
    js: LIFECYCLE(`for (var i = 1; i <= 10; i++) { var id = (i < 10 ? '0' : '') + i; var p = document.getElementById('d' + id); p.setAttribute('fill', value('f' + (9 + i)) || '#31445c'); p.setAttribute('class', value('f4') === id ? 'on' : ''); if (value('f4') === id) { p.parentNode.appendChild(p); } }`, '.map'),
    assets: [],
  };
};
const resultGraphic = () => ({
  name: 'District result', type: 'infographic', layer: 14, ...FRAME,
  html: `${fieldsJs('District result', 14, [['f0', 'District', ''], ...[1, 2, 3, 4].flatMap((i) => [[`f${i * 3 - 2}`, `Party ${i}`, ''], [`f${i * 3 - 1}`, `Share ${i}`, ''], [`f${i * 3}`, `Colour ${i}`, '']] as [string, string, string][])])}
<div class="panel result"><div class="name" id="f0"></div>${[1, 2, 3, 4].map((i) => `<div class="row"><div class="head"><span id="f${i * 3 - 2}"></span><b id="f${i * 3 - 1}"></b></div><div class="track"><i id="bar${i}"></i></div></div>`).join('')}
<div class="data">${[1, 2, 3, 4].map((i) => `<span id="f${i * 3}"></span>`).join('')}</div></div>`,
  css: `${PANEL}
.result { left: 800px; top: 90px; width: 1000px; height: 640px; padding: 40px 52px; }
.name { font-size: 52px; font-weight: 800; margin-bottom: 18px; } .row { margin-top: 24px; }
.head { display: flex; justify-content: space-between; font-size: 32px; } .track { height: 26px; background: #172d46; border-radius: 4px; margin-top: 8px; }
.track i { display: block; height: 100%; width: 0; border-radius: 4px; }`,
  js: LIFECYCLE(`for (var i = 1; i <= 4; i++) { var bar = document.getElementById('bar' + i); bar.style.width = Math.min(100, parseFloat(value('f' + (i * 3 - 1)) || 0) * 2) + '%'; bar.style.background = value('f' + (i * 3)) || '#31445c'; }`, '.result'),
  assets: [],
});

const from = (names: Record<string, string>) => Object.fromEntries(Object.entries(names).map(([k, v]) => [k, { from: v }]));
const recipe = (id: string, graphic: string, fields: Record<string, string>) => ({ v: 1, id, sourceId: 'election', schemaRevision: 1, graphic, from: 'districts', key: ['land', 'district'], fields: from(fields) });

export const SHOW = 'Election Night Live';
const cc = (district: string, n: number) => ({ v: 1, recipe: 'candidates', key: [district, n] });
const named = (district: string, n: number) => { const p = people().find((x) => x.district === district && x.candidate === n)!; return `${p.name}, ${p.affiliation.split(' · ')[1]}`; };
const at = (id: string, district: string) => ({ v: 1, recipe: id, key: ['L', district] });

type Planned = { graphic: string; label: string; values?: Record<string, string>; selection?: unknown };
const strap = (label: string, name: string, title: string): Planned => ({ graphic: 'Uutishuone name strap', label, values: { f0: name, f1: title } });
const person = (d: string, n: number): Planned => ({ graphic: 'Candidate card', label: named(d, n), selection: cc(d, n) });
/** The graphics of the running order. The rest are added on the page, and `ORDER` puts all in place. */
const PLANNED: Planned[] = [
  { graphic: 'Count bug', label: 'Count status' }, { graphic: 'Ticker', label: 'Headlines' },
  strap('Host: Maria Lind', 'Maria Lind', 'Election studio'), strap('Analyst: Tom Aalto', 'Tom Aalto', 'Professor of politics'), strap('Reporter: Ida Berg', 'Ida Berg', 'Counting centre'),
  strap('Reporter: Oskar Holm', 'Oskar Holm', 'Civic Alliance headquarters'), strap('Guest: Eva Sand, former minister for regional development', 'Eva Sand', 'Former minister for regional development'),
  { graphic: 'Party totals', label: 'National result' }, { graphic: 'Party totals', label: 'National result, final' },
  { graphic: 'District map', label: 'District map', selection: at('map', '01') }, { graphic: 'District result', label: 'District result', selection: at('result', '01') },
  person('01', 101), person('01', 103), person('02', 102), person('03', 101), person('04', 104), person('05', 101), person('06', 103), person('07', 102), person('08', 101), person('09', 105), person('10', 101),
  { graphic: 'Candidate card', label: 'Any candidate', selection: cc('01', 104) },
];
const p = (i: number) => PLANNED.filter((x) => x.graphic === 'Candidate card')[i].label;
/** The running order, 30 minutes. */
export const ORDER = [
  'Studio lights up', 'Opening film', 'Opening music', 'Host: Maria Lind', 'Count status', 'Headlines', 'National result', 'Analyst: Tom Aalto', 'District map', 'District result',
  p(0), p(1), p(2), 'Report: the long count', 'Reporter: Ida Berg', p(3), p(4), p(5), 'Next count', 'Guest: Eva Sand, former minister for regional development',
  p(6), p(7), 'Report: the first-time voters', 'Reporter: Oskar Holm', p(8), p(9), p(10), 'National result, final', 'Closing music', 'Credits', 'Studio lights down', 'Any candidate',
];

/** The production data at one moment of the count. */
export function liveTree(round: number) {
  const tree = structuredClone(readPack('election-rehearsal').data) as { external: { election: Record<string, unknown> } };
  const e = tree.external.election;
  e.candidates = { schemaRevision: 1, revision: round + 1, items: people().map((x) => ({ ...x, votes: x.votes + round * 137 })) };
  const districts = districtResults(round);
  e.districts = { schemaRevision: 1, revision: round + 1, items: districts };
  e.map = Object.fromEntries(districts.map((d) => [`d${d.district}`, d.c1]));
  e.summary = { ...(e.summary as object), counted: `${42 + round * 11} of 100 areas counted`, counted_share: `${42 + round * 11}%`, updated: `Updated 21:${String(4 + round * 6).padStart(2, '0')}` };
  return tree;
}

function pack() {
  const base = readPack('election-rehearsal');
  const strapGraphic = readPack('uutishuone').graphics.find((g: { name: string }) => g.name === 'Uutishuone name strap');
  delete strapGraphic.cues;
  return {
    ...base, name: SHOW, description: 'A made-up election night, 30 minutes.',
    graphics: [...base.graphics, mapGraphic(), resultGraphic(), { ...strapGraphic, layer: 50 }],
    cues: PLANNED,
    data: liveTree(0),
    bindings: { ...base.bindings, 'District map': Object.fromEntries(DISTRICTS.map((_, i) => [`f${10 + i}`, `external.election.map.d${two(i)}`])) },
    collections: [
      ...base.collections,
      recipe('map', 'District map', { f0: 'name', f1: 'p1', f2: 's1', f3: 'counted', f4: 'district' }),
      recipe('result', 'District result', { f0: 'name', ...Object.fromEntries([1, 2, 3, 4].flatMap((i) => [[`f${i * 3 - 2}`, `p${i}`], [`f${i * 3 - 1}`, `s${i}`], [`f${i * 3}`, `c${i}`]])) }),
    ],
  };
}

/** Import the show as an operator receives it, add what a pack does not carry, and open it. Its two
 *  dashboards are written as the page would write them: "Show" and "Results". */
export async function openRehearsal(page: Page, dir: string): Promise<string> {
  mkdirSync(dir, { recursive: true });
  const file = `${dir}/rehearsal.noacgpack.json`;
  writeFileSync(file, JSON.stringify(pack()));
  await page.goto('/app#/home/productions');
  await page.getByTestId('import-pack-card').getByTestId('import-pack-file').setInputFiles(file);
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
  const id = await page.evaluate(async ({ name, order }) => {
    const m = await __noacgImport('/src/model/shows.ts');
    const { variantsFor } = await __noacgImport('/src/templates/catalog.ts');
    const { initialDraft, mergeDraft, buildDraftTemplate } = await __noacgImport('/src/components/wizard/draft.ts');
    const { formatTemplate } = await __noacgImport('/src/format/formatCode.ts');
    const { withDashboards } = await __noacgImport('/src/model/profile.ts');
    const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
    const now = () => m.loadShows().find((s) => s.name === name)!;
    const id = now().id;
    const must = (r: { error?: string | null }) => { if (r.error) throw new Error(r.error); };
    for (const [category, index, label] of [['game-timer', 0, 'Next count'], ['end-credits', 0, 'Credits']] as const) {
      const variant = variantsFor(category as never)[index];
      const draft = mergeDraft(initialDraft(), { variantId: variant.id, lines: variant.suggestedLines.map((l) => ({ ...l })), zone: null, logoEnabled: null, animation: { presetId: null, outPresetId: null }, paletteId: null, customPalette: null, fontId: null });
      must(m.addGraphicToShow(id, { ...(await formatTemplate(buildDraftTemplate(variant, draft))), name: variant.name }));
      const cue = now().cues!.at(-1)!;
      must(m.updateShowCueChecked(id, cue.id, { label, ...(label === 'Next count' ? { values: { ...cue.values, f0: 'NEXT COUNT', f1: '3' } } : {}) }));
    }
    for (const [file, label, mediaKind] of [['ELECTION/OPENING', 'Opening film', 'movie'], ['ELECTION/OPENING_MUSIC', 'Opening music', 'audio'], ['ELECTION/LONG_COUNT', 'Report: the long count', 'movie'], ['ELECTION/FIRST_VOTERS', 'Report: the first-time voters', 'movie'], ['ELECTION/CLOSING_MUSIC', 'Closing music', 'audio']] as const) {
      const { cueId } = m.addPlayoutItem(id, { adapter: 'casparcg', kind: 'media', channel: 2, name: file, mediaKind });
      must(m.updateShowCueChecked(id, cueId!, { label }));
    }
    must(m.saveOscDestination(id, { id: 'lights', name: 'Lighting desk (rehearsal)', host: '127.0.0.1', port: 9 }));
    for (const [label, value] of [['Studio lights up', '1'], ['Studio lights down', '0']]) {
      const { cueId } = m.addOscCue(id, 'lights');
      must(m.setCueControl(id, cueId!, (c) => ({ ...c, address: '/rehearsal/lights', args: [{ type: 'i', value }] }) as never));
      must(m.updateShowCueChecked(id, cueId!, { label }));
    }
    for (const label of order) {
      const cue = now().cues!.find((c) => c.label === label);
      if (!cue) throw new Error(`no cue ${label}`);
      must(m.moveInRundown(id, { cueId: cue.id }, { end: true }));
    }
    const cueOf = (label: string) => now().cues!.find((c) => c.label === label)!.id;
    const folder = m.addFolderFromSelection(id, [cueOf('District map'), cueOf('District result')], 'District');
    must(folder);
    m.setFolderMode(id, folder.folderId!, 'together');
    const key = (label: string) => ({ kind: 'cue' as const, id: cueOf(label) });
    const districts = { kind: 'choice' as const, cues: [cueOf('District map'), cueOf('District result')] };
    const candidates = { kind: 'choice' as const, cues: [cueOf('Any candidate')] };
    const boards = [
      { id: 'board-show', name: 'Show', groups: [
        { name: 'Anytime', tiles: ['Count status', 'Headlines', 'Next count', 'Any candidate'].map(key) },
        { name: 'People', tiles: ['Host: Maria Lind', 'Analyst: Tom Aalto', 'Reporter: Ida Berg', 'Reporter: Oskar Holm', 'Guest: Eva Sand, former minister for regional development'].map(key) },
        { name: 'Video, sound and lights', tiles: ['Opening film', 'Report: the long count', 'Report: the first-time voters', 'Opening music', 'Closing music', 'Studio lights up', 'Studio lights down', 'Credits'].map(key) },
      ] },
      { id: 'board-results', name: 'Results', groups: [
        { name: 'On air', tiles: [{ kind: 'folder' as const, id: folder.folderId! }, ...['National result', 'Count status', 'Any candidate'].map(key)] },
        { name: '', tiles: [districts] },
        { name: '', tiles: [candidates] },
      ] },
    ];
    m.setShowProfile(id, withDashboards(now().profile, boards));
    const failure = await commitDurableWrites();
    if (failure) throw new Error(failure);
    return id;
  }, { name: SHOW, order: ORDER });
  await settleDurableWrites(page);
  await page.goto(`/app#/production/${id}`);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('select-cue').first()).toBeVisible();
  return id;
}

/** New figures, as a results feed or a colleague on the Data page brings them: written in another tab. */
export async function newCount(context: BrowserContext, id: string, round: number, correct: (tree: ReturnType<typeof liveTree>) => void = () => {}): Promise<void> {
  const tree = liveTree(round);
  correct(tree);
  const other = await context.newPage();
  await other.goto('/app#/home');
  await other.evaluate(async ({ id, tree }) => (await __noacgImport('/src/model/productionState.ts')).saveLiveData(id, tree as never), { id, tree });
  await other.close();
}

/** What the faked server holds and can do: every clip and sound of the show, and OSC. */
export const SERVER = {
  features: ['state', 'playback', 'sequence', 'osc'],
  list: [
    { name: 'ELECTION/OPENING', kind: 'movie', frames: 1000, fps: 25 }, { name: 'ELECTION/LONG_COUNT', kind: 'movie', frames: 3750, fps: 25 }, { name: 'ELECTION/FIRST_VOTERS', kind: 'movie', frames: 3000, fps: 25 },
    { name: 'ELECTION/OPENING_MUSIC', kind: 'audio', frames: 1500, fps: 25 }, { name: 'ELECTION/CLOSING_MUSIC', kind: 'audio', frames: 2250, fps: 25 },
  ],
};
