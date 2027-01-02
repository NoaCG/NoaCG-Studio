import { test, expect } from '@playwright/test';
import { toApp } from '../_bench';
import { ONLY_CATEGORIES, ONLY_DESIGNS, SCOPE_NOTE, categoryOutOfScope } from '../_catalogScope';

// A GRAPHIC MUST STILL FIT THE PICTURE WHEN THE OPERATOR TYPES A LONG NAME.
//
// This gate exists because of two defects that every other gate in the repo passed, in designs
// that had just been reviewed, measured and merged.
//
// The first is the reason it was written. lt65 "Edge Rail" set its type with `writing-mode`, so
// it hugged its text VERTICALLY - and nothing in the catalog caps that axis, because until that
// design nothing set type on it. At its own 17-character sample it looked correct and measured
// correct; at 51 its rail ran from y=-5 to y=1085 on a 1080-high frame with its text at 39-1051,
// against a safe band of 86-961. That design was later WITHDRAWN for an unrelated and better
// reason - a name set vertically is a name nobody reads - so the case it exposed no longer ships.
// The lesson it paid for is the one this file encodes.
//
// The second is why the file is still here with that design gone: the same sweep caught lt63
// "Print Band" putting its dateline 5.5px past the safe edge, through a mechanism nothing
// about turned type - a tracked label's layout box carries a letter-space after its final glyph.
// One long value found two unrelated faults in two designs, which is the argument for the gate
// rather than for either fix.
//
// `type-floor`, `overflow-sweep`, `field-coverage`, `numerals`, the catalog calibration tripwire
// and both baselines were green through all of it. They render each design's OWN sample text, and
// a sample is chosen by the person who drew the design - which makes it the one input guaranteed
// to flatter it. `footprint-stability.spec.ts` next door does drive long text, but it asserts that
// a STAGED panel keeps its width; a hugging design is out of its scope by construction, and every
// lower third except one hugs.
//
// WHAT IS ASSERTED IS THE SAFE AREA, and the threshold was chosen by measuring rather than by
// guessing - the first draft of this file asserted the FRAME and is the reason the rule below
// about mutation-testing is written in the past tense.
//
// It reads the TEXT's extent and ignores the panel behind it, which is the owner's ruling of
// 2026-08-23: *decorative bars and backgrounds may extend beyond the safe area or bleed to the
// frame edge; text, logos and other essential information must remain safe.* lt63 "Broadsheet
// Band" bleeds its paper to both frame edges on purpose and must keep passing; what it may not do
// is put a WORD out there.
//
// THE FRAME IS THE WRONG THRESHOLD, and believing otherwise cost this file a rewrite. It was
// picked on the assumption that designs already ship text outside the safe inset, so a safe-area
// assertion would be a gate nobody could keep green. That assumption was never measured, and it
// was false: driven with the 51-character name below, every lower third measured keeps its text
// on the FRAME - including the rail this gate was written for, which left the picture while its
// words stayed just inside it. A frame assertion therefore passed the mutation test it was
// supposed to fail. At the safe area the same sweep returned exactly two, both of them new and
// both settled in the commit that added this file. The stricter claim was the affordable one all
// along; the lax one was unfalsifiable.
//
// MUTATION-TESTED, which is the only reason to believe the paragraph above. Setting lt63's
// trailing padding to 0 turns this red naming lt63, with its text ending at x=1852: off the safe
// area, still on the frame, so a frame threshold would have passed it. With the padding in place,
// and with the whole category driven, it is green. (The earlier claim here, that removing the
// trailing 8px reserve alone turns it red, stopped holding; #2141.)

/** The horizontal safe inset, as `zoneDecls` computes it (shared/base.ts): 6.25% a side. */
const SAFE_X = 0.0625;
/** The vertical insets, likewise - deliberately asymmetric, and not a typo. */
const SAFE_TOP = 0.08;
const SAFE_BOTTOM = 0.11;
//
// WHICH DESIGNS IT COVERS IS READ OFF THE CATALOG, never a list kept in this file, for the same
// reason `footprint-stability.spec.ts` selects on its marker: a list here would silently stop
// growing while the catalog did, and still read as full coverage.
//
// NO play(), deliberately - the same reason mark-height.spec.ts gives. A preset sets its
// from-values when play() runs, so an unplayed graphic already sits at its final LAYOUT, and
// measuring a mid-entrance frame reads a transform as a position.

/**
 * 51 characters, and every character of that length is load-bearing. It is a real name shape
 * (given, hyphenated family, territorial suffix) rather than a lorem string, so it carries the
 * word boundaries a wrapping design needs; and it is the exact value that took lt65 off frame,
 * so a regression reproduces the original defect rather than something adjacent.
 */
const LONG_NAME = 'BARTHOLOMEW RAVENSWORTH-FITZGERALD OF NORTHUMBERLAND';

interface Row {
  id: string;
  name: string;
  /** Text extent as a fraction of the frame; null when the design drew no measurable line. */
  top: number | null;
  bottom: number | null;
  left: number | null;
  right: number | null;
}

