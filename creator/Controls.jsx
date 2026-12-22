import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { stepSelection, usePlayoutVerbKeys } from '../src/components/playoutKeys';
import {
  adjustedValue,
  advanceLabel,
  canAdvance,
  continueEvents,
  eventButtons,
  eventLegality,
  fieldDescriptors,
  formatMachineState,
  hasSteps,
  machineStateNames,
  movedKeys,
  overflowNote,
  pressSend,
} from '../src/control/controlModel';
import { clearAllCueBatches, clearCueItems, takeCueItems } from '../src/control/cueItems';
import { graphicSpec } from '../src/control/hostedControl';
import { liveSelection, pickOptions } from '../src/control/liveControls';
import { withLiveCue } from '../src/control/liveCue';
import { capabilityPress, graphicCapabilities, graphicControls } from '../src/control/panelActions';
import { takeBounce } from '../src/control/takeBounce';
import { decideVerb } from '../src/control/verbDispatch';
import { verbView } from '../src/control/verbView';
import {
  diffResolved,
  overlayBoundValues,
  resolveBindings,
  splitBoundWrites,
  withTreeWrites,
} from '../src/model/productionData';
import { replaceDefinitionInHtml } from '../src/model/spxDefinition';
import { createOutputStage, heldLine } from '../src/output/stage';
import { productionData } from './data';
import { prepareGraphic } from './runtime';
import './controls.css';
import { readMatchBoard } from '../src/control/matchBoard';
import { TourDesk } from '../src/components/TourDesk';
import { ProductionBoard } from '../src/components/ProductionBoard';
import { boardFields } from '../src/control/showBoard';
import { projectBoard, boardChanges, stageBoard, projectTour } from './delivery';
import { readUrl, stageTour } from './tour';
import { dashboardUpdates } from '../src/control/dashboardUpdates';
import { tourChanges, tourFields, tourRoles } from '../src/control/tour';
import { MatchBoard } from '../src/components/MatchBoard';

// Only a design change needs new documents. Pinning, grouping and changing a
// connected value must not rewind the clock, clear a score or replay a Take.
function sameDesigns(before, after) {
  return (
    before.length === after.length &&
    before.every((g, index) => {
      const next = after[index],
        a = g.template,
        b = next.template;
      return (
        g.id === next.id &&
        g.layer === next.layer &&
        a.name === b.name &&
        (a.html === b.html ||
          replaceDefinitionInHtml(a.html, a.settings, b.fields) ===
            replaceDefinitionInHtml(b.html, b.settings, b.fields)) &&
        a.css === b.css &&
        a.js === b.js &&
        a.fps === b.fps &&
        a.resolution.width === b.resolution.width &&
        a.resolution.height === b.resolution.height &&
        a.assets.length === b.assets.length &&
        a.assets.every(({ path, data }, i) => path === b.assets[i].path && data === b.assets[i].data)
      );
    })
  );
}

export default function Controls({ project, onChange, readOnly = false }) {
  const { graphics } = project;
  const [designs, setDesigns] = useState(graphics);
  const [loaded, setLoaded] = useState(null);
  const [problem, setProblem] = useState('');
  const source = useMemo(() => {
    try {
      return productionData({ graphics, tables: project.tables });
    } catch (error) {
      return { error: error.message };
    }
  }, [graphics, project.tables]);
  useEffect(() => {
    if (!sameDesigns(designs, graphics)) setDesigns(graphics);
  }, [graphics, designs]);
  useEffect(() => {
    let cancelled = false;
    setProblem('');
    async function prepare() {
      const names = designs.map((g) => g.template.name);
      if (new Set(names).size !== names.length)
        throw Error('Give each graphic a different name to test the show.');
      const specs = await Promise.all(
        designs.map(async ({ template, layer }) =>
          graphicSpec({ name: template.name, layer }, await prepareGraphic(template)),
        ),
      );
      if (!cancelled) setLoaded({ designs, specs });
    }
    prepare().catch((e) => {
      if (!cancelled) setProblem(e.message);
    });
    return () => {
      cancelled = true;
    };
  }, [designs]);
  if (!graphics.length) return <p className="nc-wait">Create a graphic to test its controls here.</p>;
  if (problem || source.error)
    return (
      <p className="nc-wait" role="alert">
        {problem || source.error}
      </p>
    );
  if (loaded?.designs !== designs || !sameDesigns(designs, graphics))
    return <p className="nc-wait">Preparing controls…</p>;
  return (
    <Board
      key={project.id}
      source={source}
      project={project}
      onChange={readOnly ? null : onChange}
      specs={loaded.specs}
    />
  );
}

