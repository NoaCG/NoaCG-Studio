import { useCallback, useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { holdReload } from '../../app/deploySkew';
import { usePageTitle } from '../../app/pageTitle';
import { activatableFocus, typingFocus } from '../spaceKey';
import { DrawStage, MarkShapes, type Trim } from './DrawStage';
import { addStroke, COLORS, HEAD_JOIN_MS, WIDTH, type Mark, type Point, type Tool } from './marks';
import { createDrawEnd, openChannel, PING_MS, windowWords, type DrawEnd, type DrawView, type Picture } from './pictureLink';
import { useSender } from './useSender';
import { useSource } from './useSource';
import './draw.css';

/** How long a press of "Open the picture window" waits for the window to say it is there. */
const OPENED_MS = 8000;
const PICTURE_HASH = '#/draw/picture';
const TOOLS: [Tool, string][] = [['ring', 'Circle'], ['arrow', 'Arrow'], ['free', 'Free line'], ['tidy', 'Tidy my drawing']];

/** The frozen picture: its size on a 1920 wide picture, and its file, made while the hand draws. */
interface Still { height: number; file: Blob | null }

/** The picture as a file, at once: `toBlob` waits for a quiet moment, which on a busy computer took
 *  seconds, and a Take must not wait for it. */
function jpegOf(canvas: HTMLCanvasElement): Blob | null {
  try {
    const body = atob(canvas.toDataURL('image/jpeg', 0.95).split(',')[1] ?? '');
    const bytes = new Uint8Array(body.length);
    // A plain loop: `Uint8Array.from` with a function took half a second for a large picture.
    for (let i = 0; i < body.length; i++) bytes[i] = body.charCodeAt(i);
    return bytes.length ? new Blob([bytes], { type: 'image/jpeg' }) : null;
  } catch {
    return null;
  }
}

const NOTHING: DrawView = { windows: [], held: null, press: 'none' };

/** DRAW ON A PICTURE, `#/draw`, linked from nowhere yet (docs/work-specs/draw-on-picture/spec.md): freeze a
 *  picture, draw on it, and Take it to the picture window. Nothing is saved or sent to a server. */
export default function DrawPage() {
  usePageTitle('Draw');
  const [line, setLine] = useState('');
  const { source, cameras, open, end, forget } = useSource(setLine);
  const { sender, takeOver } = useSender();
  const [live, setLive] = useState(false);
  const [videoSize, setVideoSize] = useState<{ w: number; h: number } | null>(null);
  const [trim, setTrim] = useState<(Trim & { of: string }) | null>(null);
  const [trimming, setTrimming] = useState(false);
  const [still, setStill] = useState<Still | null>(null);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [past, setPast] = useState<Mark[][]>([]);
  const [chosen, setChosen] = useState(-1);
  const [tool, setTool] = useState<Tool>('tidy');
  const [color, setColor] = useState<string>(COLORS[0][1]);
  const lastStroke = useRef(0);
  /** Counts frozen and opened pictures and new sources: the newest one wins, however long an earlier one takes to open. */
  const newest = useRef(0);
  const [loading, setLoading] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  // ── The picture window ──
  const link = useRef<DrawEnd | null>(null);
  const [view, setView] = useState<DrawView>(NOTHING);
  const [opening, setOpening] = useState<'no' | 'waiting' | 'failed'>('no');
  const [was, setWas] = useState(false);
  const senderNow = useRef(sender);
  senderNow.current = sender;
  useEffect(() => {
    const made: DrawEnd = createDrawEnd({ channel: openChannel(), sends: () => senderNow.current === 'yes', changed: () => setView(made.view()) });
    link.current = made;
    const timer = setInterval(made.ping, PING_MS);
    document.addEventListener('visibilitychange', made.ping);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', made.ping);
      made.close();
    };
  }, []);
  const answered = view.windows.length > 0;
  useEffect(() => {
    if (!answered) return;
    setWas(true);
    setOpening('no');
  }, [answered]);
  useEffect(() => {
    if (opening !== 'waiting') return;
    const timer = setTimeout(() => setOpening('failed'), OPENED_MS);
    return () => clearTimeout(timer);
  }, [opening]);
  const openWindow = () => {
    // `noopener`: the window lives on when this page crashes. The browser then says nothing about
    // whether it opened, so only the window's own answer counts.
    window.open(`${window.location.pathname}${PICTURE_HASH}`, '_blank', 'popup,noopener,width=1280,height=720');
    setOpening('waiting');
  };

  // ── The live picture ──
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    el.srcObject = source?.stream ?? null;
    setVideoSize(null);
    setTrimming(false);
    setLive(!!source);
    if (!source) return;
    newest.current += 1;
    setLoading(false);
    void el.play().catch(() => undefined);
  }, [source]);
  const sized = () => {
    const el = video.current;
    if (!el?.videoWidth) return;
    const of = `${el.videoWidth}x${el.videoHeight}`;
    setVideoSize({ w: el.videoWidth, h: el.videoHeight });
    if (trim && source?.kind === 'window' && trim.of !== of) {
      setTrim(null);
      setLine('The shared window changed size, so its trim was removed.');
    }
  };

  const freezeFrom = useCallback((from: CanvasImageSource, x: number, y: number, w: number, h: number) => {
    newest.current += 1;
    setLoading(false);
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return;
    const scale = Math.min(1, 3840 / w, 4320 / h);
    el.width = Math.max(1, Math.round(w * scale));
    el.height = Math.max(1, Math.round(h * scale));
    // A see-through picture lies on black, as it would in the picture window.
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, el.width, el.height);
    ctx.drawImage(from, x, y, w, h, 0, 0, el.width, el.height);
    const file = jpegOf(el);
    setStill({ height: Math.round((WIDTH * el.height) / el.width), file });
    setMarks([]);
    setPast([]);
    setChosen(-1);
    setLive(false);
    setTrimming(false);
    setLine(file ? '' : 'The picture could not be prepared. Freeze it again.');
    lastStroke.current = 0;
  }, []);

  const trimNow = source?.kind === 'window' ? trim : null;
  const canFreeze = live && !!videoSize;
  const freeze = () => {
    const el = video.current;
    if (!canFreeze || !el?.videoWidth) return;
    forget();
    const t = trimNow ?? { x: 0, y: 0, w: 1, h: 1 };
    freezeFrom(el, t.x * el.videoWidth, t.y * el.videoHeight, t.w * el.videoWidth, t.h * el.videoHeight);
  };

  const openFile = async (file: File) => {
    const mine = ++newest.current;
    forget();
    setLoading(true);
    try {
      const picture = await createImageBitmap(file);
      if (newest.current !== mine) return picture.close();
      end();
      freezeFrom(picture, 0, 0, picture.width, picture.height);
      picture.close();
    } catch {
      if (newest.current !== mine) return;
      setLoading(false);
      setLine('That picture could not be opened. Try a JPG or PNG.');
    }
  };

  // ── The marks ──
  const change = (next: Mark[]) => {
    setPast((p) => [...p.slice(-99), marks]);
    setMarks(next);
  };
  const stroke = (raw: Point[]) => {
    const now = performance.now();
    change(addStroke(marks, raw, tool, color, lastStroke.current > 0 && now - lastStroke.current < HEAD_JOIN_MS));
    lastStroke.current = now;
    setChosen(-1);
  };
  const undo = () => {
    if (!past.length) return;
    setMarks(past[past.length - 1]);
    setPast(past.slice(0, -1));
    setChosen(-1);
    lastStroke.current = 0;
  };
  const picked = marks[chosen] as Mark | undefined;
  const changePicked = (next: Mark) => change(marks.map((m, i) => (i === chosen ? next : m)));
  const removePicked = () => {
    change(marks.filter((_, i) => i !== chosen));
    setChosen(-1);
  };
  const ink = (next: string) => {
    setColor(next);
    if (picked && picked.color !== next) changePicked({ ...picked, color: next });
  };

  // ── The keys ──
  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keys.current = (e) => {
    if (typingFocus(e.target)) return;
    if (e.code === 'Space' && !activatableFocus()) {
      e.preventDefault();
      if (!e.repeat) freeze();
    } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undo();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && picked) removePicked();
    else if (e.key === 'Escape') setChosen(-1);
  };
  const paste = useRef<(e: ClipboardEvent) => void>(() => undefined);
  paste.current = (e) => {
    const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
    if (file) void openFile(file);
    else setLine('There is no picture to paste.');
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keys.current(e);
    const onPaste = (e: ClipboardEvent) => paste.current(e);
    window.addEventListener('keydown', onKey);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('paste', onPaste);
    };
  }, []);

  const frozen = useRef(false);
  frozen.current = !!still;
  useEffect(() => holdReload(() => frozen.current), []);

  // ── Take ──
  const drawing = !!still && !live;
  const ready = sender === 'yes' && view.windows.length > 0 && view.windows.every((w) => w.visible);
  // Nor while a new picture opens: a quick press would send the old one.
  const canTake = drawing && !!still.file && ready && !loading;
  const take = () => {
    if (canTake && still.file) link.current?.take(still.file, marks);
  };

  // A mouse press leaves no button focused, so the next Space freezes instead of pressing it again.
  const letGo = (e: ReactMouseEvent) => {
    if (e.detail > 0) (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('button, summary')?.blur();
  };
  /** Take and Marks off change what viewers may see: no key presses them (spec R9). */
  const noKeys = {
    onKeyDown: (e: ReactKeyboardEvent) => { if (e.key === ' ' || e.key === 'Enter') e.preventDefault(); },
    onKeyUp: (e: ReactKeyboardEvent) => { if (e.key === ' ') e.preventDefault(); },
  };

  const height = drawing ? still.height : videoSize ? (WIDTH * videoSize.h) / videoSize.w : 1080;
  return (
    <div className="draw-page" onClick={letGo}>
      <header className="draw-bar">
        <button onClick={() => void open('camera')}>Camera</button>
        {source?.kind === 'camera' && cameras.length > 1 && (
          <select aria-label="Which camera" value={source.deviceId} onChange={(e) => void open('camera', e.target.value)}>
            {cameras.map((c, i) => <option key={c.deviceId} value={c.deviceId}>{c.label || `Camera ${i + 1}`}</option>)}
          </select>
        )}
        <button onClick={() => void open('window')}>Share a window</button>
        <label className="draw-file">
          Open or paste a picture
          <input type="file" accept="image/*" onChange={(e: ChangeEvent<HTMLInputElement>) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            e.target.blur();
            if (file) void openFile(file);
          }} />
        </label>
        <span className="draw-line" role="status">{line}</span>
        {live && source?.kind === 'window' && (trimNow
          ? <button onClick={() => setTrim(null)}>Whole window</button>
          : <button aria-pressed={trimming} className={trimming ? 'active' : undefined} onClick={() => setTrimming(!trimming)}>Trim</button>)}
        {live
          ? <button className="primary" disabled={!canFreeze} onClick={freeze}>Freeze</button>
          : source && <button onClick={() => { setLive(true); setChosen(-1); }}>Back to live</button>}
      </header>

      <DrawStage
        height={height}
        marks={drawing ? marks : []}
        chosen={chosen}
        tool={tool}
        color={color}
        use={drawing ? 'draw' : live && trimming ? 'trim' : 'none'}
        trim={live ? trimNow : null}
        onStroke={stroke}
        onChoose={setChosen}
        onChange={(_, mark) => changePicked(mark)}
        onTrim={(t) => {
          if (videoSize) setTrim({ ...t, of: `${videoSize.w}x${videoSize.h}` });
          setTrimming(false);
        }}
      >
        <video ref={video} muted playsInline hidden={!live} onLoadedMetadata={sized} onResize={sized} />
        <canvas ref={canvas} data-testid="draw-still" hidden={!drawing} />
      </DrawStage>

      <aside className="draw-out">
        <h2>In the picture window</h2>
        <Held held={view.held} empty={answered} />
        {sender === 'no' ? (
          <>
            <p>Another page is drawing.</p>
            <button onClick={takeOver}>Take over here</button>
          </>
        ) : (
          <>
            <button className="primary draw-take" disabled={!canTake} onClick={take} {...noKeys}>Take</button>
            <button disabled={!ready || view.press === 'waiting' || !view.held?.shown} onClick={() => link.current?.marksOff()} {...noKeys}>Marks off</button>
          </>
        )}
        {!answered && <button disabled={opening === 'waiting'} onClick={openWindow}>Open the picture window</button>}
        <div role="status">{windowWords(view, was, opening).map((words) => <p key={words}>{words}</p>)}</div>
        <MixerHelp />
      </aside>

      <footer className="draw-bar">
        {TOOLS.map(([id, name]) => (
          <button key={id} aria-pressed={tool === id} className={tool === id ? 'active' : undefined} onClick={() => { setTool(id); setChosen(-1); }}>{name}</button>
        ))}
        <div className="draw-colors" role="group" aria-label="Color">
          {COLORS.map(([name, value]) => (
            <button key={value} aria-label={name} title={name} aria-pressed={(picked?.color ?? color) === value} onClick={() => ink(value)}><i style={{ background: value }} /></button>
          ))}
        </div>
        <button disabled={!drawing || !past.length} onClick={undo}>Undo</button>
        <button disabled={!drawing || !marks.length} onClick={() => { change([]); setChosen(-1); }}>Clear</button>
        {drawing && picked?.kind === 'arrow' && (
          <>
            <button onClick={() => changePicked({ ...picked, x1: picked.x2, y1: picked.y2, x2: picked.x1, y2: picked.y1 })}>Turn around</button>
            <button onClick={() => changePicked({ ...picked, head: !picked.head })}>{picked.head ? 'No arrowhead' : 'Arrowhead'}</button>
          </>
        )}
        {drawing && picked && <button onClick={removePicked}>Delete</button>}
      </footer>
    </div>
  );
}

