// THE HTTP CUE EDITOR (issue #3151): the cue's name, the method, the URL, an optional body and Send
// test. Props in, writes through model/shows.ts; what a Take sends is decided in
// control/httpSend.ts, never here. The OSC cue's editor (./OscCueEditor.tsx) is the model.
//
// Text boxes are deferred (home/useDeferredEdits): a keystroke is not a write, and nothing here
// sends - only Send test and Take do.

import { useEffect, useState, type MutableRefObject } from 'react';
import { HTTP_METHODS, type HttpControlV1, type HttpMethod } from '../../model/controlCue';
import { setCueControl, updateShowCueChecked, type Show, type ShowCue } from '../../model/shows';
import { oscBridgeState, type PlayoutSettings } from '../../control/playoutLink';
import { httpControlOf } from '../../control/httpSend';
import { useDeferredEdits } from './useDeferredEdits';
import InfoTip from './InfoTip';
import { practised } from '../../model/practicePage';

interface Props {
  show: Show;
  cue: ShowCue;
  cueNo: number;
  /** Why Take would not send now (control/httpSend.ts `httpBlocker`), or null. */
  takeBlocked: string | null;
  /** Unpublished: graphics play on this page only, while the request reaches the device for real. */
  rehearsing: boolean;
  playoutSettings: PlayoutSettings;
  /** Send the cue's request once (the page's `controlSend`). */
  /** Absent in a practice page, where a pretend answer would prove nothing. */
  onSendTest?: (cue: ShowCue) => void;
  /** The page's undoable rundown write (useRundownAuthoring `writeRundown`). */
  writeRundown: (write: () => { shows: Show[]; error: string | null }, label: string, failed?: string) => Promise<boolean>;
  /** Filled by this editor: the cue as it stands on screen, unsaved typing included, and the flush
   *  that saves it, so a hardware Take sends what the operator sees. */
  pendingRef: MutableRefObject<((cueId: string) => { cue: ShowCue; flush: () => void } | null) | null>;
}

export default function HttpCueEditor({ show, cue, cueNo, takeBlocked, rehearsing, playoutSettings, onSendTest, writeRundown, pendingRef }: Props) {
  const control = httpControlOf(cue);
  const [bridge, setBridge] = useState<{ ready: boolean; detail: string } | null>(null);

  // Asked once per cue opened and per pairing: an unpaired browser asks nothing.
  const { agentUrl, agentToken } = playoutSettings;
  useEffect(() => {
    let live = true;
    void oscBridgeState({ agentUrl, agentToken }, 'http').then((s) => live && setBridge(s));
    return () => {
      live = false;
    };
  }, [cue.id, agentUrl, agentToken]);

  const writeControl = (change: (current: HttpControlV1) => HttpControlV1) =>
    void writeRundown(() => setCueControl(show.id, cue.id, change, 'http'), 'Edit HTTP cue', 'The HTTP cue was not saved');

  const edits = useDeferredEdits((key, text) => {
    if (key === 'label') {
      void writeRundown(() => updateShowCueChecked(show.id, cue.id, { label: text.trim() || 'HTTP cue' }), 'Rename cue', 'The cue name was not saved');
      return;
    }
    if (key === 'url') writeControl((c) => ({ ...c, url: text }));
    else if (key === 'body') writeControl((c) => withBody(c, text));
  });

  // What a press reads: the cue with the boxes' unsaved text over it.
  const onScreen = control ? {
    ...cue,
    label: edits.text('label', cue.label).trim() || cue.label,
    control: withBody({ ...control, url: edits.text('url', control.url) }, edits.text('body', control.body ?? '')),
  } : null;
  const { flush } = edits;
  useEffect(() => {
    pendingRef.current = (cueId) => (onScreen && cueId === onScreen.id ? { cue: onScreen, flush } : null);
  });
  useEffect(() => () => {
    pendingRef.current = null;
  }, [pendingRef]);

  if (!control) return null;

  return (
    <div className="pd-editor" data-testid="http-cue-editor">
      <div className="pd-editor-head">
        <span className="pd-editor-kicker">HTTP{cueNo > 0 ? ` · ${cueNo}` : ''}</span>
        <InfoTip label="How an HTTP cue works" testid="http-help">
          <span className="pd-osc-help">
            <strong>Take</strong> sends one web request to a device. It never goes on air.
            <br /><strong>URL</strong>: the address from the device's API manual, with its IP address and port.
            <br /><strong>Body</strong>: optional, for POST, PUT and PATCH. JSON is sent as JSON.
            <br />NoaCG Bridge sends it and shows the device's answer, for example 200.
          </span>
        </InfoTip>
        <input
          className="pd-cue-title"
          value={edits.text('label', cue.label)}
          onChange={(e) => edits.type('label', e.target.value)}
          onBlur={edits.flush}
          aria-label="Cue name"
          data-testid="cue-label"
        />
        <span className={bridge && !bridge.ready ? 'pd-editor-fate pd-unsent-note' : 'muted pd-editor-fate'} data-testid="http-bridge-status">
          {bridge === null ? 'Checking NoaCG Bridge…' : bridge.detail}
        </span>
      </div>
      {rehearsing && practised === null && <p className="hint" data-testid="http-rehearsal">Graphics play on this page until you publish. HTTP cues send to the device now.</p>}
      {takeBlocked && <p className="pd-unsent-note pd-take-blocked" data-testid="http-take-blocked">{takeBlocked}</p>}

      <div className="pd-band-fields" data-testid="http-fields">
        <label className="pd-field">
          <span>Method</span>
          <select value={control.method} data-testid="http-method" onChange={(e) => {
            const method = e.target.value as HttpMethod;
            writeControl((c) => ({ ...c, method }));
          }}>
            {HTTP_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </label>
        <label className="pd-field">
          <span>URL</span>
          <input
            value={edits.text('url', control.url)}
            onChange={(e) => edits.type('url', e.target.value)}
            onBlur={edits.flush}
            placeholder="http://192.168.1.50/api/go"
            spellCheck={false}
            data-testid="http-url"
          />
        </label>
        {control.method !== 'GET' && (
          <label className="pd-field">
            <span>Body</span>
            <textarea
              value={edits.text('body', control.body ?? '')}
              onChange={(e) => edits.type('body', e.target.value)}
              onBlur={edits.flush}
              placeholder="Optional"
              rows={3}
              spellCheck={false}
              data-testid="http-body"
            />
          </label>
        )}
      </div>

      {onSendTest && <div className="pd-osc-tests">
        <button type="button" data-testid="http-send-test" disabled={!!takeBlocked} onClick={() => { edits.flush(); onSendTest(cue); }}>
          Send test
        </button>
      </div>}
    </div>
  );
}

/** The request with its body set; an empty body is removed, so the record holds none. */
function withBody(c: HttpControlV1, body: string): HttpControlV1 {
  if (body) return { ...c, body };
  const rest = { ...c };
  delete rest.body;
  return rest;
}
