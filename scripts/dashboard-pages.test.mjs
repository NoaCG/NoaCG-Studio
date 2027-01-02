// guards: src/model/dashboardPages.ts, src/model/teamShowMerge.ts, src/model/shows.ts
//
// PAGES OF BUTTONS, AND TWO PEOPLE ARRANGING THEM (docs/work-specs/dashboard-pages/spec.md D8, AC-4).
// A page is written as text here: `first: g1[a b] g2[c]` is one page of two groups.

import test from 'node:test';
import assert from 'node:assert/strict';
import './lib/tsResolve.mjs';

const { FIRST_PAGE_ID, buttonKey, countsTo, mergeDashboardPages } = await import('../src/model/dashboardPages.ts');
const { mergeTeamShow, putOver } = await import('../src/model/teamShowMerge.ts');
const { mergeSyncedShow } = await import('../src/model/showSyncMerge.ts');
const { publishedRecordDigest, recordChangedSincePublish } = await import('../src/model/publishedRecord.ts');

const AT = '2026-12-28T00:00:00.000Z';
const pages = (...lines) => lines.map((line) => {
  const [id, rest] = line.split(':');
  const groups = [...rest.matchAll(/(\w+)\[([^\]]*)\]/g)].map(([, group, held]) => ({
    id: group, name: group, size: 'N', buttons: held.split(' ').filter(Boolean).map((b) => ({ id: b, kind: 'cue', target: `cue-${b}` })),
  }));
  return { id, name: id, groups };
});
const said = (list) => list.map((p) => `${p.id}:${p.groups.map((g) => ` ${g.id}[${g.buttons.map((b) => b.id).join(' ')}]`).join('')}`);
const merge = (base, ours, theirs) => {
  const { pages: merged, lost } = mergeDashboardPages(base, ours, theirs);
  return { is: said(merged), lost, merged };
};
/** `list` with one page, group or button changed. */
const change = (list, id, over) => {
  const next = structuredClone(list);
  const all = next.flatMap((p) => [p, ...p.groups.flatMap((g) => [g, ...g.buttons])]);
  Object.assign(all.find((x) => x.id === id), over);
  return next;
};
const find = (list, id) => list.flatMap((p) => [p, ...p.groups.flatMap((g) => [g, ...g.buttons])]).find((x) => x.id === id);
const expect = ({ is, lost }, wanted, loss = false) => assert.deepEqual({ is, lost }, { is: wanted, lost: loss });

const BASE = pages('p1: g1[a b] g2[c]', 'p2: g3[d]');

test('two people who add to one page, and to different pages, both keep it', () => {
  expect(merge(BASE, pages('p1: g1[a x b] g2[c]', 'p2: g3[d]'), pages('p1: g1[a b y] g2[c]', 'p2: g3[d]')), ['p1: g1[a x b y] g2[c]', 'p2: g3[d]']);
  expect(merge(BASE, [...BASE, ...pages('mine: m[x]')], [...BASE, ...pages('hers: h[y]')]), ['p1: g1[a b] g2[c]', 'p2: g3[d]', 'mine: m[x]', 'hers: h[y]']);
  expect(merge(BASE, pages('p1: g1[a b] new[x] g2[c]', 'p2: g3[d]'), pages('p1: g1[a b] g2[c] hers[y]', 'p2: g3[d]')), ['p1: g1[a b] new[x] g2[c] hers[y]', 'p2: g3[d]']);
});

test('two changes of one button both stand; the same one changed twice keeps the saved one and is said', () => {
  const both = merge(BASE, change(BASE, 'a', { color: 'blue' }), change(BASE, 'a', { size: 'L' }));
  assert.deepEqual([find(both.merged, 'a'), both.lost], [{ id: 'a', kind: 'cue', target: 'cue-a', size: 'L', color: 'blue' }, false]);
  const clash = merge(BASE, change(BASE, 'a', { color: 'blue' }), change(BASE, 'a', { color: 'teal' }));
  assert.deepEqual([find(clash.merged, 'a').color, clash.lost], ['teal', true]);
  const blue = change(BASE, 'g1', { color: 'blue' });
  assert.equal('color' in find(merge(blue, BASE, change(blue, 'a', { size: 'S' })).merged, 'g1'), false, 'a colour taken away');
  const target = merge(BASE, change(BASE, 'a', { kind: 'folder', target: 'f1' }), change(BASE, 'a', { target: 'cue-z' }));
  assert.deepEqual([find(target.merged, 'a').kind, find(target.merged, 'a').target, target.lost], ['cue', 'cue-z', true], 'what it points at is never half of each');
  const goes = merge(BASE, change(BASE, 'a', { counts: 'preview' }), change(BASE, 'a', { target: 'cue-z' }));
  assert.deepEqual(['counts' in find(goes.merged, 'a'), goes.lost], [false, true], 'where its minus and plus go is never chosen for another figure');
});

