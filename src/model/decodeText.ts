// A text file's bytes as text, whichever program saved it (issue #4059): Excel on a Western Windows
// writes "CSV (Comma delimited)" as Windows-1252 and "Unicode Text" as UTF-16, not as UTF-8.
//
// Pure, so scripts/decode-text.test.mjs runs it in Node.

/** What an import says of a file `decodeText` refuses. */
export const CUT_FILE = 'That file ends in the middle of a letter. Save it again as CSV UTF-8.';

/** Decode text that is `encoding` throughout, or null when it stops in the middle of a letter.
 *  Throws when it is broken before its end. */
function strict(encoding: string, bytes: Uint8Array): string | null {
  const decoder = new TextDecoder(encoding, { fatal: true });
  // `stream` holds an unfinished last letter back instead of refusing it.
  const text = decoder.decode(bytes, { stream: true });
  try {
    decoder.decode();
    return text;
  } catch {
    return null;
  }
}

/** Decode whatever can be: a broken letter shows as U+FFFD, and a cut last one is null. */
function loose(encoding: string, bytes: Uint8Array): string | null {
  const decoder = new TextDecoder(encoding);
  const text = decoder.decode(bytes, { stream: true });
  return decoder.decode() === '' ? text : null;
}

const count = (text: string, letters: RegExp): number => text.match(letters)?.length ?? 0;

/**
 * The text of a file: by its byte order mark, else as UTF-8, else as Windows-1252 when more of its
 * letters beyond plain ASCII are broken UTF-8 than whole (two Windows-1252 letters side by side can
 * happen to make one). The mark is not part of the text.
 *
 * null means the file ends in the middle of a letter, as one still being written does: a caller
 * must not show its text. A Windows-1252 file whose only such letter is its very last byte looks
 * the same and is refused too, because guessing would put a wrong letter on air.
 */
export function decodeText(data: ArrayBuffer | Uint8Array): string | null {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const mark = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 'utf-8' : null;
  const encoding = mark ?? 'utf-8';
  try {
    return strict(encoding, bytes);
  } catch {
    if (!mark) {
      const text = new TextDecoder(encoding).decode(bytes, { stream: true });
      if (count(text, /\uFFFD/g) > count(text, /[\u0080-\uFFFC\u{10000}-\u{10FFFF}]/gu)) return new TextDecoder('windows-1252').decode(bytes);
    }
    return loose(encoding, bytes);
  }
}
