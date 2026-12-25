// THE START CHECK OF A PRACTICE PAGE (docs/work-specs/practice-run/spec.md Q3). app.html's first script
// gives such a page a content policy that refuses every plain http and ws address but its own, which
// is how equipment and NoaCG Bridge are reached. Before anything of the production is drawn, the page
// and one sandboxed frame made like a graphic's each ask a local port for a file and a picture, and
// must see the browser refuse both BY THAT POLICY. A port that merely does not answer proves nothing.
//
// The proof is an object only this module can make. The pretend Bridge asks for it, so a page whose
// check failed, and an ordinary page, get no pretend answer.

import { practised } from '../model/practicePage.ts';

const proven = Symbol('practice');
export interface PracticeProof { readonly [proven]: true }

let proof: PracticeProof | null = null;

/** The proof of this page's check; null before it, after a failed one, and on every ordinary page. */
export const practiceProof = (): PracticeProof | null => proof;

/** Longer than a busy computer needs, and shorter than app.html waits before it says the app is stuck. */
const CHECK_MS = 6_000;

/** Two ports nothing listens on, one for each kind of request, so the refusal says which it was. */
export const PROBE_FILE = 'http://127.0.0.1:65533/';
export const PROBE_PICTURE = 'http://127.0.0.1:65534/';

/** The check itself, as text because the frame's half cannot share this page's functions. `report`
 *  is called with true once the policy has refused both, and with false when either got out. */
export const PROBE = `
  var refused = {};
  document.addEventListener('securitypolicyviolation', function (e) {
    var to = String(e.blockedURI);
    if (to.indexOf('${PROBE_FILE.slice(0, -1)}') === 0) refused.file = true;
    if (to.indexOf('${PROBE_PICTURE.slice(0, -1)}') === 0) refused.picture = true;
    if (refused.file && refused.picture) report(true);
  });
  fetch('${PROBE_FILE}', { mode: 'no-cors' }).then(function () { report(false); }, function () {});
  var picture = new Image();
  picture.onload = function () { report(false); };
  picture.src = '${PROBE_PICTURE}';`;

function pageRefuses(): Promise<boolean> {
  return new Promise((resolve) => {
    // Run as text for the same reason app/e2eModules.ts is: one wording for the page and the frame.
    new Function('report', PROBE)(resolve);
  });
}

function frameRefuses(): Promise<boolean> {
  return new Promise((resolve) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.style.display = 'none';
    const heard = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow || typeof e.data !== 'boolean') return;
      window.removeEventListener('message', heard);
      frame.remove();
      resolve(e.data);
    };
    window.addEventListener('message', heard);
    frame.srcdoc = `<script>var report = function (ok) { parent.postMessage(ok, '*'); };${PROBE}</script>`;
    document.body.append(frame);
  });
}

export interface SealIo {
  page: () => Promise<boolean>;
  frame: () => Promise<boolean>;
  wait: (ms: number) => Promise<unknown>;
}

/** Whether both refused in time. Anything else, an error included, is no. */
export async function sealHolds(io: SealIo): Promise<boolean> {
  const refused = (ask: () => Promise<boolean>) => Promise.race([ask(), io.wait(CHECK_MS).then(() => false)]).catch(() => false);
  const [page, frame] = await Promise.all([refused(io.page), refused(io.frame)]);
  return page === true && frame === true;
}

/** Check this page once, at its start. True when practice may open. */
export async function provePractice(): Promise<boolean> {
  if (practised === null) return false;
  if (await sealHolds({ page: pageRefuses, frame: frameRefuses, wait: (ms) => new Promise((r) => setTimeout(r, ms)) })) {
    proof = Object.freeze({ [proven]: true as const });
  }
  return proof !== null;
}
