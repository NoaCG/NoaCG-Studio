// guards: companion-module/src/**, companion-module/package.json, companion-module/companion/HELP.md, src/components/home/ProductionSetupMenu.tsx
//
// THE COMPANION MODULE'S OWN TESTS, IN THE BUILD (issue #1758). They ran only in
// release-companion.yml, which is started by hand, so a change that broke the module landed green.
// The module takes only types from @companion-module/base in the code its tests reach, so Node runs
// the TypeScript as it stands, without the module's own install. Its type check and package build
// stay with the release.

import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import './lib/tsResolve.mjs';

const tests = new URL('../companion-module/src/__tests__/', import.meta.url);
const files = readdirSync(tests).filter((name) => name.endsWith('.test.ts'));
assert.ok(files.length > 0, 'the Companion module has test files');
for (const file of files) await import(new URL(file, tests).href);
