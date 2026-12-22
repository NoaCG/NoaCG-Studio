import React, { useEffect, useState, useRef } from 'react';
import { renderGraphic, selectedElement, createGraphic } from './runtime';
import { postPreviewCmd } from '../src/preview/previewProtocol';
import { hasSteps } from '../src/control/controlModel';
import { catalog, describeMotion } from './changes';
import { Tool, Icon } from './Icons';

export function Frame({ template: t, onPick, transport, data: sample }) {
  const wrap = useRef(),
    frame = useRef(),
    [scale, resize] = useState(1),
    [rendered, html] = useState(null),
    [err, error] = useState('');
  // Never leave an earlier revision selectable while its replacement is
  // loading, or after a render failure.
  const doc = rendered?.template === t && rendered.pick === !!onPick ? rendered.src : null;
  const { width: w, height: h } = t.resolution;
  useEffect(() => {
    let stale = false;
    error('');
    renderGraphic(t, !!onPick).then(
      (src) => {
        if (!stale) html({ template: t, pick: !!onPick, src });
      },
      (e) => {
        if (!stale) error(e.message);
      },
    );
    return () => {
      stale = true;
    };
  }, [t, !!onPick]);
  useEffect(() => {
    const ro = new ResizeObserver(([entry]) => resize(entry.contentRect.width / w));
    ro.observe(wrap.current);
    return () => ro.disconnect();
  }, [w]);
  useEffect(() => {
    const handle = (e) => {
      if (!frame.current?.contentWindow || e.source !== frame.current.contentWindow) return;
      if (e.data?.type === 'spx-preview-error' || e.data?.type === 'spx-preview-cmd-error')
        error(String(e.data.message || ''));
      if (onPick) {
        const item = selectedElement(e, frame.current);
        if (item !== undefined) onPick(item);
      }
    };
    window.addEventListener('message', handle);
    return () => window.removeEventListener('message', handle);
  }, [onPick]);
  const send = (cmd) => {
    if (!frame.current?.contentWindow) return;
    const data = JSON.stringify(sample ?? Object.fromEntries(t.fields.map((f) => [f.field, f.value])));
    postPreviewCmd(frame.current.contentWindow, cmd === 'play' ? { cmd, data } : { cmd });
  };
  if (transport) transport.current = send;
  return (
    <div ref={wrap} className={'screen ' + (onPick ? 'editable' : '')} style={{ aspectRatio: w + '/' + h }}>
      {doc && (
        <iframe
          sandbox="allow-scripts"
          ref={frame}
          title={t.name + ' preview'}
          srcDoc={doc}
          width={w}
          height={h}
          style={{ transform: 'scale(' + scale + ')' }}
          onLoad={() => send('play')}
        />
      )}
      {err && <div className="screenError">{err}</div>}
    </div>
  );
}
export const featured = [
  'lower-third',
  'scoreboard',
  'countdown',
  'quiz-board',
  'title-card',
  'process-steps',
  'ticker',
  'holding-screen',
];
export function Samples({ onPick, filter, full = false }) {
  const [results, set] = useState({}),
    [n, show] = useState(8);
  useEffect(() => show(8), [filter]);
  const arr = full
    ? catalog.filter((t) =>
        (t.label + ' ' + t.id + ' ' + t.description).toLowerCase().includes(filter?.toLowerCase() || ''),
      )
    : featured.slice(0, 4).map((id) => catalog.find((t) => t.id === id));
  const ids = arr.slice(0, n);
  useEffect(() => {
    let active = true;
    for (const t of ids) {
      if (!results[t.id])
        createGraphic(t.id, t.label).then(
          (g) => {
            if (active) set((prev) => ({ ...prev, [t.id]: g }));
          },
          () => {},
        );
    }
    return () => {
      active = false;
    };
  }, [filter, n]);
  return (
    <div className={'samples ' + (full ? 'all' : '')}>
      {ids.map((t) => (
        <button key={t.id} onClick={() => onPick(t.id)} aria-label={t.label} className="sample">
          {results[t.id] ? <Frame template={results[t.id]} /> : <div className="screen" />}
          <span>
            {t.label}
            <Icon id="add" size={14} />
          </span>
        </button>
      ))}
      {!ids.length && <p>No matching designs</p>}
      {arr.length > n && (
        <button className="secondary" onClick={() => show(n + 8)}>
          Show more
        </button>
      )}
    </div>
  );
}
function useSpace() {
  const [pressed, hold] = useState(false);
  useEffect(() => {
    const down = (e) => {
      if (
        e.code === 'Space' &&
        !e.target.closest('input,textarea,select,button,[contenteditable=true]') &&
        !document.querySelector('[aria-modal=true]')
      ) {
        hold(true);
        e.preventDefault();
      }
    };
    const up = () => hold(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', up);
    };
  }, []);
  return pressed;
}
export function Canvas({ project, selected, select, focus, open, onPick, edit, canEdit }) {
  const { graphics } = project,
    active = graphics.find((g) => g.id === focus),
    idx = graphics.indexOf(active);
  const [zoom, setZoom] = useState(1),
    [pan, setPan] = useState([0, 0]),
    [width, W] = useState(800),
    [height, H] = useState(450);
  const board = useRef(),
    transport = useRef(),
    drag = useRef(),
    space = useSpace();
  function fit() {
    setPan([0, 0]);
    setZoom(1);
    if (board.current) board.current.scrollTop = 0;
  }
  useEffect(() => {
    fit();
  }, [focus, graphics.length]);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => {
      W(e.contentRect.width);
      H(e.contentRect.height);
    });
    ro.observe(board.current);
    return () => ro.disconnect();
  }, []);
  const jump = (dir) => open(graphics[(idx + dir + graphics.length) % graphics.length].id);
  useEffect(() => {
    const key = (e) => {
      if (
        !active ||
        e.target.closest('input,textarea,select,[contenteditable=true]') ||
        document.querySelector('[aria-modal=true]')
      )
        return;
      if (e.key === 'ArrowRight') jump(1);
      if (e.key === 'ArrowLeft') jump(-1);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  const cols = active
    ? 1
    : Math.min(graphics.length, width < 540 ? 1 : width / height > 1.56 && graphics.length > 4 ? 3 : 2);
  const rows = active ? 1 : Math.ceil(graphics.length / cols);
  const w = active
    ? Math.min(width - 32, ((height - 15) * 16) / 9)
    : Math.min((width - 28 - 22 * (cols - 1)) / cols, Math.max(260, (((height - 34) / rows - 43) * 16) / 9));
  const fieldView = active ? [active] : graphics;
  return (
    <>
      <div className="canvasBar flex">
        {active && <Tool icon="grid" title="All graphics" onClick={() => open(null)} />}
        <select
          aria-label="View graphic"
          value={active?.id || ''}
          onChange={(e) => open(e.target.value || null)}
        >
          <option value="">All graphics ({graphics.length})</option>
          {graphics.map((g) => (
            <option key={g.id} value={g.id}>
              {g.template.name}
            </option>
          ))}
        </select>
        {active && graphics.length > 1 && (
          <>
            <Tool icon="back" title="Previous graphic" onClick={() => jump(-1)} />
            <small>
              {idx + 1} / {graphics.length}
            </small>
            <Tool icon="forward" title="Next graphic" onClick={() => jump(1)} />
          </>
        )}
        <span className="spacer" />
        <Tool icon="minus" title="Zoom out" onClick={() => setZoom(Math.max(0.45, zoom - 0.15))} />
        <button onClick={fit}>{Math.round(zoom * 100)}%</button>
        <Tool icon="add" title="Zoom in" onClick={() => setZoom(Math.min(zoom + 0.15, 3))} />
        <Tool icon="fit" title="Fit" onClick={fit} />
      </div>
      <div
        ref={board}
        className={'board ' + (space ? 'panning' : '')}
        onPointerDown={(e) => {
          if (space || e.button === 1) {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = [e.clientX - pan[0], e.clientY - pan[1]];
          } else if (e.target === board.current) select(active ? [active.id] : []);
        }}
        onPointerMove={(e) => {
          if (drag.current) setPan([e.clientX - drag.current[0], e.clientY - drag.current[1]]);
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      >
        <div
          className="tiles"
          style={{
            gridTemplateColumns: 'repeat(' + cols + ', ' + Math.max(100, w) + 'px)',
            transform: 'translate(' + pan[0] + 'px,' + pan[1] + 'px) scale(' + zoom + ')',
          }}
        >
          {fieldView.map((g) => {
            const chosen = selected.includes(g.id);
            const frame = (
              <Frame
                template={g.template}
                transport={active ? transport : null}
                onPick={active ? (item) => onPick(item ? { ...item, graphicId: g.id } : null) : null}
              />
            );
            if (active) return <div key={g.id}>{frame}</div>;
            return (
              <div key={g.id} className={'tile ' + (chosen ? 'chosen' : '')}>
                <div className="flex">
                  <span className="clip">{g.template.name}</span>
                  <span className="spacer" />
                  <Tool title={'Open ' + g.template.name} icon="fit" onClick={() => open(g.id)} />
                </div>
                <button
                  className="tileArt"
                  aria-label={'Select ' + g.template.name}
                  onDoubleClick={() => open(g.id)}
                  onClick={(e) => {
                    if (!space)
                      select(
                        e.shiftKey || e.ctrlKey || e.metaKey
                          ? chosen
                            ? selected.filter((x) => x !== g.id)
                            : [...selected, g.id]
                          : [g.id],
                      );
                  }}
                >
                  {frame}
                </button>
              </div>
            );
          })}
        </div>
      </div>
      <div className="canvasFoot flex">
        {active ? (
          <>
            <button onClick={() => transport.current?.('play')}>
              <Icon id="play" /> In
            </button>
            {hasSteps(active.template.js) && (
              <button onClick={() => transport.current?.('next')}>
                <Icon id="next" /> Next
              </button>
            )}
            <button onClick={() => transport.current?.('stop')}>
              <Icon id="stop" /> Out
            </button>
            <small>{describeMotion(active.template)}</small>
            <button className="secondary" onClick={edit} disabled={!canEdit}>
              <Icon id="edit" /> Adjust
            </button>
          </>
        ) : selected.length === 1 ? (
          <button className="secondary" onClick={() => open(selected[0])}>
            Open selection <Icon id="forward" />
          </button>
        ) : (
          <small>
            {selected.length
              ? selected.length + ' selected'
              : 'Double-click to open · Shift-click to group · Space + drag to pan'}
          </small>
        )}
      </div>
    </>
  );
}
