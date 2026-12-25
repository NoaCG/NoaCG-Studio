// THE SERVER'S TIME, as this page last learned it (home/useFeedReading.ts `serverOffset`), for a time
// a record keeps and another computer will judge. This computer's own time until then.

let offset = 0;

/** The server's clock less this computer's, in ms. */
export function noteServerOffset(ms: number): void {
  offset = ms;
}

export const serverTime = (): number => Date.now() + offset;