test('a button moved by one while the other changes it is there once, in the new place, changed', () => {
  const moved = pages('p1: g1[b] g2[c]', 'p2: g3[d a]');
  for (const [ours, theirs] of [[moved, change(BASE, 'a', { color: 'blue' })], [change(BASE, 'a', { color: 'blue' }), moved]]) {
    const got = merge(BASE, ours, theirs);
    expect(got, ['p1: g1[b] g2[c]', 'p2: g3[d a]']);
    assert.equal(find(got.merged, 'a').color, 'blue');
  }
});

test('a button both moved to different places is there once, where it was saved', () => {
  expect(merge(BASE, pages('p1: g1[b] g2[c a]', 'p2: g3[d]'), pages('p1: g1[b] g2[c]', 'p2: g3[a d]')), ['p1: g1[b] g2[c]', 'p2: g3[a d]'], true);
});

test('a group moved to another page while the other adds to it goes there with the addition', () => {
  expect(merge(BASE, pages('p1: g1[a b]', 'p2: g3[d] g2[c]'), pages('p1: g1[a b] g2[c y]', 'p2: g3[d]')), ['p1: g1[a b]', 'p2: g3[d] g2[c y]']);
});

test('nothing that neither removed is lost when the page or group it was moved to is gone', () => {
  expect(merge(BASE, pages('p1: g1[b] g2[c]', 'p2: g3[d a]'), pages('p1: g1[a b] g2[c]')), ['p1: g1[a b] g2[c]'], true);
  // The old group was deleted on our side once it was empty: it comes back for its button.
  const lone = pages('p1: g1[a] g2[c]', 'p2: g3[d]');
  expect(merge(lone, pages('p1: g2[c]', 'p2: g3[d a]'), pages('p1: g1[a] g2[c]')), ['p1: g1[a] g2[c]'], true);
  expect(merge(BASE, pages('p1: g1[a b]', 'p2: g3[d] g2[c]'), pages('p1: g1[a b] g2[c]')), ['p1: g1[a b] g2[c]'], true);
  // They moved it into what we removed: it stays with them.
  expect(merge(BASE, pages('p1: g1[a b] g2[c]'), pages('p1: g1[b] g2[c]', 'p2: g3[d a]')), ['p1: g1[b] g2[c]', 'p2: g3[a]'], true);
});

test('what one adds to a page or group the other deletes is kept, with only that', () => {
  const added = pages('p1: g1[a b] g2[c]', 'p2: g3[d x]');
  const deleted = pages('p1: g1[a b] g2[c]');
  expect(merge(BASE, added, deleted), ['p1: g1[a b] g2[c]', 'p2: g3[x]']);
  expect(merge(BASE, deleted, added), ['p1: g1[a b] g2[c]', 'p2: g3[x]'], true);
});

test('a deletion stands over an untouched page, and a change on what they deleted is said', () => {
  const deleted = pages('p1: g1[a b] g2[c]');
  expect(merge(BASE, change(BASE, 'a', { color: 'blue' }), deleted), ['p1: g1[a b] g2[c]']);
  expect(merge(BASE, change(BASE, 'd', { color: 'blue' }), deleted), ['p1: g1[a b] g2[c]'], true);
  expect(merge(BASE, deleted, change(BASE, 'd', { color: 'blue' })), ['p1: g1[a b] g2[c]', 'p2: g3[d]'], true);
  expect(merge(BASE, deleted, pages('p1: g1[a] g2[c]', 'p2: g3[d]')), ['p1: g1[a] g2[c]']);
});

test('a new order stands beside another change; two orders keep the saved one and are said', () => {
  expect(merge(BASE, pages('p2: g3[d]', 'p1: g2[c] g1[b a]'), pages('p1: g1[a b y] g2[c]', 'p2: g3[d]')), ['p2: g3[d]', 'p1: g2[c] g1[b a y]']);
  const three = pages('p1: g1[a b c]');
  expect(merge(three, pages('p1: g1[b a c]'), pages('p1: g1[a c b]')), ['p1: g1[a c b]'], true);
});