function mountStage(root, graphics) {
  const stage = createOutputStage(
    root,
    { v: 1, resolution: graphics[0].resolution, graphics, cues: [] },
    {
      fit: () => ({ width: root.clientWidth, height: root.clientHeight }),
    },
  );
  const resize = new ResizeObserver(stage.rescale);
  resize.observe(root);
  return {
    stage,
    destroy: () => {
      resize.disconnect();
      stage.destroy();
    },
  };
}

function Preview({ spec, cue }) {
  const box = useRef(null),
    preview = useRef(null);
  const [error, setError] = useState('');
  const [overflow, setOverflow] = useState([]);
  const [ready, setReady] = useState(false);
  const warning = error || overflowNote(overflow, cue.machine.labels);
  useEffect(() => {
    const monitor = mountStage(box.current, [spec]);
    preview.current = monitor.stage;
    monitor.stage.onLoaded(() => setReady(true));
    monitor.stage.onState((_, state, keys) => setOverflow(keys));
    monitor.stage.onError((name) => setError(monitor.stage.errors.get(name)));
    return monitor.destroy;
  }, [spec]);
  const { id, graphic } = cue;
  const values = JSON.stringify(cue.values);
  useEffect(() => {
    const items = takeCueItems({ id, graphic, values: JSON.parse(values) });
    for (const item of items) preview.current.apply(item.graphic, item.msg);
  }, [spec, id, graphic, values]);
  return (
    <div className="nc-monitor">
      <div>
        <b>Preview</b> <span>{cue.label}</span>
      </div>
      <div ref={box} className="nc-picture" aria-busy={!ready} />
      {warning && <small role="alert">{warning}</small>}
    </div>
  );
}

function readMachine({ fields, js }) {
  const descriptors = fieldDescriptors(fields);
  return {
    board: readMatchBoard(js, fields),
    buttons: eventButtons(js),
    legality: eventLegality(js),
    path: continueEvents(js),
    names: machineStateNames(js),
    descriptors,
    steps: hasSteps(js),
    labels: Object.fromEntries(descriptors.map((f) => [f.key, f.label])),
  };
}

// Manual segment folders install at their first occurrence in the Studio rundown.
function rundown(graphics) {
  const folders = new Map(),
    order = [];
  for (const g of graphics) {
    const segment = g.segment?.trim();
    if (!segment) {
      order.push([g]);
      continue;
    }
    if (!folders.has(segment)) {
      const members = [];
      folders.set(segment, members);
      order.push(members);
    }
    folders.get(segment).push(g);
  }
  return order.flat();
}