test(`a lower third keeps its text on the frame when the operator types a long name${SCOPE_NOTE}`, async ({ page }) => {
  // Before the app boots: this spec only ever measures lower thirds, so a slice holding none of
  // them would otherwise pay a dev-server catalog import to measure zero rows.
  test.skip(categoryOutOfScope('lower-third'), 'no lower third is in scope');
  test.setTimeout(300_000);
  await toApp(page);

  const rows: Row[] = await page.evaluate(async ({ longName, only }: { longName: string; only: string[] | null }) => {
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');

    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#000;overflow:hidden';
    const frame = document.createElement('iframe');
    // Rendered at full 1920x1080 and scaled down for the viewport: the layout must be measured at
    // the resolution the design was drawn for, and a CSS transform does not change layout.
    frame.style.cssText = 'width:1920px;height:1080px;border:0;display:block;transform:scale(0.25);transform-origin:0 0';
    host.appendChild(frame);
    document.body.appendChild(host);

    const out: Row[] = [];
    for (const variant of CATALOG['lower-third'] ?? []) {
      if (only && !only.includes(variant.id)) continue;   // the affected slice (e2e/_catalogScope.ts)
      // The operator's longest realistic value goes in the FIRST line, which is the name on every
      // design in this category. Every other line keeps the design's own sample, so exactly one
      // variable moves and a failure names the axis it moved on.
      const lines = (variant.suggestedLines ?? []).map((line, i) => (
        i === 0 ? { ...line, sample: longName } : line
      ));
      let html: string;
      try {
        html = composeDocument(variant.create({ lines }));
      } catch {
        out.push({ id: variant.id, name: variant.name, top: null, bottom: null, left: null, right: null });
        continue;
      }
      await new Promise((resolve) => {
        frame.onload = resolve;
        frame.srcdoc = html;
      });
      // Let webfonts settle: the face decides how long the words are, and measuring against a
      // fallback would read a different design.
      await frame.contentWindow!.document.fonts?.ready;
      await new Promise((resolve) => setTimeout(resolve, 120));

      const doc = frame.contentDocument!;
      const spans = [...doc.querySelectorAll('.lower-third-mask > span')]
        .filter((el) => (el.textContent ?? '').trim() !== '');
      if (spans.length === 0) {
        out.push({ id: variant.id, name: variant.name, top: null, bottom: null, left: null, right: null });
        continue;
      }
      const rects = spans.map((el) => el.getBoundingClientRect());
      out.push({
        id: variant.id,
        name: variant.name,
        top: Math.min(...rects.map((r) => r.top)),
        bottom: Math.max(...rects.map((r) => r.bottom)),
        left: Math.min(...rects.map((r) => r.left)),
        right: Math.max(...rects.map((r) => r.right)),
      });
    }
    host.remove();
    return out;
  }, { longName: LONG_NAME, only: ONLY_DESIGNS });

  const measured = rows.filter((r) => r.top !== null);
  // The detection itself has to be asserted, or an evaluate that silently returned nothing would
  // read exactly like a category with no defects in it.
  // Unscoped, an empty result reads exactly like a category with no defects in it, so the
  // detection itself is asserted. Under an explicit scope the count is whatever was asked for.
  if (!ONLY_DESIGNS) expect(measured.length, 'lower thirds measured').toBeGreaterThan(90);

  const safeLeft = 1920 * SAFE_X;
  const safeRight = 1920 - safeLeft;
  const safeTop = 1080 * SAFE_TOP;
  const safeBottom = 1080 - 1080 * SAFE_BOTTOM;
  const unsafe = measured.filter((r) => (
    r.top! < safeTop || r.bottom! > safeBottom || r.left! < safeLeft || r.right! > safeRight
  ));
  const report = unsafe
    .map((r) => `${r.id} ${r.name}: text ${Math.round(r.left!)},${Math.round(r.top!)} `
      + `-> ${Math.round(r.right!)},${Math.round(r.bottom!)} `
      + `(safe area ${safeLeft},${safeTop} -> ${safeRight},${safeBottom})`)
    .join('\n');
  expect(report, `${unsafe.length} of ${measured.length} lower thirds put text outside the safe `
    + `area with a ${LONG_NAME.length}-character name`).toBe('');
});

// A LINE THE OPERATOR EMPTIES LEAVES NOTHING BEHIND (#5056): no block, chip or outline of its own.
// Twenty-one designs left one, because the padding of a line that paints its own surface stays when the
// text goes, and three more kept the divider beside a second person who was not there. Each line of each
// lower third is emptied in turn and put back, then all but the first together, which is how a card or a
// rail that two lines share comes to be empty. What is measured is the line, every wrapper around it left
// without content, and the divider between two people. The repair is `emptiedLinesCss`
// (lowerThirds/shared.ts) and the divider rule of `duoGridCss`.
//
// MUTATION-TESTED: with those rules taken out, all twenty-four designs are named here.

