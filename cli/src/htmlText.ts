const NAMED = new Map([['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"], ['nbsp', ' ']]);

/** A character reference to a control character or half a surrogate pair is no text. Tab and the
 *  line ends are spaces here. */
const isText = (code: number): boolean =>
  code <= 0x10ffff && (code >= 0x20 ? !(code >= 0x7f && code < 0xa0) && !(code >= 0xd800 && code < 0xe000) : code === 9 || code === 10 || code === 13);

/**
 * What a page's `<title>` says, from the HTML inside it: `Tea &amp; cake` is "Tea & cake". One
 * pass, so nothing is decoded twice; a reference outside the short list stays as it is written.
 * Always one line, as a browser shows it: exports write the name into a `//` comment.
 *
 * The command line keeps a copy (cli/src/htmlText.ts), because its package cannot import the app's
 * source; cli/test/preview.test.mjs holds the two equal.
 */
export function titleText(html: string): string {
  return html
    .replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (whole, hex?: string, decimal?: string, name?: string) => {
      if (name) return NAMED.get(name.toLowerCase()) ?? whole;
      const code = hex ? parseInt(hex, 16) : parseInt(decimal ?? '', 10);
      return isText(code) ? String.fromCodePoint(code) : whole;
    })
    .replace(/\s+/g, ' ')
    .trim();
}
