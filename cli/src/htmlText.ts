const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/**
 * What a page's `<title>` says, from the HTML inside it: `Tea &amp; cake` is "Tea & cake". One
 * pass, so nothing is decoded twice; a name outside the short list stays as it is written. Always
 * one line, as a browser shows it: exports write the name into a `//` comment.
 * The app's importer reads a title the same way (src/model/htmlText.ts); this package cannot import it.
 */
export function titleText(html: string): string {
  return html
    .replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (whole, hex?: string, decimal?: string, name?: string) => {
      if (name) return NAMED[name.toLowerCase()] ?? whole;
      const code = hex ? parseInt(hex, 16) : parseInt(decimal ?? '', 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    })
    .replace(/\s+/g, ' ')
    .trim();
}
