// What the right mouse button offers: the usual actions in a field, Copy on marked text and on a link.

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
    ...(/^(https|mailto):/i.test(linkURL) ? [{ label: 'Copy link', click: () => copy(linkURL.replace(/^mailto:/i, '')) }] : []),
  ];
}