test('two people who fill an empty dashboard at once get one page, the saved one', () => {
  // Both of the same rundown: what the buttons are for is the same, only their ids differ.
  const aimed = (list, targets) => { list[0].groups[0].buttons.forEach((b, i) => { b.target = targets[i]; }); return list; };
  const mine = pages(`${FIRST_PAGE_ID}: g1[a b]`), hers = aimed(pages(`${FIRST_PAGE_ID}: g9[x y]`), ['cue-a', 'cue-b']);
  expect(merge(undefined, mine, hers), [`${FIRST_PAGE_ID}: g9[x y]`], true);
  expect(merge(undefined, mine, structuredClone(mine)), [`${FIRST_PAGE_ID}: g1[a b]`]);
  expect(merge(undefined, [...mine, ...pages('p2: g2[c]')], hers), [`${FIRST_PAGE_ID}: g9[x y]`, 'p2: g2[c]'], true);
  // A button from before that we moved onto it goes back to its saved place.
  expect(merge(pages('p1: g1[a b]'), [...pages('p1: g1[b]'), ...pages(`${FIRST_PAGE_ID}: n[a]`)], [...pages('p1: g1[a b]'), ...hers]), ['p1: g1[a b]', `${FIRST_PAGE_ID}: g9[x y]`], true);
  // The database hands a record back with its keys in another order.
  const reordered = mine.map(({ id, name, groups }) => ({ groups, name, id }));
  expect(merge(undefined, mine, reordered), [`${FIRST_PAGE_ID}: g1[a b]`]);
});

test('two people who make the first page with their own new buttons keep the buttons of both', () => {
  const mine = pages(`${FIRST_PAGE_ID}: g1[a] g2[] g3[c]`), hers = pages(`${FIRST_PAGE_ID}: g9[x]`);
  expect(merge(undefined, mine, hers), [`${FIRST_PAGE_ID}: g9[x] g1[a] g3[c]`]);
  // One that both have a button for is there once.
  const both = pages(`${FIRST_PAGE_ID}: g9[x]`);
  both[0].groups[0].buttons[0].target = 'cue-a';
  expect(merge(undefined, mine, both), [`${FIRST_PAGE_ID}: g9[x] g3[c]`], true);
  // What else is ours on their page did not stand, and that is said: a name, a colour, a removal.
  const changes = {
    name: ([page]) => { page.name = 'Lights'; },
    group: ([page]) => { page.groups[0].name = 'Mine'; },
    colour: ([page]) => { page.groups[0].buttons[0].color = 'blue'; },
    point: ([page]) => { page.groups[0].buttons[0].target = 'cue-z'; },
    removed: ([page]) => { page.groups[0].buttons.pop(); },
  };
  for (const [what, edit] of Object.entries(changes)) {
    const saved = pages(`${FIRST_PAGE_ID}: g1[a b]`), ours = structuredClone(saved);
    expect(merge(undefined, ours, saved), [`${FIRST_PAGE_ID}: g1[a b]`]);
    edit(ours);
    const { merged, lost } = merge(undefined, ours, saved);
    assert.deepEqual([merged, lost], [saved, true], what);
  }
});

