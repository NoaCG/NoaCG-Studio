// The MIDI process of a Bridge run from npm (./midiWorker.ts). Nothing imports this file: loading it
// starts the process.

import { runMidiWorker } from './midiWorker.js';

void runMidiWorker();
