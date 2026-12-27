#!/usr/bin/env node
// On a Mac only: the sign-in really opens in Terminal, runs the agent's program there, and is heard when it ends.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { signIn } from '../src/connect.mjs';

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "creator's sign & in "));
const file = path.join(folder, 'agent');
fs.writeFileSync(file, '#!/bin/bash\necho "$1 $2 $TERM_PROGRAM" > "$(dirname "$0")/said.txt"\n', { mode: 0o755 });
await signIn({ name: 'Stand-in', signIn: 'Terminal did not open the file.', ways: [{ args: ['auth', 'login'] }] }, { file });
const said = fs.readFileSync(path.join(folder, 'said.txt'), 'utf8').trim();
console.log(said);
assert.equal(said, 'auth login Apple_Terminal');
fs.rmSync(folder, { recursive: true, force: true });
