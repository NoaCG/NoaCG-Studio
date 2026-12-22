// The Import-graphic capability's ONE public entry (docs/ARCHITECTURE.md §5, wizard row 2).
// Everything the capability owns - the five steps, the artwork canvas, the
// fill-them-in guess and the draft slice they all read - lives beside this file, and nothing
// outside the folder reaches past it: the `.dependency-cruiser.cjs` rule
// `wizard-import-through-its-index` refuses a deep import. Three callers exist, and the list
// below is exactly what they need.
//
//   the shell (CreationWizard.tsx) - the step components it mounts per import mode, and the
//     drop doors (./drop.ts) its Import graphic card calls, and the clock question it carries to
//     Finish (useSvgClockFold), and the drawing's type, read behind every step (useSvgTypeRead);
//     it reads no ./draft.ts function
//   the draft (draft.ts, draft/core.ts) - the capability's draft state and its build passes
//   FinishStep.tsx - behaviourSummary, which it reads through the draft barrel today and will

export * from './draft';
export * from './drop';
// The bridge's own door is svgDefault.ts itself, not this index: the index loads the step
// components, which the bridge page must not (the capability's contract names both doors).
export { svgDefaultImport } from './svgDefault';

export { default as ImportStep } from './ImportStep';
export { default as ImportDesignStep } from './ImportDesignStep';
export { default as PrepareDesignStep } from './PrepareDesignStep';
export { default as PlaceFieldsStep } from './PlaceFieldsStep';
export { default as MapSvgFieldsStep } from './MapSvgFieldsStep';
export { useSvgClockFold } from './ClockFold';
export { useSvgTypeRead } from './useSvgTypeRead';
