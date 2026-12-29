import { useEffect, useRef } from 'react';
import { holdReload } from '../../app/deploySkew';
import { usePageTitle } from '../../app/pageTitle';
import { paintMarks, WIDTH } from './marks';
import { createPictureEnd, openChannel, type Picture } from './pictureLink';
import './draw.css';

/** No frame for this long: the browser has stopped painting the window. */
const FRAME_LATE_MS = 700;
const HELD_KEY = 'noacg-draw-held';

/** Put the picture up in one step: decoded first, then drawn whole, so no half picture shows. */
async function paintPicture(canvas: HTMLCanvasElement, picture: Picture): Promise<void> {
  const still = await createImageBitmap(picture.still);
  // A small still is drawn larger, so that its marks stay sharp.
  const grow = Math.max(1, Math.min(WIDTH / still.width, 1080 / still.height));
  const width = Math.round(still.width * grow);
  const height = Math.round(still.height * grow);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no canvas');
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  ctx.drawImage(still, 0, 0, width, height);
  if (picture.shown) paintMarks(ctx, picture.marks, width / WIDTH);
  still.close();
}

/** THE PICTURE WINDOW, `#/draw/picture`: the finished picture and nothing else, for a video mixer
 *  to take as a source (docs/work-specs/draw-on-picture/spec.md R7 to R15). App.tsx draws it without
 *  the app's own notices and dialogs. */
export default function PictureWindow() {
  usePageTitle('Picture');
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    // A browser stops the frames of a window that nobody can see. On a Mac it can still call the page
    // visible then, so the frames are what counts (spec R13).
    let lastFrame = performance.now();
    let painting = 0;
    const alive = () => performance.now() - lastFrame < FRAME_LATE_MS;
    const frame = () => {
      const back = !alive();
      lastFrame = performance.now();
      painting = requestAnimationFrame(frame);
      if (back) end.tell();
    };
    const end = createPictureEnd({
      channel: openChannel(),
      win: crypto.randomUUID(),
      paint: async (picture) => {
        if (!canvas.current) throw new Error('closed');
        await paintPicture(canvas.current, picture);
      },
      look: () => ({
        visible: document.visibilityState === 'visible' && alive(),
        full: !!document.fullscreenElement || window.matchMedia('(display-mode: fullscreen)').matches,
      }),
      // The second frame starts after the first one, with the picture in it, was handed over.
      framed: (run) => { requestAnimationFrame(() => requestAnimationFrame(run)); },
      memory: {
        read: () => Number(sessionStorage.getItem(HELD_KEY)) || null,
        write: (n) => sessionStorage.setItem(HELD_KEY, String(n)),
      },
    });
    painting = requestAnimationFrame(frame);
    let screen: WakeLockSentinel | null = null;
    const awake = () => {
      if (document.visibilityState !== 'visible' || (screen && !screen.released)) return;
      navigator.wakeLock?.request('screen').then((lock) => { screen = lock; }, () => undefined);
    };
    const looked = () => { end.tell(); awake(); };
    awake();
    document.addEventListener('visibilitychange', looked);
    document.addEventListener('fullscreenchange', looked);
    window.addEventListener('resize', looked);
    window.addEventListener('pagehide', end.close);
    const release = holdReload(end.holds);
    return () => {
      cancelAnimationFrame(painting);
      document.removeEventListener('visibilitychange', looked);
      document.removeEventListener('fullscreenchange', looked);
      window.removeEventListener('resize', looked);
      window.removeEventListener('pagehide', end.close);
      release();
      void screen?.release();
      end.close();
    };
  }, []);

  const fullScreen = () => {
    void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => undefined);
  };
  return (
    <div className="draw-picture" onDoubleClick={fullScreen}>
      <canvas ref={canvas} data-testid="draw-picture" width={WIDTH} height={1080} />
    </div>
  );
}
