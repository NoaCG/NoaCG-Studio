// The OGraf adapter as the Bridge runs it: ./ografLogic.ts, each request sent over the network.

import { ografAdapterOver } from './ografLogic.js';

export * from './ografLogic.js';

export const createOgrafAdapter = (options?: { timeoutMs?: number }) => ografAdapterOver((url, init) => fetch(url, init), options);

export const ografAdapter = createOgrafAdapter();