/** Surfaces that stay on purpose, by design and line. */
const KEPT_EMPTY: Record<string, string> = {
  'lt67 Name': 'the window is cut for the name, the one line that design cannot do without',
  'lt72 Event': 'the coloured strip under the clip is what a blank badge looks like',
  'lt73 Name': 'the ticket itself, with its stub still attached',
  'lt73 Role': 'a ticket keeps a thin blank stub',
  'ls08 Number': 'the colour block is the club, with or without a number',
  'ls20 Party (short)': 'a bare colour block is how an independent is shown',
  'ls28 Flag': 'the pulsing dot still says live without the word',
};

test(`a lower third shows nothing for a line the operator empties${SCOPE_NOTE}`, async ({ page }) => {
  test.skip(categoryOutOfScope('lower-third'), 'no lower third is in scope');
  test.setTimeout(300_000);
  await toApp(page);

  const { lines, left } = await page.evaluate(async ({ only }: { only: string[] | null }) => {
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;inset:0;width:1920px;height:1080px;border:0;z-index:99999';
    document.body.appendChild(frame);

    const out = new Set<string>();
    let count = 0;
    for (const variant of CATALOG['lower-third'] ?? []) {
      if (only && !only.includes(variant.id)) continue;
      // One line only: with it empty there is no graphic to look at.
      if ((variant.suggestedLines ?? []).length < 2) continue;
      const html = composeDocument(variant.create({ lines: variant.suggestedLines }));
      await new Promise((resolve) => {
        frame.onload = resolve;
        frame.srcdoc = html;
      });
      const doc = frame.contentDocument!;
      const win = frame.contentWindow!;
      const clear = (colour: string) => /^(transparent|rgba\(.*,\s*0\))$/.test(colour);
      const paints = (el: Element, pseudo?: string) => {
        const s = win.getComputedStyle(el, pseudo);
        if (pseudo && s.content === 'none') return false;
        const sides = ['top', 'right', 'bottom', 'left'].filter((side) => (
          parseFloat(s.getPropertyValue(`border-${side}-width`)) > 0 && !clear(s.getPropertyValue(`border-${side}-color`))
        ));
        return !clear(s.backgroundColor) || s.backgroundImage !== 'none' || s.boxShadow !== 'none' || sides.length > 1;
      };
      const fields = (variant.suggestedLines ?? []).flatMap((line, i) => {
        const el = doc.getElementById(`f${i}`);
        return el?.closest('.lower-third-mask') ? [{ el, title: line.title, text: el.textContent }] : [];
      });
      count += fields.length;
      for (const emptied of [...fields.map((field) => [field]), fields.slice(1)]) {
        for (const { el } of emptied) el.textContent = '';
        for (const { el: field, title } of emptied) {
          for (
            let el: Element | null = field;
            el && !el.matches('.lower-third') && !el.textContent!.trim() && !el.querySelector('img, svg');
            el = el.parentElement
          ) {
            const { width, height } = el.getBoundingClientRect();
            if (width > 1 && height > 1 && (paints(el) || paints(el, '::before') || paints(el, '::after'))) {
              out.add(`${variant.id} ${title}: .${el.className} ${Math.round(width)} x ${Math.round(height)}`);
              break;
            }
          }
        }
        // `emptied` is every line but the first here: the second person is gone, and so is the divider.
        if (emptied.length > 1 && (doc.querySelector('.lower-third-divider')?.getClientRects().length ?? 0) > 0) {
          out.add(`${variant.id} divider: beside nobody`);
        }
        for (const { el, text } of emptied) el.textContent = text;
      }
    }
    frame.remove();
    return { lines: count, left: [...out] };
  }, { only: ONLY_DESIGNS });

  if (!ONLY_DESIGNS) expect(lines, 'lines emptied').toBeGreaterThan(250);
  const wrong = left.filter((row) => !KEPT_EMPTY[row.split(':')[0]]);
  const stale = Object.keys(KEPT_EMPTY).filter((kept) => (
    (!ONLY_DESIGNS || ONLY_DESIGNS.includes(kept.split(' ')[0])) && !left.some((row) => row.startsWith(`${kept}:`))
  ));
  expect(stale, 'kept on purpose, but nothing is left there now').toEqual([]);
  expect(wrong.join('\n'), `${wrong.length} emptied line(s) still paint a surface`).toBe('');
});

