import React, { useEffect, useRef, useState } from 'react';
import { api } from './api.js';

const limit = 45;
const rate = 16000;

// MediaRecorder uses different codecs by browser. Normalize locally so the upload
// has one unambiguous length, even when the recorded container has no duration.
async function wav(recorded) {
  const decoded = await new OfflineAudioContext(1, 1, rate).decodeAudioData(await recorded.arrayBuffer());
  const samples = decoded.getChannelData(0).subarray(0, rate * limit);
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode('RIFF    WAVEfmt '));
  view.setUint32(4, bytes.length - 8, true);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  bytes.set(new TextEncoder().encode('data'), 36);
  view.setUint32(40, bytes.length - 44, true);
  for (let i = 0; i < samples.length; i++) {
    view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), true);
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { audio: btoa(binary), seconds: samples.length / rate };
}

function release(job) {
  if (!job) return;
  clearTimeout(job.timer);
  clearInterval(job.tick);
  job.abort?.abort();
  job.stream?.getTracks().forEach((track) => track.stop());
}

export default function Voice({ onText, onClose, canBill }) {
  const recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const recorder =
    canBill && navigator.mediaDevices?.getUserMedia && window.MediaRecorder && window.OfflineAudioContext;
  const current = useRef(null);
  const [phase, setPhase] = useState('idle');
  const [error, setError] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const [words, setWords] = useState('');

  // A cancelled permission prompt can resolve after the dialog is closed.
  function cancel() {
    const job = current.current;
    current.current = null;
    release(job);
    job?.speech?.abort();
  }
  useEffect(() => cancel, []);

  function fail(job, message) {
    if (current.current !== job) return;
    cancel();
    setError(message);
    setPhase('idle');
  }
  function finish(job, text) {
    if (current.current !== job) return;
    if (!text?.trim()) return fail(job, 'No speech detected. Check your microphone and try again.');
    cancel();
    onText(text.trim());
    onClose();
  }
  function start() {
    cancel();
    setPhase('waiting');
    setError('');
    setWords('');
    setElapsed(0);
    return (current.current = {});
  }
  function stop() {
    const job = current.current;
    if (!job || job.stopping) return;
    job.stopping = true;
    setPhase('processing');
    clearTimeout(job.timer);
    clearInterval(job.tick);
    job.timer = setTimeout(() => fail(job, 'Recording timed out. Please try again.'), 15000);
    if (job.speech) job.speech.stop();
    else if (job.recorder?.state === 'recording') job.recorder.stop();
  }
  function listen(job) {
    const at = performance.now();
    setPhase('listening');
    job.tick = setInterval(() => setElapsed(Math.min(limit, Math.floor((performance.now() - at) / 1000))), 250);
    job.timer = setTimeout(stop, limit * 1000);
  }
  function dictate() {
    const job = start();
    try {
      const speech = (job.speech = new recognition());
      speech.lang = navigator.language;
      speech.interimResults = true;
      speech.onstart = () => {
        if (job === current.current) listen(job);
      };
      speech.onresult = (e) => {
        if (job !== current.current) return;
        job.text = Array.from(e.results, (result) => result[0].transcript).join(' ');
        setWords(job.text);
      };
      speech.onerror = (e) =>
        fail(
          job,
          /not-allowed|audio-capture/.test(e.error)
            ? 'Check microphone permissions in your browser and operating system.'
            : 'Browser dictation could not hear or transcribe you. Try again or type your message.',
        );
      speech.onend = () => finish(job, job.text);
      speech.start();
    } catch {
      fail(job, 'Browser dictation is unavailable. Try a different browser.');
    }
  }
  async function record() {
    const job = start();
    try {
      const stream = (job.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } }));
      if (job !== current.current) return release(job);
      const capture = (job.recorder = new MediaRecorder(stream));
      const parts = [];
      capture.ondataavailable = (e) => {
        if (e.data.size) parts.push(e.data);
      };
      capture.onerror = () => fail(job, 'Recording failed. Please try again.');
      capture.onstop = async () => {
        if (job !== current.current) return;
        release(job);
        setPhase('processing');
        try {
          const clip = await wav(new Blob(parts, { type: capture.mimeType }));
          if (job !== current.current) return;
          job.audio = clip.audio;
          setElapsed(Math.ceil(clip.seconds));
          setPhase('review');
        } catch {
          fail(job, 'Could not read the recording. Try again in Chrome or Edge.');
        }
      };
      capture.start();
      listen(job);
    } catch {
      fail(job, 'Could not start recording. Check microphone permissions.');
    }
  }
  async function upload() {
    const job = current.current;
    if (!canBill || !job?.audio || job.abort) return;
    job.abort = new AbortController();
    setPhase('uploading');
    try {
      const { text } = await api(
        'transcribe',
        { audio: job.audio, mime: 'audio/wav', consent: true },
        job.abort.signal,
      );
      finish(job, text);
    } catch (e) {
      fail(job, e.message || 'Transcription failed.');
    }
  }

  return (
    <section style={{ display: 'grid', gap: 14 }}>
      <p>Dictation adds editable text to chat. Review it before sending.</p>
      {error && <p role="alert">{error}</p>}
      {phase === 'idle' && (
        <>
          {recognition ? (
            <>
              <p>Your browser may send audio to its speech service.</p>
              <button type="button" className="primary" onClick={dictate}>
                Start browser dictation
              </button>
            </>
          ) : (
            <p>Speech recognition is unavailable in this browser.</p>
          )}
          {recorder ? (
            <>
              <p>
                Or record up to 45 seconds locally. You can decide whether to send it to OpenAI for a separate API
                charge.
              </p>
              <button type="button" onClick={record}>
                Record for OpenAI
              </button>
            </>
          ) : (
            !recognition && <p>Try Chrome or Edge, or use your keyboard’s dictation feature.</p>
          )}
        </>
      )}
      <div role="status" aria-live="polite">
        {phase === 'waiting' && 'Waiting for microphone access…'}
        {phase === 'listening' && (
          <>
            Listening · {elapsed} / {limit} s {words && <p>{words}</p>}
          </>
        )}
        {phase === 'processing' && 'Finishing recording…'}
        {phase === 'review' && (
          <>
            Recorded {elapsed} s. Transcribing sends this clip to OpenAI and bills your API account. Creator does
            not save the recording.
          </>
        )}
        {phase === 'uploading' && 'Transcribing with OpenAI… Stopping now may still incur a charge.'}
      </div>
      {phase === 'listening' && (
        <button type="button" className="primary" onClick={stop}>
          Stop recording
        </button>
      )}
      {phase === 'review' && canBill && (
        <button type="button" className="primary" onClick={upload}>
          Transcribe with OpenAI
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          cancel();
          onClose();
        }}
      >
        {phase === 'review' ? 'Discard recording' : 'Cancel'}
      </button>
    </section>
  );
}
