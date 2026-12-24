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
  /** Where the text starts, to tell a crawl from a settled line. */
  x: number;
  y: number;
}

/** A graze (a descender, a rounded corner) is a look; this much of a text is a loss. */
export const LOST_SHARE = 0.15;
/** Shorter texts are the initials or the mark a slot shows until its picture covers them. */
const MIN_TEXT = 4;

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
  /** The stand-in an element shows, and how it is fitted into the element's box. */
  const shown = (el: Element): { key: string; fit: string; at: string; ratio: number } | null => {
    const style = getComputedStyle(el);
    if (el instanceof HTMLImageElement) {
      const key = pictures[el.currentSrc || el.src];
      return key && el.naturalHeight ? { key, fit: style.objectFit, at: style.objectPosition, ratio: el.naturalWidth / el.naturalHeight } : null;
    }
    const href = el instanceof SVGImageElement ? el.href.baseVal : /^url\("?(data:[^")]+)"?\)/.exec(style.backgroundImage)?.[1];
    const key = href && pictures[href];
    if (!key) return null;
    const size = /width="(\d+)" height="(\d+)"/.exec(atob(href.split(',')[1]));
    const svgFit = el.getAttribute('preserveAspectRatio') ?? '';
    const fit = el instanceof SVGImageElement ? (/none|slice/.test(svgFit) ? 'cover' : 'contain') : style.backgroundSize;
    return { key, fit, at: el instanceof SVGImageElement ? '50% 50%' : style.backgroundPosition, ratio: size ? Number(size[1]) / Number(size[2]) : 1 };
  };
  const paintedAt = (el: Element, picture: { fit: string; at: string; ratio: number }, x: number, y: number) => {
    if (!/contain|scale-down/.test(picture.fit)) return true;
    const box = el.getBoundingClientRect();
    const width = Math.min(box.width, box.height * picture.ratio);
    const height = Math.min(box.height, box.width / picture.ratio);
    const [atX, atY] = picture.at.split(' ').map((p) => (p.endsWith('%') ? parseFloat(p) / 100 : 0.5));
    const left = box.left + (box.width - width) * atX;
    const top = box.top + (box.height - height) * (atY ?? 0.5);
    return x >= left && x <= left + width && y >= top && y <= top + height;
  };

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
          for (const el of stack.slice(0, own)) {
            const picture = shown(el);
            if (!picture || !paintedAt(el, picture, x, y) || opacity(el) < 0.5) continue;
            covered[picture.key] = (covered[picture.key] ?? 0) + 1;
            break;
          }
        }
      }
    }
    if (!points) continue;
    for (const key of Object.keys(covered)) covered[key] /= points;
    texts.push({ text, outside: outside / points, covered, x: lines[0].left, y: lines[0].top });
  }
  reach.remove();
  return texts;
}

/** The texts that stood still between two reads: a crawl passes behind a logo and leaves the
 *  frame by design, whatever its picture. */
export function settledTexts(before: TextRead[], after: TextRead[]): TextRead[] {
  return after.filter((t, i) => before[i]?.text === t.text && Math.abs(before[i].x - t.x) <= 1 && Math.abs(before[i].y - t.y) <= 1);
}

export interface TextProblem {
  text: string;
  /** The field whose picture covers it; none for a text that left the frame. */
  key?: string;
  share: number;
}

/** The texts a stand-in covers, and those inside the frame `without` pictures and outside it with
 *  them. `without` is null when it was not read, which judges the covering alone. */
export function pictureTextProblems(withPictures: TextRead[], without: TextRead[] | null): TextProblem[] {
  const problems: TextProblem[] = [];
  const seen = new Map<string, number>();
  for (const t of withPictures) {
    const nth = seen.get(t.text) ?? 0;
    seen.set(t.text, nth + 1);
    if (t.text.length < MIN_TEXT) continue;
    const [key, share] = Object.entries(t.covered).sort((a, b) => b[1] - a[1])[0] ?? [];
    if (key && share! >= LOST_SHARE) problems.push({ text: t.text, key, share: share! });
    else if (without && t.outside >= LOST_SHARE) {
      const was = without.filter((w) => w.text === t.text)[nth];
      if (was && was.outside < 0.01) problems.push({ text: t.text, share: t.outside });
    }
  }
  return problems;
}
