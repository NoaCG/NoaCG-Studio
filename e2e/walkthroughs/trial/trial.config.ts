// ./pack.mjs says when each of the two runs: make-show.ts, then walk.ts on the packed folder.
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';
import walkthrough from '../walkthrough.config';

export default defineConfig({ ...walkthrough, testDir: fileURLToPath(new URL('.', import.meta.url)), testMatch: ['make-show.ts', 'walk.ts'], timeout: 100_000 });