test('whatever two people do, each button is there once and none that both kept is lost', () => {
  // A small fixed generator, so a failure repeats.
  let seed = 7;
  const rand = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const pick = (list) => list[rand(list.length)];
  const edit = (from, tag) => {
    const list = structuredClone(from);
    for (let i = 0; i < 1 + rand(5); i++) {
      const groups = list.flatMap((p) => p.groups);
      const holding = groups.filter((g) => g.buttons.length);
      const what = rand(7);
      if (what < 2 && holding.length) {
        const g = pick(holding);
        const [button] = g.buttons.splice(rand(g.buttons.length), 1);
        const to = pick(groups);
        to.buttons.splice(rand(to.buttons.length + 1), 0, button);
      } else if (what === 2 && list.length > 1) {
        const p = pick(list);
        if (p.groups.length) pick(list).groups.push(p.groups.splice(rand(p.groups.length), 1)[0]);
      } else if (what === 3 && holding.length) pick(holding).buttons.pop();
      else if (what === 4 && list.length > 1) list.splice(rand(list.length), 1);
      else if (what === 5 && groups.length) pick(groups).buttons.push({ id: `${tag}${i}`, kind: 'cue', target: 'new' });
      else if (holding.length) pick(pick(holding).buttons).color = `${tag}${i}`;
    }
    return list;
  };
  const ids = (list) => list.flatMap((p) => [p.id, ...p.groups.flatMap((g) => [g.id, ...g.buttons.map((b) => b.id)])]);
  const buttons = (list) => list.flatMap((p) => p.groups.flatMap((g) => g.buttons.map((b) => b.id)));
  const base = pages('p1: g1[a b c] g2[d e]', 'p2: g3[f g] g4[h]', 'p3: g5[i j]');
  for (let i = 0; i < 4000; i++) {
    const [ours, theirs] = [edit(base, 'm'), edit(base, 't')];
    const { merged } = merge(base, ours, theirs);
    const have = ids(merged);
    assert.equal(new Set(have).size, have.length, `once each, round ${i}`);
    const [b, o, t] = [base, ours, theirs].map((list) => new Set(buttons(list)));
    for (const id of new Set([...o, ...t])) if (!b.has(id) || (o.has(id) && t.has(id))) assert.ok(have.includes(id), `${id} lost in round ${i}`);
    assert.deepEqual(mergeDashboardPages(base, ours, base), { pages: ours, lost: false }, 'only we changed it');
    assert.deepEqual(mergeDashboardPages(base, base, theirs), { pages: theirs, lost: false }, 'only they changed it');
  }
});

test('a list this build cannot take apart is not merged, and what a later build adds is kept', () => {
  assert.equal(mergeDashboardPages([], [{ id: 'p' }], pages('p1: g1[a]')), null);
  assert.equal(mergeDashboardPages(BASE, pages('p1: g1[a] g2[a]'), BASE), null, 'one id twice');
  const later = change(change(BASE, 'a', { icon: 'star' }), 'p1', { wide: true });
  const got = merge(BASE, change(BASE, 'b', { color: 'blue' }), later).merged;
  assert.deepEqual([find(got, 'a').icon, find(got, 'p1').wide, find(got, 'b').color], ['star', true, 'blue']);
});

const show = (over = {}) => ({ id: 'show', name: 'Show', version: 2, graphics: [], cues: [], updatedAt: AT, ...over });

test('a team save and a sync of one person’s two computers merge pages, and name what was lost', () => {
  const [base, ours, theirs] = [BASE, change(BASE, 'a', { color: 'blue' }), pages('p1: g1[a b y] g2[c]', 'p2: g3[d]')].map((dashboardPages) => show({ dashboardPages }));
  for (const merged of [mergeTeamShow(base, ours, theirs, AT), mergeSyncedShow(base, ours, theirs, AT)]) {
    assert.deepEqual([said(merged.doc.dashboardPages), find(merged.doc.dashboardPages, 'a').color, merged.lost], [['p1: g1[a b y] g2[c]', 'p2: g3[d]'], 'blue', []]);
  }
  const clash = mergeTeamShow(base, ours, show({ dashboardPages: change(BASE, 'a', { color: 'teal' }) }), AT);
  assert.deepEqual(clash.lost, ['the dashboard pages']);
  assert.deepEqual(putOver(base, ours, theirs, mergeTeamShow(base, ours, theirs, AT).doc), ['the dashboard pages']);
  const moved = show({ dashboardPages: pages('p1: g1[b] g2[c]', 'p2: g3[d a]') });
  assert.deepEqual(putOver(base, ours, moved, mergeTeamShow(base, ours, moved, AT).doc), ['the dashboard pages'], 'our colour on a button they moved');
  assert.deepEqual(putOver(base, base, moved, moved), []);
  const none = mergeTeamShow(base, show(), show({ name: 'Hers', dashboardPages: BASE }), AT);
  assert.equal('dashboardPages' in none.doc, false, 'no page left leaves no list');
});

