// What the worker that reads a Photoshop file (worker.ts) hands the page (toSvg.ts).

export interface Box { left: number; top: number; right: number; bottom: number }

/** How a layer came through: as something a person can edit, as pixels, or not at all. */
export type LayerState = 'editable' | 'picture' | 'not kept';

export interface PsdLayerReport {
  name: string;
  /** The groups it stands in, outermost first. */
  path: string[];
  state: LayerState;
  /** Everything about it that is not as it was in Photoshop. */
  notes: string[];
  hidden?: true;
  /** Where it is drawn, in pixels of the artboard; absent for one that is not. */
  box?: Box;
  /** The layers a joined picture was made of. */
  joined?: string[];
}

export interface PsdText {
  /** Lines as the file breaks them. `gap` is the space before a new paragraph, `leading` how far under
   *  the line before it one stands. */
  lines: Array<{ text: string; gap: number; leading: number }>;
  font: string;
  size: number;
  tracking: number;
  color: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  align: 'start' | 'middle' | 'end';
  /** Where the lines hang: a point text says its own baseline, a box says its width. */
  x: number;
  baseline?: number;
  width?: number;
}

export interface PsdOutline {
  d: string;
  rule: 'nonzero' | 'evenodd';
  /** Outlines added and cut out in turn, where no single path says the same; `d` is then all of them. */
  cuts?: Array<{ d: string; rule: 'nonzero' | 'evenodd'; out: boolean }>;
}

export interface PsdStroke { color: string; width: number; opacity?: number; dash?: number[]; offset?: number; cap?: string; join?: string }

/** What lets a layer or a group through in part: a drawn outline or a painted grey picture, with one
 *  grey (0 to 255) all round it. White lets through. */
export type PsdMask = (PsdOutline & { outside: number }) | { grey: Blob | null; box: Box; outside: number };

interface Common {
  name: string;
  hidden: boolean;
  opacity: number;
  /** Its line in the report. */
  report: number;
  masks?: PsdMask[];
}
export type PsdNode =
  | (Omit<Common, 'report'> & { kind: 'group'; children: PsdNode[]; /** The first one cuts all the others to what it shows (Photoshop's clipping); such a group has no name. */ cut?: true })
  | (Common & { kind: 'text'; text: PsdText; box: Box; /** Where the SVG draws it. */ drawn?: Box; /** And its lines there, as a canvas writes them. */ ink?: { font: string; tracking: number; lines: Array<{ text: string; x: number; y: number }> } })
  | (Common & PsdOutline & { kind: 'shape'; fill: string; stroke?: PsdStroke; box: Box })
  | (Common & { kind: 'picture'; blob: Blob; box: Box; /** Parts of it are see-through in part. */ soft?: true });

export interface PsdStructure {
  width: number;
  height: number;
  mode: 'RGB' | 'grayscale' | 'CMYK';
  bits: number;
  artboards: string[];
  layers: number;
}

export interface PsdRead extends PsdStructure {
  artboard?: string;
  nodes: PsdNode[];
  report: PsdLayerReport[];
  /** Where layers show in Photoshop that are not kept. */
  lost: Array<{ report: number; box: Box }>;
  /** The finished picture Photoshop stored, cropped to the artboard. */
  stored: Blob | null;
  /** Whether that picture covers its whole ground: over video it would stand in a box. */
  storedOpaque?: boolean;
  /** Why there is nothing to compare with, or why the colours were not checked. */
  storedNote?: string;
  colourNote?: string;
}
