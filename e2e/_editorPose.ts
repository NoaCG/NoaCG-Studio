import { expect, type Page } from '@playwright/test';
import { evaluateInPage } from './_evaluate';

/** Wait until the editor's preview shows the playhead's current pose and the canvas has drawn it.
 *
 *  A scrub never marks the canvas pending, and its data-pose-time is the last answer it drew. A
 *  playhead that leaves a time and comes back to it matches that old answer while the preview is
 *  still at a time in between, so comparing the two is not enough. The preview's own receipt is: it
 *  is ready only once the frame has answered the latest request, for the session's current view. */
export async function posed(page: Page) {
  await expect.poll(() => evaluateInPage(page, async () => {
    const controller = (await __noacgImport('/src/components/editorFoundation/Canvas.tsx')).foundationDiagnostics();
    const session = (await __noacgImport('/src/components/editorFoundation/documentAdapter.ts')).activeEditorSession();
    const view = session.port.view(), canvas = document.querySelector('[data-testid="foundation-canvas"]');
    const time = Number(canvas?.getAttribute('data-pose-time')), cue = canvas?.getAttribute('data-pose-cue');
    const receipt = controller?.receipt(session.version(), view).state;
    return receipt === 'ready' && Math.abs(time - view.time) < 1e-5 && cue === String(view.cue ?? 'arriving')
      ? 'ready' : `${receipt}, drawn ${time} (${cue}), view ${view.time} (${view.cue ?? 'arriving'})`;
  })).toBe('ready');
}
