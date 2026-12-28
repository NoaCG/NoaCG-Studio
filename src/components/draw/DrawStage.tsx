import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { addStroke, grips, markAt, markLines, moved, pulled, strokeLength, WIDTH, type Grip, type Mark, type Point, type Tool } from './marks';

export function MarkShapes({ marks }: { marks: Mark[] }) {
  return (
    <>
      {marks.flatMap(markLines).map((line, i) => (
        <path key={i} d={line.d} fill={line.fill ? line.color : 'none'} stroke={line.fill ? 'none' : line.color} strokeWidth={line.width} strokeLinejoin="round" strokeLinecap={line.round ? 'round' : 'butt'} />
      ))}
    </>
  );
}

/** A part of the picture, as shares of its width and height. */
export interface Trim { x: number; y: number; w: number; h: number }

interface Props {
  /** The picture's height when it is 1920 wide. */
  height: number;
  marks: Mark[];
  chosen: number;
  tool: Tool;
  color: string;
  /** What a drag does: draw on a frozen picture, mark the part to keep, or nothing. */
  use: 'draw' | 'trim' | 'none';
  trim: Trim | null;
  onStroke: (raw: Point[]) => void;
  onChoose: (index: number) => void;
  onChange: (index: number, mark: Mark) => void;
  onTrim: (trim: Trim) => void;
  children: ReactNode;
}

interface Drag { grip: Grip | 'all'; from: Point; mark: Mark; now: Mark | null }

/** The picture and what a hand does on it. One pointer at a time: a second finger or a palm is ignored. */
export function DrawStage(p: Props) {
  const room = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const pointer = useRef<number | null>(null);
  const raw = useRef<Point[]>([]);
  const [wet, setWet] = useState<Point[] | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = room.current;
    if (!el) return;
    const fit = () => {
      const w = Math.floor(Math.min(el.clientWidth, (el.clientHeight * WIDTH) / p.height));
      setSize({ w, h: Math.floor((w * p.height) / WIDTH) });
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, [p.height]);

  const perPixel = () => WIDTH / (svg.current?.getBoundingClientRect().width || WIDTH);
  const at = (e: { clientX: number; clientY: number }): Point => {
    const b = svg.current!.getBoundingClientRect();
    return [((e.clientX - b.left) * WIDTH) / b.width, ((e.clientY - b.top) * WIDTH) / b.width];
  };

  const down = (e: ReactPointerEvent) => {
    if (p.use === 'none' || pointer.current !== null || e.button !== 0) return;
    e.preventDefault();
    // A press on the picture takes the keyboard back from a button, so Space freezes again.
    (document.activeElement as HTMLElement | null)?.blur();
    pointer.current = e.pointerId;
    svg.current?.setPointerCapture(e.pointerId);
    const q = at(e);
    const mark = p.use === 'draw' ? p.marks[p.chosen] : undefined;
    if (mark) {
      const reach = 26 * perPixel();
      const near = grips(mark)
        .map((g) => ({ grip: g.grip, d: Math.hypot(g.at[0] - q[0], g.at[1] - q[1]) }))
        .sort((a, b) => a.d - b.d)[0];
      if (near && near.d < reach) return setDrag({ grip: near.grip, from: q, mark, now: null });
      if (markAt(p.marks, q, reach) === p.chosen) return setDrag({ grip: 'all', from: q, mark, now: null });
    }
    raw.current = [q];
    setWet(raw.current);
  };

  const move = (e: ReactPointerEvent) => {
    if (e.pointerId !== pointer.current) return;
    if (drag) {
      const q = at(e);
      const dx = q[0] - drag.from[0];
      const dy = q[1] - drag.from[1];
      if (!drag.now && Math.hypot(dx, dy) < 4 * perPixel()) return;
      return setDrag({ ...drag, now: drag.grip === 'all' ? moved(drag.mark, dx, dy) : pulled(drag.mark, drag.grip, dx, dy) });
    }
    const steps = e.nativeEvent.getCoalescedEvents?.() ?? [];
    raw.current = [...raw.current, ...(steps.length ? steps : [e]).map(at)];
    setWet(raw.current);
  };

  const done = (e: ReactPointerEvent, cancelled: boolean) => {
    if (e.pointerId !== pointer.current) return;
    pointer.current = null;
    if (drag) {
      if (!cancelled && drag.now) p.onChange(p.chosen, drag.now);
      return setDrag(null);
    }
    const stroke = raw.current;
    raw.current = [];
    setWet(null);
    if (cancelled || !stroke.length) return;
    const small = strokeLength(stroke) < 9 * perPixel();
    if (p.use === 'trim') {
      const part = trimOf(stroke, p.height);
      if (part.w > 0.05 && part.h > 0.05) p.onTrim(part);
    } else if (small) {
      const hit = markAt(p.marks, stroke[0], 24 * perPixel());
      p.onChoose(hit === p.chosen ? -1 : hit);
    } else p.onStroke(stroke);
  };

  const shown = drag?.now ? p.marks.map((m, i) => (i === p.chosen ? drag.now! : m)) : p.marks;
  const chosen = p.use === 'draw' ? shown[p.chosen] : undefined;
  const wetMarks = wet && wet.length > 1 && p.use === 'draw' ? addStroke([], wet, p.tool === 'tidy' ? 'free' : p.tool, p.color, false) : [];
  const keep = p.use === 'trim' && wet && wet.length > 1 ? trimOf(wet, p.height) : p.trim;
  const thin = 2 * (size.w ? WIDTH / size.w : 1);

  return (
    <div className="draw-room" ref={room}>
      <div className="draw-stage" style={{ width: size.w, height: size.h }}>
        {p.children}
        <svg
          ref={svg}
          data-testid="draw-stage"
          className={p.use === 'none' ? undefined : 'draw-live-pen'}
          viewBox={`0 0 ${WIDTH} ${p.height}`}
          role="img"
          aria-label="Picture to draw on"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={(e) => done(e, false)}
          onPointerCancel={(e) => done(e, true)}
        >
          <MarkShapes marks={[...shown, ...wetMarks]} />
          {chosen && grips(chosen).map((g) => <circle key={g.grip} className="draw-grip" cx={g.at[0]} cy={g.at[1]} r={3.5 * thin} strokeWidth={thin} />)}
          {chosen?.kind === 'free' && <path className="draw-chosen" d={markLines(chosen)[0].d} strokeWidth={thin} />}
          {keep && (
            <path
              className="draw-trim"
              fillRule="evenodd"
              d={`M0 0H${WIDTH}V${p.height}H0ZM${keep.x * WIDTH} ${keep.y * p.height}h${keep.w * WIDTH}v${keep.h * p.height}h${-keep.w * WIDTH}Z`}
            />
          )}
        </svg>
      </div>
    </div>
  );
}

/** The box between the first and the last point of a drag, inside the picture. */
function trimOf(stroke: Point[], height: number): Trim {
  const share = (n: number, whole: number) => Math.min(1, Math.max(0, n / whole));
  const a = stroke[0];
  const z = stroke[stroke.length - 1];
  const x = [share(a[0], WIDTH), share(z[0], WIDTH)].sort((m, n) => m - n);
  const y = [share(a[1], height), share(z[1], height)].sort((m, n) => m - n);
  return { x: x[0], y: y[0], w: x[1] - x[0], h: y[1] - y[0] };
}
