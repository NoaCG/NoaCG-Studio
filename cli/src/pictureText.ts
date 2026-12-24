// What a real picture does to the text around it. An image field starts empty, so a graphic could
// pass every check while the first picture an operator loads covers a title or pushes it out of
// the frame (#4054). `noacg coverage` loads a stand-in in every picture field, once at 16:9 and
// once tall, and reads the settled page: `readTexts` runs in it, `pictureTextProblems` judges what
// it read, so the rule is tested without a browser (cli/test/coverage.test.mjs).

/** One visible text of the page, as `readTexts` found it. */
export interface TextRead {
  text: string;
  /** The share of the text that lies outside the frame. */
  outside: number;
  /** The share a stand-in picture is painted over, by the key of the field it was loaded in. */
  covered: Record<string, number>;
  /** The share anything solid is painted over, a picture or not. */
  hidden: number;
  /** The fields whose own slot holds this text: a slot's box is about its picture's. */
  slots: string[];
  /** Where the text starts and how solid it is, to tell a crawl or a fade from a settled line. */
  x: number;
  y: number;
  opacity: number;
}

/** A graze (a descender, a rounded corner) is a look; this much of a text is a loss. */
export const LOST_SHARE = 0.15;

/**
 * Runs in the graphic's page. `pictures` maps each stand-in's data URI to its field. A text is
 * sampled across its own line boxes and compared with what is painted above it at each point: a
 * picture's painted area only (a `contain` picture leaves its slot's bars open), and only one
 * solid enough to hide what is under it. A point where the text itself is clipped is not counted.
 */
export function readTexts(pictures: Record<string, string>): TextRead[] {
  const reach = document.createElement('style');
  reach.textContent = '* { pointer-events: auto !important }';
  document.head.append(reach);
  const opacity = (el: Element | null) => {
    let all = 1;
    for (let e = el; e; e = e.parentElement) all *= Number(getComputedStyle(e).opacity);
    return all;
  };
  interface Shown { key: string; contained: boolean; at: string; ratio: number }
  const svgRatio = (href: string) => {
    const size = /width="(\d+)" height="(\d+)"/.exec(atob(href.split(',')[1]));
    return size ? Number(size[1]) / Number(size[2]) : 1;
  };
  /** The stand-in an element shows, and how it is fitted into the element's box. */
  const shown = (el: Element): Shown | null => {
    const style = getComputedStyle(el);
    if (el instanceof HTMLImageElement) {
      const key = pictures[el.currentSrc || el.src];
      return key && el.naturalHeight ? { key, contained: /contain|scale-down/.test(style.objectFit), at: style.objectPosition, ratio: el.naturalWidth / el.naturalHeight } : null;
    }
    if (el instanceof SVGImageElement) {
      const key = pictures[el.href.baseVal];
      const fit = el.getAttribute('preserveAspectRatio') ?? 'xMidYMid';
      const share = (axis: string) => (fit.includes(`${axis}Min`) ? '0%' : fit.includes(`${axis}Max`) ? '100%' : '50%');
      return key ? { key, contained: !/none|slice/.test(fit), at: `${share('x')} ${share('Y')}`, ratio: svgRatio(el.href.baseVal) } : null;
    }
    // Any layer: a photo often lies under a tint in the same declaration.
    const layers = style.backgroundImage.split(/,\s*(?=(?:url|[a-z-]*gradient|none|image-set)\b)/);
    for (const [i, layer] of layers.entries()) {
      const href = /^url\("?(data:[^")]+)"?\)/.exec(layer)?.[1];
      if (!href || !pictures[href]) continue;
      const nth = (list: string) => { const all = list.split(/,\s*/); return all[i % all.length]; };
      return { key: pictures[href], contained: nth(style.backgroundSize) === 'contain', at: nth(style.backgroundPosition), ratio: svgRatio(href) };
    }
    return null;
  };
  /** Where a contained picture starts in the free room of its box: a computed position is a share
   *  of that room or a length. Anything else (a calc) reads as centred. */
  const offset = (position: string | undefined, room: number) =>
    position?.endsWith('%') ? (room * parseFloat(position)) / 100 : /^-?[\d.]+px$/.test(position ?? '') ? parseFloat(position!) : room / 2;
  const paintedAt = (el: Element, picture: Shown, x: number, y: number) => {
    if (!picture.contained) return true;
    const box = el.getBoundingClientRect();
    const width = Math.min(box.width, box.height * picture.ratio);
    const height = Math.min(box.height, box.width / picture.ratio);
    const [atX, atY] = picture.at.match(/calc\([^)]*\)|\S+/g) ?? [];
    const left = box.left + offset(atX, box.width - width);
    const top = box.top + offset(atY, box.height - height);
    return x >= left && x <= left + width && y >= top && y <= top + height;
  };
  const solid = (el: Element) => {
    const style = getComputedStyle(el);
    if (el instanceof HTMLImageElement) return el.naturalWidth > 0;
    if (el instanceof SVGImageElement) return el.href.baseVal !== '';
    const alpha = /^rgba\(.*,\s*([\d.]+)\)$/.exec(style.backgroundColor)?.[1];
    return style.backgroundColor !== 'transparent' && Number(alpha ?? 1) >= 0.9;
  };
  /** The pictures whose slot an element is in: the picture's parent, when it is no larger than a
   *  frame around it. A card that holds the picture and its texts is no slot, nor is a wrapper with
   *  no size of its own, whose children are all placed freely. */
  const slots = Array.from(document.querySelectorAll('*')).flatMap((el) => {
    const key = shown(el)?.key;
    const slot = key && el.parentElement;
    if (!slot || slot === document.body) return [];
    const area = (e: Element) => { const r = e.getBoundingClientRect(); return r.width * r.height; };
    return area(slot) <= area(el) * 1.3 && area(slot) >= area(el) / 4 ? [{ key, slot }] : [];
  });

  const texts: TextRead[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    const text = (node.textContent ?? '').trim().replace(/\s+/g, ' ');
    if (!text || !parent || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/i.test(parent.tagName)) continue;
    if (!parent.checkVisibility({ visibilityProperty: true }) || opacity(parent) < 0.2) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const lines = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
    if (!lines.length) continue;
    let points = 0;
    let outside = 0;
    let hidden = 0;
    const covered: Record<string, number> = {};
    for (const line of lines) {
      const across = Math.max(3, Math.ceil(line.width / Math.max(8, line.height / 2)));
      for (let i = 0; i < across; i++) {
        for (const part of [0.3, 0.5, 0.7]) {
          const x = line.left + (line.width * (i + 0.5)) / across;
          const y = line.top + line.height * part;
          if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) {
            points++;
            outside++;
            continue;
          }
          const stack = document.elementsFromPoint(x, y);
          const own = stack.indexOf(parent);
          if (own < 0) continue;
          points++;
          const above = stack.slice(0, own).filter((el) => !el.contains(parent) && opacity(el) >= 0.5);
          const picture = above.map((el) => [el, shown(el)] as const).find(([el, p]) => p && paintedAt(el, p, x, y))?.[1];
          if (picture) covered[picture.key] = (covered[picture.key] ?? 0) + 1;
          if (picture || above.some((el) => !shown(el) && solid(el))) hidden++;
        }
      }
    }
    if (!points) continue;
    for (const key of Object.keys(covered)) covered[key] /= points;
    texts.push({
      text, covered,
      outside: outside / points,
      hidden: hidden / points,
      slots: slots.filter(({ slot }) => slot.contains(parent)).map(({ key }) => key),
      x: lines[0].left, y: lines[0].top,
      opacity: opacity(parent),
    });
  }
  reach.remove();
  return texts;
}