function Board({ project, source, onChange, specs }) {
  const { graphics } = project;
  const machines = useMemo(() => graphics.map((g) => readMachine(g.template)), [graphics]);
  const program = useRef(null),
    box = useRef(null);
  const [bounce] = useState(() => takeBounce(Date.now));
  const [messages, setMessages] = useState({});
  const [warning, setWarning] = useState('');
  const [ready, setReady] = useState(false);
  const [live, setLive] = useState({});
  const [aired, setAired] = useState({});
  const [edits, setEdits] = useState({});
  const [selection, select] = useState(graphics[0].id);
  const [segment, setSegment] = useState(null);
  const [list, setList] = useState(false);
  const [dashboard, setDashboard] = useState(true);
  const [editId, setEditId] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const [saving, setSaving] = useState(false);
  const cards = useRef(new Map());
  useEffect(() => {
    const monitor = mountStage(box.current, specs);
    const stage = (program.current = monitor.stage);
    stage.whenLoaded().then(() => {
      if (program.current === stage) setReady(true);
    });
    stage.onState((name, state, keys) => setMessages((old) => ({ ...old, [name]: { state, keys } })));
    stage.onError((name) => setWarning(name + ' · ' + stage.errors.get(name)));
    stage.onHeld(() => setWarning(heldLine(stage.held)));
    // The stage already asks for state after each action. Poll only running
    // graphics, since a timer can change state without a button press.
    return monitor.destroy;
  }, [specs]);
  const active = Object.keys(live);
  useEffect(() => {
    if (!Object.keys(live).length) return;
    const poll = setInterval(() => {
      for (const name of Object.keys(live)) program.current.requestState(name);
    }, 500);
    return () => clearInterval(poll);
  }, [live]);

  // Table edits are staged. Buttons work on a private rehearsal copy, including
  // shared writes to other graphics, never on a contributor's source file.
  const [trial, setTrial] = useState(null);
  const tree = trial && trial.tables === project.tables ? trial.tree : (source.data ?? {});
  const bound = useMemo(() => resolveBindings(tree, source.bindings), [tree, source.bindings]);
  const cues = useMemo(
    () =>
      graphics.map((g, i) => {
        const graphic = g.template.name;
        const initial = Object.fromEntries(
          fieldDescriptors(g.template.fields, { includeHidden: true }).map((f) => [
            f.key,
            String(f.defaultValue ?? ''),
          ]),
        );
        const base = { ...initial, ...g.values };
        const values = { ...base };
        for (const [k, edit] of Object.entries(edits[g.id] ?? {})) {
          if (edit.base === base[k]) values[k] = edit.value;
        }
        return {
          ...g,
          graphic,
          label: graphic,
          machine: machines[i],
          base,
          values: overlayBoundValues(values, bound[graphic]),
        };
      }),
    [graphics, edits, bound, machines],
  );
  const order = useMemo(() => rundown(cues), [cues]);
  const segments = [...new Set(cues.map((g) => g.segment?.trim()).filter(Boolean))];
  const scope = segments.includes(segment) ? segment : null;
  const pins = cues.filter((g) => g.pinned);
  const visible = list
    ? order
    : [...pins, ...cues.filter((g) => !g.pinned && (!scope || scope === g.segment?.trim()))];
  // Fit each card to its own height. Short full-screen cues can stack beside
  // a scoreboard without inheriting its height. Keep keyboard order unchanged.
  useLayoutEffect(() => {
    if (list) return;
    const fit = (card) => card.style.setProperty('--nc-rows', String(Math.ceil((card.offsetHeight + 8) / 5)));
    const resize = new ResizeObserver((entries) => entries.forEach(({ target }) => fit(target)));
    for (const card of cards.current.values()) {
      fit(card);
      resize.observe(card);
    }
    return () => resize.disconnect();
  }, [graphics, scope, list, dashboard]);
  const current = visible.find((c) => c.id === selection) ?? visible[0];
  const viewFor = (target) =>
    verbView({
      spaceMode: 'take',
      published: false,
      cues,
      selectedCue: target,
      selectedGraphic: target.graphic,
      liveCue: live,
      selectedPlayoutLive: false,
      selectedItemKind: null,
      editTarget: 'preview',
      previewCueId: target.id,
      casparOn: false,
      bridgeDown: false,
      takeBlocked: null,
      folder: null,
      clearing: false,
      advances: target.machine.steps && canAdvance(target.template.js, messages[target.graphic]?.state),
      anyUp: !!active.length,
      unnamedUp: () => false,
    });

  const view = viewFor(current);
  const isPending = (cue) =>
    live[cue.graphic] === cue.id &&
    Object.keys(cue.values).some((k) => cue.values[k] !== aired[cue.graphic]?.[k]);

  function stageValues(id, patch) {
    const base = cues.find((c) => c.id === id).base;
    const dirty = Object.fromEntries(
      Object.entries(patch).map(([k, value]) => [k, { base: base[k], value }]),
    );
    setEdits((old) => ({ ...old, [id]: { ...old[id], ...dirty } }));
  }
  function send(items) {
    for (const { graphic, msg } of items) {
      program.current.apply(graphic, msg);
      if (msg.t === 'cue') setLive((old) => withLiveCue(old, graphic, msg.cue));
      const patch = msg.t === 'update' ? msg.data : msg.t === 'event' ? msg.payload : null;
      if (patch)
        setAired((old) => ({
          ...old,
          [graphic]: { ...old[graphic], ...patch },
        }));
    }
  }
  function press(key, how = { repeat: false, pointer: true }, target = current) {
    if (
      ![
        'take',
        'retake',
        'update',
        'out',
        'next',
        'select-prev',
        'select-next',
        'take-cue',
        'all-out',
      ].includes(key)
    )
      return;
    const decision = decideVerb(key, how, {
      ...viewFor(target),
      cues,
      items: [],
      folderId: null,
      onAirNow: (c) => live[c.graphic] === c.id,
      stepBlocked: () => null,
      justTook: bounce.justTook,
    });
    switch (decision.do) {
      case 'walk': {
        const c = stepSelection(visible, current.id, decision.step);
        if (c) {
          select(c.id);
          cards.current.get(c.id)?.scrollIntoView({ block: 'nearest' });
        }
        break;
      }
      case 'take':
        select(decision.cue.id);
        send(takeCueItems(decision.cue));
        bounce.took(decision.cue.id);
        break;
      case 'take-off':
        if (!bounce.justTook(decision.cue.id)) send(clearCueItems(decision.cue.graphic));
        break;
      case 'out-and-stage':
      case 'out':
        send(clearCueItems(target.graphic));
        break;
      case 'update':
        send([
          {
            graphic: target.graphic,
            msg: { t: 'update', data: target.values },
          },
        ]);
        break;
      case 'next':
        send([{ graphic: target.graphic, msg: { t: 'next' } }]);
        break;
      case 'all-out':
        send(clearAllCueBatches(active).flat());
        break;
    }
  }
  usePlayoutVerbKeys(press);

  function invoke(cue, cap, args) {
    if (!cap.allowed || !cap.invocable || live[cue.graphic] !== cue.id) return;
    const { machine, graphic, values } = cue;
    const action = capabilityPress({ cap, args }, machine.buttons, (b) =>
      pickOptions(b, machine.descriptors, machine.path, machine.buttons),
    );
    if (!action || action.foreign) return;
    const paths = source.bindings?.[graphic] ?? {};
    const onScreen = aired[graphic] ?? {};
    const moved = new Set(action.event ? movedKeys(action.event) : [action.step]);
    const value = (key) =>
      paths[key] ? bound[graphic]?.[key] : moved.has(key) ? onScreen[key] : values[key];
    const patch = action.event
      ? pressSend(action.event, paths, value)
      : splitBoundWrites(
          { [action.step]: adjustedValue(value(action.step), action.delta) },
          paths,
          () => 'adjust',
        );
    if (patch.tree.length) {
      const next = withTreeWrites(tree, patch.tree);
      const changes = diffResolved(bound, resolveBindings(next, source.bindings));
      setTrial({ tables: project.tables, tree: next });
      send(
        Object.entries(changes)
          .filter(([g]) => live[g])
          .map(([graphic, data]) => ({ graphic, msg: { t: 'update', data } })),
      );
    }
    if (Object.keys(patch.fields).length) {
      stageValues(cue.id, patch.fields);
      if (!action.event) send([{ graphic, msg: { t: 'update', data: patch.fields } }]);
    }
    if (action.event)
      send([
        {
          graphic,
          msg: {
            t: 'event',
            event: action.event.event,
            payload: patch.payload,
            at: Date.now(),
          },
        },
      ]);
  }
  async function layout(cue, change) {
    if (!onChange || saving) return false;
    setSaving(true);
    try {
      const updated = graphics.map((g) => (g.id === cue.id ? { ...g, ...change } : g));
      return (await onChange({ ...project, graphics: updated })) !== false;
    } finally {
      setSaving(false);
    }
  }
  function chooseScope(next) {
    setList(false);
    setSegment(next);
    if (next) setDashboard(false);
    if (next) select(cues.find((c) => c.segment?.trim() === next).id);
    setEditId(null);
  }
  const dirty = isPending(current);
  const tour = useMemo(() => projectTour(project), [project]);
  const board = useMemo(() => projectBoard(project), [project]);
  const scoreUpdates =
    (tour || board) && dashboard && !list
      ? dashboardUpdates(
          cues
            .filter(
              (c) =>
                (c.tourRole || board?.controls.some((item) => item.graphic === c.graphic)) && isPending(c),
            )
            .map((c) => ({
              graphic: c.graphic,
              id: c.id,
              prepared: c.values,
              shared: board ? boardFields(board, c.graphic) : tourFields(tour, c.tourRole),
            })),
          live,
          aired,
        )
      : [];
  const hasBoard = !!board || !!tour || !!current.machine.board;
  const showBoard = hasBoard && dashboard && !list;
  return (
    <div className="nc-controls">
      <div className={'nc-monitors' + (expanded ? ' nc-expanded' : '')}>
        <Preview key={current.id} spec={specs.find((s) => s.key === current.graphic)} cue={current} />
        <div className="nc-transport">
          <button
            className={view.allowed.out ? 'nc-out' : 'nc-take'}
            title="Space · Toggle selected cue in the test output"
            disabled={view.take.disabled}
            onClick={() => press('take')}
          >
            {view.allowed.out ? 'Out' : 'Take'} <kbd>Space</kbd>
          </button>
          {current.machine.steps && (
            <button title="N · Advance one step" disabled={!view.allowed.next} onClick={() => press('next')}>
              Next <kbd>N</kbd>
            </button>
          )}
          <button
            className={dirty ? 'nc-take' : ''}
            title="U · Send edited fields to the test output"
            disabled={!view.allowed.update}
            onClick={() => press('update')}
          >
            Update <kbd>U</kbd>
          </button>
          <button
            title="R · Replay the entrance"
            disabled={!view.allowed.retake}
            onClick={() => press('retake')}
          >
            Retake <kbd>R</kbd>
          </button>
          <button
            title="Clear every test layer"
            disabled={!view.allOutEnabled}
            onClick={() => press('all-out')}
          >
            All out
          </button>
        </div>
        <div className="nc-monitor">
          <div>
            <b>Test output</b>
            <span>{active.length ? active.join(' · ') : 'Local only'}</span>
            <button
              title={expanded ? 'Show both monitors' : 'Enlarge test output'}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? 'Restore' : 'Expand'}
            </button>
          </div>
          <div className="nc-picture" ref={box} aria-busy={!ready} />
          {warning && <small role="alert">{warning}</small>}
        </div>
      </div>
      {(cues.length > 1 || hasBoard) && (
        <div className="nc-filter">
          {hasBoard && (
            <button
              aria-pressed={showBoard}
              onClick={() => {
                setDashboard(true);
                setSegment(null);
                setList(false);
                setEditId(null);
              }}
            >
              Dashboard
            </button>
          )}
          {cues.length > 1 && (
            <button
              aria-pressed={!list && !scope && !showBoard}
              onClick={() => {
                setDashboard(false);
                chooseScope(null);
              }}
            >
              All graphics
            </button>
          )}
          {segments.map((s) => (
            <button key={s} aria-pressed={!list && scope === s} onClick={() => chooseScope(s)}>
              {s}
            </button>
          ))}
          {showBoard && (
            <button
              aria-expanded={editId === current.id}
              onClick={() => setEditId(editId === current.id ? null : current.id)}
            >
              Fields
            </button>
          )}
          <button
            aria-pressed={list}
            onClick={() => {
              setList(true);
              setEditId(null);
            }}
          >
            Rundown
          </button>
        </div>
      )}
      {showBoard ? (
        <div className="nc-desk">
          {editId === current.id && (
            <Fields
              key={current.id}
              cue={current}
              segments={segments}
              bound={bound[current.graphic]}
              onEdit={(patch) => stageValues(current.id, patch)}
            />
          )}
          {board ? (
            <ProductionBoard
              board={board}
              active={current.graphic}
              live={cues.filter((c) => live[c.graphic] === c.id).map((c) => c.graphic)}
              changed={cues.filter(isPending).map((c) => c.graphic)}
              updateTargets={scoreUpdates.map((item) => item.graphic)}
              onUpdateAll={async () => send(scoreUpdates)}
              readOnly={!onChange}
              onSelect={(graphic) => select(cues.find((c) => c.graphic === graphic).id)}
              onAir={(graphic, action) => {
                const cue = cues.find((c) => c.graphic === graphic);
                if (cue && (live[graphic] === cue.id) === (action === 'out'))
                  press('take-cue', {
                    cue: cue.id,
                    pointer: true,
                    repeat: false,
                  });
              }}
              onStage={async (next) => {
                if (!onChange || (await onChange(stageBoard(project, next))) === false)
                  throw Error('Could not save dashboard changes. Reopen this project.');
                setEdits((old) => {
                  const kept = { ...old };
                  for (const cue of cues)
                    if (old[cue.id]) {
                      const delta = boardChanges(board, next, cue.graphic);
                      kept[cue.id] = Object.fromEntries(
                        Object.entries(old[cue.id]).filter(([key]) => !(key in delta)),
                      );
                    }
                  return kept;
                });
              }}
            />
          ) : tour ? (
            <TourDesk
              state={tour}
              updateTargets={scoreUpdates.map((item) => item.graphic)}
              onUpdateAll={async () => send(scoreUpdates)}
              scope={'creator-' + project.id}
              readUrl={readUrl}
              readOnly={!onChange}
              active={current.tourRole ?? null}
              changed={cues
                .filter(isPending)
                .map((c) => c.tourRole)
                .filter(Boolean)}
              live={tourRoles.filter((role) => !!live[tour.roles[role]])}
              onSelect={(role) => select(cues.find((c) => c.tourRole === role).id)}
              onAir={(role, action) => {
                const cue = cues.find((c) => c.tourRole === role);
                if ((live[cue.graphic] === cue.id) === (action === 'out'))
                  press('take-cue', {
                    cue: cue.id,
                    pointer: true,
                    repeat: false,
                  });
              }}
              onStage={async (next) => {
                const updated = stageTour(project, next);
                if (!onChange || (await onChange(updated)) === false)
                  throw Error('Could not save this scorecard. Reopen the project and try again.');
                setEdits((old) => {
                  const kept = { ...old };
                  for (const cue of cues)
                    if (cue.tourRole && old[cue.id]) {
                      const delta = tourChanges(tour, next, cue.tourRole);
                      kept[cue.id] = Object.fromEntries(
                        Object.entries(old[cue.id]).filter(([key]) => !(key in delta)),
                      );
                    }
                  return kept;
                });
              }}
            />
          ) : (
            <MatchBoard
              key={current.id}
              spec={current.machine.board}
              values={current.values}
              bound={source.bindings?.[current.graphic]}
              follow={view.allowed.out && !dirty}
              onEdit={(patch) => {
                stageValues(current.id, patch);
                if (live[current.graphic] === current.id && !dirty)
                  send([
                    {
                      graphic: current.graphic,
                      msg: {
                        t: 'update',
                        data: { ...current.values, ...patch },
                      },
                    },
                  ]);
              }}
            />
          )}
        </div>
      ) : (
        <div className={'nc-cards' + (list ? ' nc-list' : '')}>
          {visible.map((cue, i) => {
            const selected = current.id === cue.id;
            const up = live[cue.graphic] === cue.id;
            return (
              <article
                key={cue.id}
                data-cue={cue.graphic}
                ref={(el) => {
                  if (el) cards.current.set(cue.id, el);
                  else cards.current.delete(cue.id);
                }}
                className={(selected ? 'nc-selected ' : '') + (up ? 'nc-up' : '')}
              >
                <div className="nc-head">
                  {list && <small>{String(i + 1).padStart(2, '0')}</small>}
                  <button
                    className="nc-pin"
                    disabled={saving || !onChange || (!cue.pinned && pins.length >= 100)}
                    aria-label={(cue.pinned ? 'Unpin ' : 'Pin ') + cue.graphic}
                    title="Pinned graphics stay in every segment"
                    aria-pressed={!!cue.pinned}
                    onClick={() => layout(cue, { pinned: !cue.pinned })}
                  >
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill={cue.pinned ? 'currentColor' : 'none'}
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinejoin="round"
                    >
                      <path d="M7 3h10v2h-1v6l4 4v1H4v-1l4-4V5H7zM12 16v6" />
                    </svg>
                  </button>
                  <button className="nc-name" title={'Preview ' + cue.graphic} onClick={() => select(cue.id)}>
                    <span>{cue.label}</span>
                    {list && cue.segment && <small>{cue.segment}</small>}
                  </button>
                  <button
                    aria-expanded={editId === cue.id}
                    title="Test data and assign segment"
                    onClick={() => {
                      select(cue.id);
                      setEditId(editId === cue.id ? null : cue.id);
                    }}
                  >
                    Fields
                  </button>
                  <button
                    className={up ? 'nc-out' : 'nc-quick'}
                    aria-label={(up ? 'Out ' : 'Take ') + cue.graphic}
                    onClick={() =>
                      press('take-cue', {
                        cue: cue.id,
                        pointer: true,
                        repeat: false,
                      })
                    }
                  >
                    {up ? 'Out' : 'Take'}
                  </button>
                </div>
                {!selected && isPending(cue) && (
                  <button className="nc-pending" onClick={() => press('update', undefined, cue)}>
                    Update edited fields
                  </button>
                )}
                {(!list || selected) && (
                  <Actions
                    cue={cue}
                    live={live}
                    cues={cues}
                    aired={up ? aired[cue.graphic] : null}
                    message={messages[cue.graphic]}
                    advance={
                      !selected && viewFor(cue).allowed.next ? () => press('next', undefined, cue) : null
                    }
                    onPress={(cap, args) => invoke(cue, cap, args)}
                  />
                )}
                {editId === cue.id && (
                  <Fields
                    key={cue.segment}
                    cue={cue}
                    segments={segments}
                    bound={bound[cue.graphic]}
                    onEdit={(patch) => {
                      select(cue.id);
                      stageValues(cue.id, patch);
                    }}
                    onSegment={!saving && onChange && ((segment) => layout(cue, { segment }))}
                  />
                )}
              </article>
            );
          })}
        </div>
      )}
      <small className="nc-foot">
        {board
          ? 'Local test · Dashboard data saves to the project. Individual Fields are temporary.'
          : tour
            ? 'Local test · The scorecard saves to the project. Individual Fields are temporary.'
            : 'Local test · Field changes reset when you leave.'}
        {onChange && ' Pins and segments save to the project.'}
      </small>
    </div>
  );
}