/** How a mixer gets the picture window: only what was seen to go wrong (spec AC-7). */
function MixerHelp() {
  const mac = /mac/i.test(navigator.platform);
  return (
    <details className="draw-help">
      <summary>Show it in your mixer</summary>
      <ul>
        {mac && <li>In System Settings, Privacy & Security, Screen & System Audio Recording, allow OBS and this browser. Then quit and open both again.</li>}
        <li>Open the picture window first, then add it in the mixer.{mac ? ' In OBS that is macOS Screen Capture, Window. Press Allow if the Mac asks.' : ' In OBS that is Window Capture, method Automatic.'}</li>
        <li>Always leave a part of it in sight. Full screen on a second screen is safest.</li>
        <li>Turn off the mouse pointer in the source.</li>
        {mac && <li>If a white strip shows at the top in full screen, crop it in the mixer.</li>}
      </ul>
    </details>
  );
}

/** A small copy of what the window says it holds. Never "On air": this page cannot see the mixer. */
function Held({ held, empty }: { held: Picture | null; empty: boolean }) {
  const [still, setStill] = useState<{ url: string; height: number } | null>(null);
  const file = held?.still;
  useEffect(() => {
    if (!file) return setStill(null);
    const url = URL.createObjectURL(file);
    const picture = new Image();
    let gone = false;
    picture.onload = () => { if (!gone) setStill({ url, height: (WIDTH * picture.naturalHeight) / picture.naturalWidth }); };
    picture.src = url;
    return () => {
      gone = true;
      URL.revokeObjectURL(url);
    };
  }, [file]);
  return (
    <>
      <div className="draw-held" data-testid="draw-held">
        {held && still ? (
          <svg viewBox={`0 0 ${WIDTH} ${still.height}`} role="img" aria-label="The picture in the picture window">
            <image href={still.url} width={WIDTH} height={still.height} />
            {held.shown && <MarkShapes marks={held.marks} />}
          </svg>
        ) : empty && !held && <span>Empty</span>}
      </div>
      {held && <time>{new Date(held.at).toLocaleTimeString()}</time>}
    </>
  );
}