// A NAME BREAKS AT ITS HYPHEN, NEVER INSIDE A WORD (#3099).
//
// lt59 "Byline Serif" put the stress frame's long name on air as "Konstantopoulo / s- /
// Vandermeulen": the shared `overflow-wrap: anywhere` told its grid the name could be one letter
// wide, so the column beside it took the room. Nothing above catches that - every letter stayed
// inside the safe area. A design that sets a name with `keepWordsWholeCss` (shared/standard.ts)
// promises its name breaks at a space or a hyphen; this holds it to that on the stress frame
// itself, the frame `noacg screenshot --state stress` shows, and to its other half: one token too
// long for any column still breaks inside the panel instead of widening the line past it. Which
// designs carry the promise is read off their emitted CSS, never listed here.
//
// MUTATION-TESTED: with main's `anywhere` back in the rule, lt59 and lt60 go red on
// "Konstantopoulo|s-". A line that starts with its word's hyphen counts as a break too: Chromium
// sizes a word without the tracking after its hyphen, so a column a hair too narrow sets
// "Konstantopoulos / -Vandermeulen".
//
// EVERY CATEGORY, not only lower thirds (#3108): a team name on a scoreboard or a versus card, or a
// quote's attribution, breaks the same way. Where the layout cannot give a word its room (two names
// side by side, a fixed scrim) the design takes the other lever, `keepWordsWholeCss(..., 'fit')` with
// `keepWordsFitJs`, which shrinks the name toward the type floor before a word breaks; both levers
// carry the marker. MUTATION-TESTED: with ls03's runtime call removed, ls03 goes red here.
const KEEPS_WORDS = 'A name breaks at a space or a hyphen first';

test(`a name line that keeps its words breaks at a space or hyphen on the stress frame${SCOPE_NOTE}`, async ({ page }) => {
  test.setTimeout(180_000);
  await toApp(page);

  const result = await page.evaluate(async ({ marker, only, cats }: { marker: string; only: string[] | null; cats: string[] | null }) => {
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const { stressData } = await __noacgImport('/src/validation/stressValues.ts');

    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;left:0;top:0;width:1920px;height:1080px;border:0;transform:scale(0.25);transform-origin:0 0;z-index:99999';
    document.body.appendChild(frame);

    const checked: string[] = [];
    const breaks: string[] = [];
    const isWordChar = (c: string) => /[\p{L}\p{N}]/u.test(c);
    for (const [category, variants] of Object.entries(CATALOG)) {
     if (cats && !cats.includes(category)) continue;   // the affected slice's categories
     for (const variant of variants) {
      if (only && !only.includes(variant.id)) continue;
      const template = variant.create({});
      if (!template.css.includes(marker)) continue;
      checked.push(variant.id);
      const show = async (data: Record<string, string>) => {
        const settled = new Promise((resolve) => {
          const onBox = (e: MessageEvent) => {
            if (e.source !== frame.contentWindow || e.data?.type !== 'spx-preview-box') return;
            window.removeEventListener('message', onBox);
            resolve(null);
          };
          window.addEventListener('message', onBox);
          setTimeout(() => resolve(`${variant.id} never settled`), 10_000);
        });
        frame.srcdoc = composeDocument(template, { settleWithData: JSON.stringify(data) });
        const late = await settled;
        if (late) breaks.push(String(late));
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return frame.contentDocument!;
      };

      // The rule's own block names the lines it covers: `.<prefix>-mask > .<class>` after the marker.
      const block = template.css.slice(template.css.indexOf(marker)).split('}')[0];
      const found = [...block.matchAll(/\.([\w-]+)-mask > \.([\w-]+)/g)];
      const prefix = found[0]?.[1] ?? 'lower-third';
      const lines = [...new Set(found.map((m) => `.${m[1]}-mask > .${m[2]}`))].join(', ');
      const stress = stressData(template) as Record<string, string>;
      const doc = await show(stress);
      const covered = [...doc.querySelectorAll(lines)].map((el) => el.id).filter(Boolean);

      for (const el of doc.querySelectorAll(lines)) {
        const text = el.firstChild;
        if (!text || text.nodeType !== Node.TEXT_NODE) continue;
        const t = (text as Text).data;
        const range = doc.createRange();
        let lastTop: number | null = null;
        for (let i = 0; i < t.length; i++) {
          if (t[i] === ' ') continue;
          range.setStart(text, i);
          range.setEnd(text, i + 1);
          const r = range.getClientRects()[0];
          if (!r) continue;
          // A new line that starts inside a word, or with the hyphen its word ended on.
          if (lastTop !== null && r.top - lastTop > r.height / 2
            && isWordChar(t[i - 1]) && (isWordChar(t[i]) || t[i] === '-')) {
            breaks.push(`${variant.id} #${el.id}: "${t.slice(0, i)}|${t.slice(i)}"`);
          }
          lastTop = r.top;
        }
      }

      // One token too long for any column: it still breaks inside its panel rather than widening
      // the line past it - the reason the shared rule was `anywhere` in the first place.
      const token = await show({ ...stress, ...Object.fromEntries(covered.map((id) => [id, 'Northumberlandhistoricalsociety2026xyz'])) });
      const panel = token.querySelector(`.${prefix}-box`)!.getBoundingClientRect();
      for (const el of token.querySelectorAll(lines)) {
        const r = el.getBoundingClientRect();
        if (r.left < panel.left - 1 || r.right > panel.right + 1) {
          breaks.push(`${variant.id} #${el.id}: a single long token runs ${Math.round(r.left)}-${Math.round(r.right)} past its panel ${Math.round(panel.left)}-${Math.round(panel.right)}`);
        }
      }
     }
    }
    frame.remove();
    return { checked, breaks };
  }, { marker: KEEPS_WORDS, only: ONLY_DESIGNS, cats: ONLY_CATEGORIES });

  // Unscoped, the design this was written for has to be among the checked, or a rename of the
  // marker would turn the gate vacuous while it still read green.
  if (!ONLY_DESIGNS && !ONLY_CATEGORIES) expect(result.checked, 'designs carrying the keep-words rule').toEqual(expect.arrayContaining(['lt59', 'ls03', 'vs01', 'sb12', 'card52', 'es02', 'es03', 'sb22', 'sb23']));
  expect(result.breaks.join('\n'), `a kept-words name line broke a word or left its panel in ${result.checked.join(', ')}`).toBe('');
});