function Actions({ cue, cues, live, aired, message, advance, onPress }) {
  const { graphic, machine, values, template } = cue;
  const state = message?.state;
  const controls = graphicControls({
    graphic,
    machine,
    sel: liveSelection(graphic, cues, live),
    live: live[graphic] ?? null,
    state,
    aired,
    candidate: [],
  });
  const caps = graphicCapabilities(controls);
  const status = aired && formatMachineState(machine.names, state);
  const next = aired && machine.steps && advanceLabel(template.js, state, controls.arranged, machine.names);
  const overflow = aired && overflowNote(message?.keys ?? [], machine.labels);
  if (!caps.length && !machine.steps && !overflow) return null;
  if (!caps.length && !status && !next && !advance && !overflow) return null;
  // A scoring action covers the +1 step of its numeric field. Keep the
  // action and number together so operators see which side they are changing.
  const numbers = caps.filter((cap) => cap.kind === 'step');
  const paired = new Map();
  for (const cap of caps) {
    if (cap.kind !== 'event' || cap.options) continue;
    const action = machine.buttons.find((b) => 'event:' + b.event === cap.id);
    if (!action?.adjust || movedKeys(action).length !== 1) continue;
    const key = movedKeys(action)[0],
      delta = action.adjust[key];
    const number = numbers.find((n) => n.id === 'step:' + key && n.covered?.includes(delta));
    if (number) paired.set(cap.id, number.id);
  }
  function button(cap) {
    const field = cap.id.slice(cap.id.indexOf(':') + 1);
    const shared = {
      'data-capability': cap.id,
      title: [cap.note, cap.section, 'Companion · ' + cap.id].filter(Boolean).join(' · '),
      disabled: !cap.allowed || !cap.invocable,
    };
    if (cap.kind === 'step')
      return (
        <span key={cap.id} className="nc-stepper">
          <small>{cap.label}</small>
          {!cap.covered?.includes(-1) && (
            <button
              {...shared}
              aria-label={'Decrease ' + cap.label}
              onClick={() => onPress(cap, { delta: -1 })}
            >
              −
            </button>
          )}
          <output>{aired?.[field] ?? values[field]}</output>
          {!cap.covered?.includes(1) && (
            <button
              {...shared}
              aria-label={'Increase ' + cap.label}
              onClick={() => onPress(cap, { delta: 1 })}
            >
              +
            </button>
          )}
          {caps.filter((c) => paired.get(c.id) === cap.id).map(button)}
        </span>
      );
    if (cap.options)
      return (
        <span className="nc-options" key={cap.id}>
          <small>{cap.label}</small>
          {cap.options.map((o) => (
            <button
              {...shared}
              key={o.value}
              aria-pressed={cap.active === o.value}
              onClick={() => onPress(cap, { option: o.value })}
            >
              {o.label}
            </button>
          ))}
        </span>
      );
    const showing = controls.showing(field);
    return (
      <button
        key={cap.id}
        {...shared}
        aria-pressed={showing}
        disabled={shared.disabled || showing}
        onClick={() => onPress(cap, {})}
      >
        {cap.label}
      </button>
    );
  }
  return (
    <div className="nc-actions">
      {numbers.length > 0 && <div className="nc-numbers">{numbers.map(button)}</div>}
      {caps.filter((c) => c.kind !== 'step' && !paired.has(c.id)).map(button)}
      {advance && (
        <button onClick={advance} aria-label={'Next ' + graphic}>
          Next
        </button>
      )}
      {(status || next) && <small>{[status, next && 'Next · ' + next].filter(Boolean).join(' → ')}</small>}
      {overflow && <small role="alert">{overflow}</small>}
    </div>
  );
}