test('one adds the dashboard, or turns it off, while the other changes a page: both stand', () => {
  const on = show({ dashboard: true, dashboardPages: BASE });
  const theirs = change(BASE, 'a', { color: 'teal' });
  for (const merged of [mergeTeamShow, mergeSyncedShow]) {
    const added = merged(show({ dashboardPages: BASE }), on, show({ dashboardPages: theirs }), AT);
    assert.deepEqual([added.doc.dashboard, added.doc.dashboardPages, added.lost], [true, theirs, []]);
    const off = merged(on, show({ dashboardPages: BASE }), show({ dashboard: true, dashboardPages: theirs }), AT);
    assert.deepEqual([off.doc.dashboard, off.doc.dashboardPages, off.lost], [undefined, theirs, []]);
  }
});

test('a button of a kind that a newer version made is its own, not the cue it points at', () => {
  assert.deepEqual(['cue', 'folder', 'score'].map((kind) => buttonKey({ id: 'b', kind, target: 'cue-1' })), ['cue-1', 'cue-1', 'b']);
});

test('a pin from a tab that knows no pages leaves them', () => {
  // Such a tab holds the record as it read it, and rewrites the profile alone.
  const base = show({ dashboardPages: BASE });
  const pinned = show({ dashboardPages: BASE, profile: { v: 1, arrange: {}, pinnedGraphics: ['Clock'] } });
  const newer = pages('p1: g1[a b y] g2[c]', 'p2: g3[d]');
  const { doc, lost } = mergeTeamShow(base, pinned, show({ dashboardPages: newer }), AT);
  assert.deepEqual([said(doc.dashboardPages), doc.profile.pinnedGraphics, lost], [said(newer), ['Clock'], []]);
});

test('where a page edit still reads as unpublished: published by a tab that knows no pages, or before digests', () => {
  const live = { ...show({ dashboardPages: BASE }), publishedAt: AT };
  // Such a tab counted the pages in its digest, as it counts every member it does not know.
  const digestWithPages = publishedRecordDigest({ ...live, unknownThere: BASE });
  assert.equal(recordChangedSincePublish({ ...live, publishedRecord: digestWithPages }), true, 'until the next publish');
  assert.equal(recordChangedSincePublish({ ...live, updatedAt: '2026-12-28T00:01:00.000Z' }), true, 'no digest: by its time');
  assert.equal(recordChangedSincePublish({ ...live, publishedRecord: publishedRecordDigest(show()) }), false, 'published by this build');
});

test('the stored production and its duplicate keep the pages, and a pin leaves them', async () => {
  const kept = new Map();
  globalThis.localStorage ??= { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, String(v)), removeItem: (k) => void kept.delete(k), key: (i) => [...kept.keys()][i] ?? null, get length() { return kept.size; } };
  const m = await import('../src/model/shows.ts');
  const { show: made } = m.createShowNamedChecked('Evening');
  assert.equal(m.upsertShows([{ ...structuredClone(made), dashboardPages: BASE }]), null);
  assert.equal(m.setShowProfile(made.id, { v: 1, arrange: {}, pinnedGraphics: ['Clock'] }).error, null);
  const { id } = m.duplicateShowChecked(made.id).show;
  for (const show of m.loadShows()) assert.deepEqual([show.dashboardPages, show.profile.pinnedGraphics], [BASE, ['Clock']], show.id === id ? 'the copy' : 'the original');
});

test('ninety-nine full pages merge without a stop', () => {
  const full = pages(...Array.from({ length: 99 }, (_, p) => `p${p}:` + Array.from({ length: 10 }, (_, g) => ` p${p}g${g}[${[0, 1, 2, 3].map((b) => `p${p}g${g}b${b}`).join(' ')}]`).join('')));
  const [ours, theirs] = [change(full, 'p1', { name: 'Ours' }), change(full, 'p2', { name: 'Theirs' })];
  const { merged, lost } = merge(full, ours, theirs);
  // The best of three, so a busy machine does not decide.
  const took = Math.min(...[1, 2, 3].map(() => {
    const start = performance.now();
    mergeDashboardPages(full, ours, theirs);
    return performance.now() - start;
  }));
  assert.deepEqual([find(merged, 'p1').name, find(merged, 'p2').name, lost], ['Ours', 'Theirs', false]);
  assert.ok(took < 300, `${Math.round(took)} ms`);
});

test('where a minus and plus go: at once unless chosen, and nowhere for a choice this version does not know', () => {
  assert.deepEqual([{}, { press: 'preview' }, { counts: 'preview' }, { counts: 'later' }].map(countsTo), ['air', 'air', 'preview', 'newer']);
});
