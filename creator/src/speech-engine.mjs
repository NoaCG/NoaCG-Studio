// Writes down what a person says. It runs in a process of its own, which gets sound and gives words: it opens no
// microphone, no address and no file but its own. The engine is sherpa-onnx, the model NVIDIA's Parakeet v3.
//   <engine folder> <model folder>
import { createRequire } from 'node:module';
import path from 'node:path';

const RATE = 16_000;
/** What the detector of speech takes at a time. */
const WINDOW = 512;
/** Without any pause a piece ends here, wherever it is: 20 seconds. */
const MOST = 20 * RATE;

const port = process.parentPort ?? { postMessage: (message) => process.send(message), on: (kind, hear) => process.on(kind, (data) => hear({ data })) };
const [engine, model] = process.argv.slice(2);
const at = (name) => path.join(model, name);

const native = createRequire(import.meta.url)(path.join(engine, 'sherpa-onnx.node'));
const ear = native.createOfflineRecognizer({
  featConfig: { sampleRate: RATE, featureDim: 80 },
  modelConfig: {
    transducer: { encoder: at('encoder.int8.onnx'), decoder: at('decoder.int8.onnx'), joiner: at('joiner.int8.onnx') },
    tokens: at('tokens.txt'), modelType: 'nemo_transducer', numThreads: 2, provider: 'cpu',
  },
});
// A piece ends where the person is silent. After 15 seconds the shortest pause is enough: with longer ones the
// model gets worse, and needs much more memory.
const speech = native.createVoiceActivityDetector({
  sileroVad: { model: at('silero_vad.onnx'), threshold: 0.35, minSpeechDuration: 0.25, minSilenceDuration: 0.6, maxSpeechDuration: 15, windowSize: WINDOW },
  sampleRate: RATE, numThreads: 1, provider: 'cpu',
}, 60);

/** The words of the pieces that are ready. Electron takes no memory from outside, so each is a copy. */
function* pieces() {
  while (!native.voiceActivityDetectorIsEmpty(speech)) {
    const { samples } = native.voiceActivityDetectorFront(speech, false);
    native.voiceActivityDetectorPop(speech);
    const stream = native.createOfflineStream(ear);
    native.acceptWaveformOffline(stream, { samples, sampleRate: RATE });
    native.decodeOfflineStream(ear, stream);
    const text = JSON.parse(native.getOfflineStreamResultAsJson(stream)).text.trim();
    // A cough can become a dot.
    if (/[\p{L}\p{N}]/u.test(text)) yield text;
  }
}

/** The detector notices speech a little late, and gives what came just before too. At the very beginning that is silence. */
const begin = () => { rest = new Float32Array(0); hear(new Float32Array(RATE / 2)); };
let rest;
let long = 0;
function hear(sound) {
  const all = new Float32Array(rest.length + sound.length);
  all.set(rest);
  all.set(sound, rest.length);
  const whole = all.length - (all.length % WINDOW);
  for (let i = 0; i < whole; i += WINDOW) {
    native.voiceActivityDetectorAcceptWaveform(speech, all.slice(i, i + WINDOW));
    long = native.voiceActivityDetectorIsDetected(speech) && native.voiceActivityDetectorIsEmpty(speech) ? long + WINDOW : 0;
    if (long >= MOST) { native.voiceActivityDetectorFlush(speech); long = 0; }
  }
  rest = all.slice(whole);
}

port.on('message', ({ data: { of, sound, end } }) => {
  if (sound) hear(Float32Array.from(sound));
  if (end) {
    // The last word is not cut off: the detector wants some silence after it.
    hear(new Float32Array(RATE / 2));
    native.voiceActivityDetectorFlush(speech);
  }
  for (const words of pieces()) port.postMessage({ of, words });
  if (end) {
    native.voiceActivityDetectorReset(speech);
    begin();
  }
  port.postMessage({ of, heard: true, talking: native.voiceActivityDetectorIsDetected(speech), done: end === true });
});
begin();
port.postMessage({ ready: true });
