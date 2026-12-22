// The standalone CLI builds only cli/src. Keep the shared validator there and
// re-export it here so Studio and Creator use the identical browser-safe code.
export * from '../../cli/src/showBoard.ts';