/** Each text with the count of the same words before it, so two reads pair up whatever else came
 *  or went between them. */
const numbered = (texts: TextRead[]) => {
  const seen = new Map<string, number>();
  return texts.map((read) => {
    const nth = seen.get(read.text) ?? 0;
    seen.set(read.text, nth + 1);
    return { read, id: `${nth} ${read.text}` };
  });
};

/** The texts that stood still between two reads: a crawl passes behind a logo and leaves the
 *  frame by design, whatever its picture, and a line on its way out is no line to protect. */
export function settledTexts(before: TextRead[], after: TextRead[]): TextRead[] {
  const was = new Map(numbered(before).map(({ read, id }) => [id, read]));
  return numbered(after).filter(({ read, id }) => {
    const b = was.get(id);
    return b && Math.abs(b.x - read.x) <= 1 && Math.abs(b.y - read.y) <= 1 && Math.abs(b.opacity - read.opacity) <= 0.02;
  }).map(({ read }) => read);
}

export interface TextProblem {
  text: string;
  /** The field whose picture covers it; none for a text that left the frame. */
  key?: string;
  share: number;
}

/** The words the operator filled in: each value, its lines and the cells of a line. */
function fieldWords(values: string[]): Set<string> {
  const plain = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
  return new Set(values.flatMap((v) => [v, ...v.split('\n'), ...v.split(/[\n|]/)]).map(plain).filter(Boolean));
}

/**
 * The texts a stand-in covers, and those inside the frame without pictures and outside it with
 * them. `without` are the reads of the same state with every picture field empty: a text that is
 * hidden or outside there too is not the picture's doing. A text in the picture's own slot that no
 * field holds (`values`) is the mark or the initials the slot shows until its picture comes. A box
 * that also holds a field's text is a layout the picture fills, no slot: its labels count.
 */
export function pictureTextProblems(withPictures: TextRead[], without: TextRead[][], values: string[]): TextProblem[] {
  const words = fieldWords(values);
  const empty = without.map((reads) => new Map(numbered(reads).map(({ read, id }) => [id, read])));
  const holdsField = (t: TextRead) => words.has(t.text.toLowerCase());
  const layouts = new Set(withPictures.filter(holdsField).flatMap((t) => t.slots));
  const before = (id: string) => empty.flatMap((reads) => reads.get(id) ?? []);
  return numbered(withPictures).flatMap(({ read: t, id }): TextProblem[] => {
    const covering = Object.entries(t.covered).filter(([key]) => !t.slots.includes(key) || layouts.has(key));
    const [key, share] = covering.sort((a, b) => b[1] - a[1])[0] ?? [];
    if (key && share! >= LOST_SHARE) return before(id).length && before(id).every((w) => w.hidden >= LOST_SHARE) ? [] : [{ text: t.text, key, share: share! }];
    if (t.outside >= LOST_SHARE && before(id).some((w) => w.outside < 0.01)) return [{ text: t.text, share: t.outside }];
    return [];
  });
}
