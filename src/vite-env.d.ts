/// <reference types="vite/client" />

/** True only in the e2e build (`vite build --mode e2e`, vite.config.ts). Absent in Node tests, so
 *  read it as `typeof __NOACG_E2E__ === 'boolean' && __NOACG_E2E__`. */
declare const __NOACG_E2E__: boolean | undefined;

/** True on every build and server a test or a measurement starts (vite.config.ts). Read it the same way. */
declare const __NOACG_TEST_RUN__: boolean | undefined;

declare module '*?raw' {
  const content: string;
  export default content;
}

/** cli/package.json's version, set by vite.config.ts for the paste-in agent prompt. */
declare const __NOACG_CLI_VERSION__: string | undefined;
