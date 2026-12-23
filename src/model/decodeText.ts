// A text file's bytes as text, whichever program saved it (issue #4059): Excel on a Western Windows
// writes "CSV (Comma delimited)" as Windows-1252 and "Unicode Text" as UTF-16, not as UTF-8.
//
// Pure, so scripts/decode-text.test.mjs runs it in Node.

/** What an import says of a file `decodeText` refuses. */
export const CUT_FILE = 'That file ends in the middle of a letter. Save it again as CSV UTF-8.';

/** Decode, or null when the bytes stop in the middle of a letter. */
function whole(encoding: string, bytes: Uint8Array): string | null {
  const strict = new TextDecoder(encoding, { fatal: true });
  let text: string;
  try {
    // `stream` holds an unfinished last letter back instead of refusing it.
    text = strict.decode(bytes, { stream: true });
  } catch {
    // Broken before its end: each broken letter shows as U+FFFD, unless the last one is only cut.
    const loose = new TextDecoder(encoding);
    text = loose.decode(bytes, { stream: true });
    return loose.decode() === '' ? text : null;
  }
  try {
    strict.decode();
    return text;
  } catch {
    return null;
  }
}

/**
 * The text of a file: by its byte order mark, else as UTF-8, else as Windows-1252 when nothing in
 * it reads as a UTF-8 letter beyond plain ASCII. The mark is not part of the text.
 *
 * null means the file ends in the middle of a letter, as one still being written does: a caller
 * must not show its text. A Windows-1252 file whose only such letter is its very last byte looks
 * the same and is refused too, because guessing would put a wrong letter on air.
 */
export function decodeText(data: ArrayBuffer | Uint8Array): string | null {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return whole('utf-16le', bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return whole('utf-16be', bytes);
  const text = whole('utf-8', bytes);
  const marked = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  if (marked) return text;
  // Judged without a cut last letter, which says nothing of what came before it.
  const body = text ?? new TextDecoder('utf-8').decode(bytes, { stream: true });
  if (!body.includes('\uFFFD') || /[\u0080-\uFFFC]/.test(body)) return text;
  // A U+FFFD the file itself holds is valid UTF-8.
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}
