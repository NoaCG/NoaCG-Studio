import { useState } from 'react';
import { CONTACT, MAX_KINDS, REQUEST_KINDS, sendRequest, type RequestKind } from '../../../community/requests';

const HAS_LINK = /https?:\/\/|www\./i;

/**
 * REQUEST GRAPHICS - the form behind the Entry step's row (docs/work-specs/pack-requests/spec.md).
 * Four short questions, what happens with the result, and one press. The server decides whether
 * the account may send (migration 0196); its refusal is shown here in its own words.
 */
export default function RequestStep({ onSent }: { onSent: () => void }) {
  const [show, setShow] = useState('');
  const [kinds, setKinds] = useState<RequestKind[]>([]);
  const [content, setContent] = useState('');
  const [look, setLook] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const link = [show, content, look].some((t) => HAS_LINK.test(t));
  const complete = Boolean(show.trim() && kinds.length && content.trim() && look.trim() && agreed) && !link;

  const send = async () => {
    setBusy(true);
    setFailure(null);
    try {
      await sendRequest({ show, kinds, content, look });
      onSent();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
      setBusy(false);
    }
  };

  return (
    <form
      className="wz-request"
      data-testid="request-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (complete && !busy) void send();
      }}
    >
      <div>
        <h2>Request graphics</h2>
        <p>Tell us what your show needs. If we can make it, you find it in Community packs.</p>
      </div>
      <label className="wz-request-field">
        <span>What is the show?</span>
        <textarea rows={2} maxLength={400} value={show} onChange={(e) => setShow(e.target.value)} />
      </label>
      <fieldset className="wz-request-field">
        <legend>Which graphics do you need? <small>Up to three.</small></legend>
        <div className="wz-request-kinds">
          {(Object.keys(REQUEST_KINDS) as RequestKind[]).map((k) => {
            const on = kinds.includes(k);
            return (
              <button
                key={k}
                type="button"
                aria-pressed={on}
                disabled={!on && kinds.length >= MAX_KINDS}
                onClick={() => setKinds(on ? kinds.filter((x) => x !== k) : [...kinds, k])}
              >
                {REQUEST_KINDS[k]}
              </button>
            );
          })}
        </div>
      </fieldset>
      <label className="wz-request-field">
        <span>What should they show?</span>
        <textarea rows={3} maxLength={800} value={content} onChange={(e) => setContent(e.target.value)} />
      </label>
      <label className="wz-request-field">
        <span>How should they look?</span>
        <textarea rows={2} maxLength={400} value={look} onChange={(e) => setLook(e.target.value)} />
      </label>
      <div className="wz-request-deal">
        <p>
          <b>Free, and shared with everyone.</b> Good results are published in Community packs, where anyone may use
          them, also in paid work (licence CC BY 4.0). An AI agent makes the graphics and a person at NoaCG checks
          them. You can change the texts later, but not the colours or layout.
        </p>
        <p>
          <b>Leave out</b> logos, names of private people and anything that must stay private. Under 18? Ask a teacher
          or another adult to send this.
        </p>
        <p>Want graphics made only for you? Write to <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.</p>
      </div>
      <label className="wz-request-agree">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        I understand that the finished graphics are public.
      </label>
      {(link || failure) && (
        <p className="wz-community-error" role="alert">{link ? 'Leave out links. Describe it in words.' : failure}</p>
      )}
      <div className="wz-request-send">
        <span className="hint">One open request at a time. We aim to answer by email within two days.</span>
        <button type="submit" className="primary" disabled={!complete || busy}>
          {busy ? 'Sending…' : 'Send request'}
        </button>
      </div>
    </form>
  );
}
