// A PICTURE FIELD AS SPX KEEPS IT (issues #4906, #4907).
//
// SPX 1.4.1 draws a file list field as a select over the files of the field's folder
// (`PopulateFilelistOptions` in its server.js). An option's value is the folder and the file name
// written after each other, and the field's own value is chosen only when it is that very text.
// NoaCG keeps a picture as `images/logo.png` beside the folder `./images/`, so the select stood on
// "-", and the first Save in the rundown stored that: the logo was gone from the graphic. A file the
// field's extension leaves out (a logo that is an SVG where the field says png) or in another folder
// is not in the list either. And without a folder at all SPX fails on the field and answers the
// whole rundown page with an error.
//
// So a file list field goes to SPX with a folder and an extension, its value written the way SPX
// lists it, and a list that has the chosen file in it. SPX has always sent this text for a file
// picked in its rundown, and to a browser both are the same address; code that looks a picture up by
// its path must take both (the sound hook in assets/productionSounds.ts). An address outside the package (http, data:) is not a
// file SPX can list, and stays as it is.
//
// This module imports nothing at run time, so scripts/spx-rundown.test.mjs runs it in Node.

import type { SpxField } from '../model/types';

/** Where a graphic's pictures lie in its package, as SPX writes a folder beside the template. */
const PICTURES = './images/';

/** `./images/logo.png` or `images/logo.png` as its folder and its name; null for any other value. */
function inPackage(value: string): { folder: string; name: string } | null {
  const m = /^(?:\.\/)?((?:[^/:?#\\]+\/)+)([^/?#\\]+)$/.exec(value.trim());
  return m && !m[1].split('/').includes('..') ? { folder: `./${m[1]}`, name: m[2] } : null;
}

/** A field as SPX gets it, with `value` or its default: a file list as SPX lists it, and a number as a
 *  text field. SPX's number box is the browser's own, which drops a mark its language does not use:
 *  52,3 typed in an English browser was saved as 523 (#4945). The script in the package reads the
 *  figure (spxText.ts), and `numeric` makes it a number again on import (model/spxDefinition.ts). */
export function spxField(field: SpxField, value = field.value): SpxField {
  return field.ftype === 'number' ? { ...field, value, ftype: 'textfield', numeric: true } : spxFileField(field, value);
}

/** The field with `value` (its default without one), as SPX can list it. Other fields are unchanged. */
export function spxFileField(field: SpxField, value = field.value): SpxField {
  if (field.ftype !== 'filelist') return { ...field, value };
  const own = field.assetfolder?.trim() || PICTURES;
  const extension = field.extension ?? '';
  const file = inPackage(value);
  if (!file) return { ...field, value, assetfolder: own, extension };
  // SPX reads a folder without the leading `./` from its own ASSETS, not from beside the graphic.
  const folder = own.replace(/\/$/, '') === file.folder.replace(/\/$/, '') ? own : file.folder;
  // SPX's own test: the file's extension contains the field's.
  const listed = (/\.[^.]*$/.exec(file.name)?.[0] ?? '').toUpperCase().includes(extension.toUpperCase());
  return { ...field, value: `${folder.replace(/\/$/, '')}/${file.name}`, assetfolder: folder, extension: listed ? extension : '' };
}
