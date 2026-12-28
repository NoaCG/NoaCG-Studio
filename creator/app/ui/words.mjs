/** Dictated words as they fit between what stands before and after the cursor: with a space where one is needed. */
export function fitted(before, words, after) {
  const front = before && !/[\s([{“‘"'/-]$/.test(before) ? ' ' : '';
  const back = /^[\p{L}\p{N}([{“]/u.test(after) ? ' ' : '';
  return front + words + back;
}
