/** A test's own list of releases and its own Sigstore, built into the exe of that test
 *  (cli/scripts/build-bridge-exe.mjs --test-updates). The build puts an empty text here for every other exe, so nothing
 *  that a person runs can be told another address. */
export const TEST: { releases: string; root: unknown; perSecond?: number } | null = JSON.parse(process.env.NOACG_BRIDGE_TEST_UPDATES || 'null');