function Fields({ cue, segments, bound, onEdit, onSegment }) {
  const [segment, setSegment] = useState(cue.segment || '');
  const listId = React.useId();
  return (
    <div className="nc-fields">
      {cue.machine.descriptors.map((field) => {
        const { key, label, kind } = field;
        const linked = bound?.[key] !== undefined;
        const props = {
          value: cue.values[key] ?? '',
          disabled: linked,
          onChange: (e) => onEdit({ [key]: e.target.value }),
        };
        return (
          <label key={key}>
            <small>
              {label}
              {linked && ' · Table'}
            </small>
            {kind === 'select' ? (
              <select {...props}>
                {field.options?.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            ) : kind === 'lines' ? (
              <textarea rows={3} {...props} />
            ) : kind === 'toggle' ? (
              <select {...props}>
                <option value="1">On</option>
                <option value="0">Off</option>
              </select>
            ) : (
              <input {...props} type={kind === 'number' ? 'number' : 'text'} />
            )}
          </label>
        );
      })}
      <label className="nc-segment">
        <small>Show segment</small>
        <input
          disabled={!onSegment}
          placeholder="None"
          value={segment}
          list={listId}
          maxLength={120}
          onChange={(e) => setSegment(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          onBlur={async () => {
            const next = segment.trim();
            setSegment(next);
            if (next !== (cue.segment || '') && !(await onSegment?.(next))) setSegment(cue.segment || '');
          }}
        />
        <datalist id={listId}>
          {segments.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </datalist>
      </label>
    </div>
  );
}