// EVERY DESIGN, EVERY TEXT FIELD, AND THE NAMES IN ITS TIES, FIXTURES AND MAPS, WITH THE LONG VALUES A REAL SHOW HAS (28 December 2026).
//
// The two tests above look at one line of the lower thirds and at the designs that promise to keep
// their words. The bench doubles each design's own sample, and "STARTING SOON STARTING SOON" fits
// where "PROFESSOR OF INTERNATIONAL LAW" does not. A sweep with believable values found letters cut
// through the middle, a score on top of the next team, a minute stamp on two rows and a role far
// outside its panel, all with every gate green. This holds the whole catalog to what that sweep
// looked for, and nothing about taste: a shorter size, an extra row or a marked ellipsis passes.
//
// Measured unplayed, like the first test, and several designs side by side, so the whole catalog
// takes about half a minute.
//
// Proven against the source from before the repairs: it fails there on br01, br03, bug31, card68, ls04,
// lt59, lt60, mr03, sb12 and sb21.
//
// The Basics of the production page (packs/basics) are read from the files users get, with the same
// values and once more with long single words, as Finnish and German make them, at the size they come
// with and at half as large again, as the style lets a user set it. There no text may be reported as
// too long either, and every row typed into the list is shown, though a list far too long for the
// picture is reported. It failed on end, list and title as they first shipped.

/** Real long values by what the field is for: a person gets a long name, a side a long club name, a
 *  kicker a long kicker. A value nobody would type there is not a fault. */
const LONG_VALUES = {
  place: ['Newcastle upon Tyne', 'Helsinki Central Station'],
  status: ['Recorded earlier today', 'Live from Copenhagen'],
  sponsor: ['Official broadcast partner', 'In association with'],
  label: ['Exclusive investigation', 'Parliamentary election', 'Championship qualifier'],
  person: ['Alexandra Konstantopoulos-Vandermeulen', 'Maximiliane Schwarzenberger'],
  role: ['Senior Political Correspondent', 'Professor of International Law'],
  side: ['Inverness Caledonian Thistle', 'Borussia Mönchengladbach', 'Wolverhampton Wanderers'],
  squad: ['Evil Geniuses Academy', 'Ninjas in Pyjamas', 'Natus Vincere Junior', 'Red Bull Instalok'],
  map: ['Watchpoint: Gibraltar', 'Antarctic Peninsula', 'Shambali Monastery', 'Hollywood', 'Blizzard World'],
  phrase: ['Professor of International Law, University of Copenhagen', 'The Eurovision Song Contest: Second Semi-Final'],
};

/** The same kinds, as long single words: such a word gets smaller, it never breaks in the middle. */
const LONG_WORDS: typeof LONG_VALUES = {
  ...LONG_VALUES,
  status: ['Nauhoitettu aikaisemmin'],
  label: ['Jääkiekkomestaruuskilpailut', 'Erikoisreportaasi'],
  person: ['Anastasia Papachristodoulopoulou', 'Maija-Liisa Koskenniemi'],
  role: ['Tietoliikenneinsinööri', 'Kansainvälisyyspäällikkö'],
  side: ['Borussia Mönchengladbach', 'Seinäjoen Jalkapallokerho'],
  phrase: ['Ilmastonmuutoksen vaikutukset elintarviketeollisuuteen', 'Jääkiekkomestaruuskilpailut Tampereella'],
};

