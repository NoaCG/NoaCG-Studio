// What the right mouse button offers: the usual actions in a field, Copy on marked text and on a link.
// A graphic's own page has an address on this computer, which is of no use elsewhere.

/** @param {{ isEditable: boolean, selectionText: string, linkURL: string, editFlags: Record<string, boolean> }} on
 *  @param {(text: string) => void} copy */
export function rowsFor({ isEditable, selectionText, linkURL, editFlags }, copy) {
  if (isEditable) {
    return [
      { label: 'Cut', role: 'cut', enabled: editFlags.canCut },
      { label: 'Copy', role: 'copy', enabled: editFlags.canCopy },
      { label: 'Paste', role: 'paste', enabled: editFlags.canPaste },
      { type: 'separator' },
      { label: 'Select all', role: 'selectAll', enabled: editFlags.canSelectAll },
    ];
  }
  return [
    ...(selectionText.trim() ? [{ label: 'Copy', role: 'copy' }] : []),
    ...(/^(https?:(?!\/\/127\.0\.0\.1[:/])|mailto:)/i.test(linkURL) ? [{ label: 'Copy link', click: () => copy(linkURL.replace(/^mailto:/i, '')) }] : []),
  ];
}
