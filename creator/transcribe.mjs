// Fixed PCM format from Voice.jsx. Reject long, malformed and ambiguous audio before
// contacting the provider. File size limits alone cannot bound the duration of a WebM.
const rate = 16000;
const maxBytes = 44 + 45 * rate * 2;

function audioBytes(input) {
  const { audio, mime } = input;
  if (mime !== 'audio/wav' || typeof audio !== 'string' || audio.length > 4 * Math.ceil(maxBytes / 3)) {
    throw new Error('Use a recording of up to 45 seconds.');
  }
  const bytes = Buffer.from(audio, 'base64');
  if (
    bytes.length <= 44 ||
    bytes.length > maxBytes ||
    bytes.length % 2 ||
    bytes.toString('base64') !== audio ||
    bytes.toString('latin1', 0, 4) !== 'RIFF' ||
    bytes.readUInt32LE(4) !== bytes.length - 8 ||
    bytes.toString('latin1', 8, 16) !== 'WAVEfmt ' ||
    bytes.readUInt32LE(16) !== 16 ||
    bytes.readUInt16LE(20) !== 1 ||
    bytes.readUInt16LE(22) !== 1 ||
    bytes.readUInt32LE(24) !== rate ||
    bytes.readUInt32LE(28) !== rate * 2 ||
    bytes.readUInt16LE(32) !== 2 ||
    bytes.readUInt16LE(34) !== 16 ||
    bytes.toString('latin1', 36, 40) !== 'data' ||
    bytes.readUInt32LE(40) !== bytes.length - 44
  ) {
    throw new Error('Invalid recording. Record up to 45 seconds and try again.');
  }
  if (!bytes.subarray(44).some((b) => b)) throw new Error('The recording is silent. Check the microphone.');
  return bytes;
}

export async function transcribe(input, signal) {
  if (input?.consent !== true) throw new Error('Confirm the separate API charge for this recording first.');
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) throw new Error('OpenAI transcription requires OPENAI_API_KEY.');
  const form = new FormData();
  form.set('model', 'gpt-4o-mini-transcribe');
  form.set('file', new Blob([audioBytes(input)], { type: 'audio/wav' }), 'dictation.wav');
  const stop = AbortSignal.any([signal, AbortSignal.timeout(60_000)].filter(Boolean));
  if (stop.aborted) throw new Error('Transcription cancelled.');
  const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key },
    body: form,
    signal: stop,
    redirect: 'error',
  }).catch(() => {
    throw new Error(
      stop.aborted ? 'Transcription stopped or timed out.' : 'Unable to reach OpenAI. Check your connection.',
    );
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    if (response.status === 401 || response.status === 403)
      throw new Error('Check the OpenAI API key and transcription access.');
    if (response.status === 429) throw new Error('OpenAI usage limit reached. Check the API account.');
    throw new Error('OpenAI could not transcribe the recording.');
  }
  const result = await response.json().catch(() => null);
  if (typeof result?.text !== 'string' || !result.text.trim())
    throw new Error('No speech detected. Check the microphone.');
  return { text: result.text.trim() };
}