test(`no design cuts, overlaps or breaks a believable long value${SCOPE_NOTE}`, async ({ page }) => {
  test.setTimeout(180_000);
  await toApp(page);
  const result = await page.evaluate(async ({ values, words, only, cats }) => {
    const { CATALOG } = await __noacgImport('/src/templates/catalog.ts');
    const { composeDocument } = await __noacgImport('/src/preview/composeDocument.ts');
    const { clipReaches, collectLeaves, dynamicsRoots, ellipsized, paintedAncestor } = await __noacgImport('/src/validation/runtimeBench.ts');
    const { BASICS } = await __noacgImport('/src/model/basics.ts');
    const { fetchBasics } = await __noacgImport('/src/packs/basicsFiles.ts');
    type Variant = { id: string; basics?: true; values?: typeof values; create: (o: object) => { fields: { field: string; ftype: string; title: string; value?: string }[] } };

    const basics = only || cats ? [] : await Promise.all((BASICS as { id: string }[]).map(async ({ id }) => {
      const template = await fetchBasics(id);
      const larger = { ...template, css: template.css.replace('--type-scale: 1;', '--type-scale: 1.5;') };
      return [{ id: `basics ${id}`, basics: true as const, create: () => template }, { id: `basics ${id}, long words`, basics: true as const, values: words, create: () => template }, { id: `basics ${id}, long words in larger letters`, basics: true as const, values: words, create: () => larger }];
    }));
    const queue: Variant[] = Object.entries(CATALOG as Record<string, Variant[]>)
      .filter(([category]) => category !== 'imported-design' && (!cats || cats.includes(category)))
      .flatMap(([, variants]) => variants)
      .filter((variant) => !only || only.includes(variant.id))
      .concat(basics.flat());
    const checked: string[] = [];
    const faults: string[] = [];
    let measured = 0;
    const NAME_LISTS = /^(Ties|Fixtures|Maps)\b/;

    const longData = ({ basics, values: own = values }: Variant, fields: { field: string; ftype: string; title: string; value?: string }[]) => {
      const used = { label: 0, sponsor: 0, place: 0, status: 0, person: 0, role: 0, side: 0, squad: 0, map: 0, phrase: 0 };
      const next = (kind: keyof typeof values, sample: string) => {
        const value = own[kind][used[kind]++ % own[kind].length];
        return sample === sample.toUpperCase() ? value.toUpperCase() : value;
      };
      const data: Record<string, string> = {};
      for (const f of fields) {
        const sample = f.value ?? '';
        data[f.field] = sample;
        // The lists that are names set beside something: a tie's two sides with their scores, a
        // fixture's two sides, a map in its chip. Longer lists scroll, shrink or trim by design.
        if (NAME_LISTS.test(f.title)) {
          data[f.field] = sample.split('\n').map((line) => line.split('|').map((cell, i) => {
            const name = cell.trim();
            if (/^Maps/.test(f.title)) return i === 0 ? next('map', name) : name;
            const score = / (\d+|[-\u2013\u2014])$/.exec(name)?.[0] ?? '';
            return i === 0 || !/\p{L}{2}/u.test(name) || name.length < 3 ? name : next(/^Ties/.test(f.title) ? 'squad' : 'side', name) + score;
          }).join(' | ')).join('\n');
          continue;
        }
        if (basics && f.ftype === 'textarea' && sample.includes('\n')) {
          // Ten full rows, or a few with words as long as the row: the first asks for room down, the second across.
          data[f.field] = own === values ? Array.from({ length: 10 }, (_, i) => `${10 + i}.00 | ${next('phrase', 'a')}`).join('\n')
            : 'Vastaanottovirkailija | Maija\n19.00 | Kansainvälisyysasiainneuvottelukunta';
          continue;
        }
        // A field that asks for a short name ("NAVI" on a map's row) gets one.
        if (/short/i.test(f.title)) continue;
        // Figures, times, codes ("PTS") and texts with a placeholder ("{n} SHORT") are what they are.
        if (!(f.ftype === 'textfield' || (basics && f.ftype === 'textarea')) || (!basics && /\d/.test(sample)) || sample.replace(/[^\p{L}]/gu, '').length < 4 || sample.includes('{')) continue;
        const kind = sample.length > 24 ? 'phrase'
          // The set's own "Title" is the show's, and not a person's.
          : basics && f.title === 'Title' ? 'label'
          // Long enough for the two rows of the ticker's own plate.
          : basics && f.title === 'Word in front' ? 'phrase'
          : /team|club|side/i.test(f.title) ? 'side'
          : /name|guest$|speaker|player|candidate|artist|reporter|presenter/i.test(f.title) && !/show/i.test(f.title) ? 'person'
          : /role|position|title/i.test(f.title) ? 'role'
          : /location|place|city|where/i.test(f.title) ? 'place'
          : /presented by|partner|sponsor/i.test(sample) ? 'sponsor'
          : /status|flag/i.test(f.title) ? 'status'
          : 'label';
        const value = next(kind, sample);
        if (value.length > sample.length) data[f.field] = value;
      }
      return data;
    };

    const measure = (id: string, template: { fields: { title: string }[] }, w: Window) => {
      const doc = w.document;
      // What scrolls is cut by design. A list of ties, fixtures or maps is built from data too, but
      // stands still, and its names have to be whole.
      const moving = template.fields.some((f) => NAME_LISTS.test(f.title)) ? [] : dynamicsRoots(template, w) as Element[];
      const lines: { el: Element; label: string; rows: { l: number; r: number; t: number; b: number }[] }[] = [];
      for (const el of collectLeaves(w) as HTMLElement[]) {
        const text = [...el.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && (n as Text).data.trim()) as Text | undefined;
        if (!text || moving.some((m) => m.contains(el))) continue;
        const cs = w.getComputedStyle(el);
        if (cs.writingMode.startsWith('vertical')) continue;
        const px = parseFloat(cs.fontSize);
        const label = `${id} ${el.id ? `#${el.id}` : `.${el.className}`} "${text.data.trim().slice(0, 40)}"`;
        const range = doc.createRange();
        range.selectNodeContents(text);
        const own = el.getBoundingClientRect();
        // A shortening the design marks with an ellipsis is its own choice: a one-line trim, or a
        // clamped message. A name is never such a message, so there every word has to be seen.
        const marked = ellipsized(el, el, w) || (cs.webkitLineClamp !== 'none' && text.data.length > 40);
        // The letters, not the line box: capitals stand about a third of the size either side of it.
        const rows = [...range.getClientRects()].filter((r) => r.width > 1).map((r) => {
          const mid = (r.top + r.bottom) / 2;
          return { l: r.left, r: r.right - Math.max(0, parseFloat(cs.letterSpacing) || 0), t: mid - px * 0.34, b: mid + px * 0.34 };
        }).filter((r) => !marked || (r.b < own.bottom + 1 && r.t > own.top - 1))
          .map((r) => (marked ? { ...r, r: Math.min(r.r, own.right) } : r));
        if (!rows.length) continue;
        const l = Math.min(...rows.map((r) => r.l)), r = Math.max(...rows.map((x) => x.r));
        const t = Math.min(...rows.map((x) => x.t)), b = Math.max(...rows.map((x) => x.b));

        for (let n: Element | null = el; n && n !== doc.body; n = n.parentElement) {
          if (n !== el && !clipReaches(n, el, w)) continue;
          const c = w.getComputedStyle(n);
          const box = n.getBoundingClientRect();
          const sideways = c.overflowX !== 'visible' && Math.max(box.left - l, r - box.right) > 3;
          const across = (c.overflowY !== 'visible' || c.clipPath.startsWith('inset')) && Math.max(box.top - t, b - box.bottom) > 3;
          if (across || (sideways && !ellipsized(el, n, w))) { faults.push(`${label}: cut by .${n.className}`); break; }
        }
        const panel = paintedAncestor(el, w) as Element | null;
        if (panel && panel !== doc.body) {
          const box = panel.getBoundingClientRect();
          // A tick or a hairline is a mark beside the text, not the ground it stands on.
          if (Math.min(box.width, box.height) > px && Math.max(box.left - l, r - box.right, box.top - t, b - box.bottom) > 3) faults.push(`${label}: outside .${panel.className}`);
        }
        let last: number | null = null;
        for (let i = 0; i < text.data.length; i++) {
          if (/\s/.test(text.data[i])) continue;
          range.setStart(text, i); range.setEnd(text, i + 1);
          const c = range.getClientRects()[0];
          if (!c) continue;
          if (last !== null && c.top - last > c.height / 2 && /[\p{L}\p{N}]{2}|\d['’]/u.test(text.data.slice(i - 1, i + 1))) {
            faults.push(`${label}: broken at "${text.data.slice(Math.max(0, i - 8), i)}|${text.data.slice(i, i + 8)}"`);
          }
          // The score of a long name goes to the second row with it, never there alone.
          if (last !== null && c.top - last > c.height / 2 && /\s/.test(text.data[i - 1]) && /^\d{1,3}$/.test(text.data.slice(i).trim())) faults.push(`${label}: its figure stands alone on a row`);
          last = c.top;
        }
        lines.push({ el, label, rows });
      }
      measured += lines.length;
      for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
        const a = lines[i], b = lines[j];
        if (a.el.contains(b.el) || b.el.contains(a.el) || a.el.textContent === b.el.textContent) continue;
        if (a.rows.some((x) => b.rows.some((y) => Math.min(x.r, y.r) - Math.max(x.l, y.l) > 3 && Math.min(x.b, y.b) - Math.max(x.t, y.t) > 3))) {
          faults.push(`${a.label}: on top of ${b.label}`);
        }
      }
    };

    await Promise.all(Array.from({ length: 6 }, async () => {
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;left:0;top:0;width:1920px;height:1080px;border:0;transform:scale(0.25);transform-origin:0 0;z-index:99999';
      document.body.appendChild(frame);
      for (let variant = queue.shift(); variant; variant = queue.shift()) {
        const template = variant.create({});
        await new Promise((resolve) => { frame.onload = resolve; frame.srcdoc = composeDocument(template); });
        const w = frame.contentWindow as Window & { update?: (json: string) => void; stageFitBoxes?: () => Element[]; noacgTextOverflow?: () => string[] };
        // Every face now, not when a line first asks for it: the fit must not run on a stand-in face.
        await Promise.all([...w.document.fonts].map((face) => face.load().catch(() => null)));
        await w.document.fonts.ready;
        await new Promise((resolve) => setTimeout(resolve, 60));
        // Only play() shows the graphic's root, and what is not shown is not measured. It is hidden
        // again for the update: a shown list glides to its new rows, and is measured half-way there.
        const show = (opacity: string) => { for (const root of w.document.body.children) (root as HTMLElement).style.opacity = opacity; };
        show('1');
        // By element, and by class for the rows a list builds anew.
        const sides = new Map<Element | string, string>();
        for (const el of collectLeaves(w) as HTMLElement[]) {
          const side = w.getComputedStyle(el).textAlign;
          sides.set(el, side);
          if (!el.id) sides.set(el.className, side);
        }
        show('');
        w.update?.(JSON.stringify(longData(variant, template.fields)));
        await new Promise((resolve) => setTimeout(resolve, 60));
        show('1');
        // A wrapped name stays on its side of the panel. Only a label alone in its coloured tile is centred.
        const jumps = (when: string) => {
          for (const el of collectLeaves(w) as HTMLElement[]) {
            const cs = w.getComputedStyle(el);
            const side = sides.get(el) ?? sides.get(el.className);
            if (!side || cs.textAlign === side) continue;
            const ownTile = cs.backgroundColor !== 'rgba(0, 0, 0, 0)' || cs.backgroundImage !== 'none' || parseFloat(cs.borderTopWidth) > 0 || parseFloat(cs.borderLeftWidth) > 0;
            const ground = paintedAncestor(el, w) as Element | null;
            const tile = ground && !(w.stageFitBoxes?.() ?? []).includes(ground) && [...ground.querySelectorAll('*')].filter((n) => !n.children.length).length === 1;
            if (!ownTile && !tile) faults.push(`${variant.id} ${el.id ? `#${el.id}` : `.${el.className}`}: jumps from ${side} to ${cs.textAlign} when it wraps${when}`);
          }
        };
        jumps('');
        measure(variant.id, template, w);
        if (variant.basics) {
          const tooLong = w.noacgTextOverflow?.() ?? ['noacgTextOverflow is missing'];
          if (tooLong.length) faults.push(`${variant.id}: a believable text is reported as too long: ${tooLong.join()}`);
          const list = w.document.querySelector('.list #f1');
          if (list) {
            const typed = (list.textContent ?? '').split('\n').length;
            const rows = () => w.document.querySelectorAll('.list-row').length;
            if (rows() !== typed) faults.push(`${variant.id}: shows ${rows()} of ${typed} rows`);
            w.update?.(JSON.stringify({ f1: 'Row\n'.repeat(60) }));
            if (rows() >= 60 || !w.noacgTextOverflow?.().includes('f1')) faults.push(`${variant.id}: 60 rows are not reported as too long`);
            w.update?.(JSON.stringify(longData(variant, template.fields)));
          }
        }
        // The same texts once more change nothing: a second Update must not resize a line on air.
        const sizes = () => (collectLeaves(w) as HTMLElement[]).map((el) => ({ name: el.id ? `#${el.id}` : `.${el.className}`, size: [parseFloat(w.getComputedStyle(el).fontSize), el.offsetWidth, el.offsetHeight] }));
        const first = sizes();
        w.update?.(JSON.stringify(longData(variant, template.fields)));
        await new Promise((resolve) => setTimeout(resolve, 40));
        const second = sizes();
        if (second.length !== first.length) faults.push(`${variant.id}: a second identical Update leaves ${second.length} lines of ${first.length}`);
        first.forEach((line, i) => {
          const now = second[i]?.size ?? line.size;
          if (now.some((n, k) => Math.abs(n - line.size[k]) > 0.5)) faults.push(`${variant.id} ${line.name}: a second identical Update resizes it from ${line.size.join('/')} to ${now.join('/')}`);
        });
        // A name that is the only text left stands on the panel, not in a tile of its own.
        if (['sb17', 'sb19', 'ig03'].includes(variant.id)) {
          const texts = template.fields.filter((f) => f.ftype === 'textfield');
          for (const alone of texts) {
            w.update?.(JSON.stringify(Object.fromEntries(template.fields.map((f) => [f.field, f === alone ? values.person[0] : '']))));
            jumps(', the only text');
          }
        }
        checked.push(variant.id);
      }
      frame.remove();
    }));
    return { checked, faults, measured };
  }, { values: LONG_VALUES, words: LONG_WORDS, only: ONLY_DESIGNS, cats: ONLY_CATEGORIES });

  if (!ONLY_DESIGNS && !ONLY_CATEGORIES) expect(result.checked.length, 'designs measured').toBeGreaterThan(550);
  // A page that never showed its graphic reads exactly like one without faults.
  if (!ONLY_DESIGNS && !ONLY_CATEGORIES) expect(result.measured, 'lines measured').toBeGreaterThan(1500);
  expect(result.faults.sort().join('\n'), `long values break ${result.faults.length} lines in ${result.checked.length} designs`).toBe('');
});
