import { useCallback, useEffect, useRef, useState } from 'react';

export type SourceKind = 'camera' | 'window';
export interface Source { kind: SourceKind; stream: MediaStream; deviceId?: string }

function whyNot(kind: SourceKind, error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (kind === 'window') return name === 'NotAllowedError' ? 'No window was shared.' : 'This browser cannot share a window.';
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
    try {
      const size = { width: { ideal: 3840 }, height: { ideal: 2160 } };
      const stream = kind === 'camera'
        ? await navigator.mediaDevices.getUserMedia({ video: { ...size, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) } })
        : await navigator.mediaDevices.getDisplayMedia({ video: { ...size, cursor: 'never' } as MediaTrackConstraints });
      const next: Source = { kind, stream, deviceId: stream.getVideoTracks()[0]?.getSettings().deviceId };
      if (!alive.current) return stop(next);
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        if (now.current !== next) return;
        change(null);
        say(kind === 'camera' ? 'The camera stopped.' : 'The window is no longer shared.');
      });
      change(next);
      say('');
      if (kind === 'camera') setCameras((await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput'));
    } catch (error) {
      if (alive.current) say(whyNot(kind, error));
    }
  }, [say, change]);

  return { source, cameras, open, end: useCallback(() => change(null), [change]) };
}
