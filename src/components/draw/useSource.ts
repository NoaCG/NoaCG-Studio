import { useCallback, useEffect, useRef, useState } from 'react';

export type SourceKind = 'camera' | 'window';
export interface Source { kind: SourceKind; stream: MediaStream; deviceId?: string }

function whyNot(kind: SourceKind, error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (kind === 'window') {
    // Chrome refuses the picker while another program is in front.
    if (name === 'InvalidStateError') return 'Click this page and share again.';
    if (name !== 'NotAllowedError') return 'This browser cannot share a window.';
    // The computer's own refusal, not the person's: on a Mac it is a setting.
    return /system/i.test((error as DOMException).message)
      ? 'This computer does not let the browser record the screen. On a Mac, allow it in System Settings, Privacy & Security, then open the browser again.'
      : 'No window was shared.';
  }
  if (name === 'NotAllowedError') return 'The camera is not allowed. Allow it for this address.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera was found.';
  return name === 'NotReadableError' ? 'Another program is using the camera.' : 'The camera could not be opened.';
}

const stop = (source: Source | null) => source?.stream.getTracks().forEach((track) => track.stop());

/** The live picture: a camera or a shared window, one at a time (spec R1, R4). A source that is refused
 *  changes nothing but the line that says so. */
export function useSource(say: (line: string) => void) {
  const [source, setSource] = useState<Source | null>(null);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const now = useRef<Source | null>(null);
  const alive = useRef(true);
  /** The last source asked for: one that opens after something newer was chosen is stopped, not shown. */
  const asked = useRef(0);

  const change = useCallback((next: Source | null) => {
    if (now.current !== next) stop(now.current);
    now.current = next;
    setSource(next);
  }, []);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stop(now.current);
      now.current = null;
    };
  }, []);

  const open = useCallback(async (kind: SourceKind, deviceId?: string) => {
    const mine = ++asked.current;
    try {
      const size = { width: { ideal: 3840 }, height: { ideal: 2160 } };
      const stream = kind === 'camera'
        ? await navigator.mediaDevices.getUserMedia({ video: { ...size, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) } })
        : await navigator.mediaDevices.getDisplayMedia({
          // The browser's list opens on windows, not on its own tabs, and leaves this page out.
          video: { ...size, cursor: 'never', displaySurface: 'window' } as MediaTrackConstraints,
          selfBrowserSurface: 'exclude',
        } as DisplayMediaStreamOptions);
      const next: Source = { kind, stream, deviceId: stream.getVideoTracks()[0]?.getSettings().deviceId };
      if (!alive.current || asked.current !== mine) return stop(next);
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        if (now.current !== next) return;
        change(null);
        say(kind === 'camera' ? 'The camera stopped.' : 'The window is no longer shared.');
      });
      change(next);
      say('');
      if (kind === 'camera') setCameras((await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput'));
    } catch (error) {
      if (alive.current && asked.current === mine) say(whyNot(kind, error));
    }
  }, [say, change]);

  return {
    source,
    cameras,
    open,
    end: useCallback(() => change(null), [change]),
    /** A picture was chosen: a source still waiting for permission no longer replaces it. */
    forget: useCallback(() => { asked.current += 1; }, []),
  };
}
