// The few lines the preview adds to the graphic's page as it SERVES it. The file on disk is never
// touched, and nothing here reaches a saved or exported graphic.
//
// The preview page and the graphic are two origins on purpose (./server.ts), so the page cannot
// reach into the frame. While a person drags a control, the page sends the value here and this
// applies it to the playing graphic; the file is written when the control is let go.

/** Runs in the graphic's frame. Sent as its own source text, so it uses nothing from outside. */
function frameClient(pageOrigin: string): void {
  window.addEventListener('message', (event) => {
    // Only the page that frames this, never another window or the graphic's own scripts.
    if (event.origin !== pageOrigin || event.source !== window.parent) return;
    const message = event.data as { noacgPreview?: number; vars?: Record<string, string>; speed?: number } | null;
    if (!message || message.noacgPreview !== 1) return;
    for (const [name, value] of Object.entries(message.vars ?? {})) document.documentElement.style.setProperty(`--${name}`, String(value));
    // The runtime reads the speed each time it builds a timeline, so the next Take uses it.
    const anim = (window as unknown as { NOACG_ANIM?: { speed?: number } }).NOACG_ANIM;
    if (typeof message.speed === 'number' && anim) anim.speed = message.speed;
  });
}

/** The graphic's HTML with the preview's script added at its end. */
export function withFrameClient(html: string, pageOrigin: string): string {
  const script = `<script>(${frameClient.toString()})(${JSON.stringify(pageOrigin)});</script>`;
  const end = html.toLowerCase().lastIndexOf('</body>');
  return end < 0 ? `${html}\n${script}\n` : `${html.slice(0, end)}${script}\n${html.slice(end)}`;
}
