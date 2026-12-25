// The CasparCG adapter as the Bridge runs it: ./casparcgLogic.ts, each line sent over a socket of its own.

import { amcpSend } from '../amcp.js';
import { casparcgAdapterOver, type PlayoutAdapter } from './casparcgLogic.js';
import type { CasparTarget } from '../protocol.js';

export * from './casparcgLogic.js';

export const createCasparcgAdapter = (now?: () => number): PlayoutAdapter<CasparTarget> => casparcgAdapterOver(amcpSend, now);

export const casparcgAdapter = createCasparcgAdapter();
