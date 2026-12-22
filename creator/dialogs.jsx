import React, { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { Icon, Tool } from './Icons';
import { Samples } from './frames';
import { FONTS, adjustable, mapped, catalog, motions } from './changes';
import { buildPack, forDelivery, packFileName } from './delivery';
import { exportPackage, validate } from '../src/bridge/bridgeApi';
import { bindable } from './data';
import Data from './Data.jsx';
import Voice from './Voice.jsx';

function saveFile(bytes, name, type) {
  const a = document.createElement('a');
  a.download = name;
  a.href = URL.createObjectURL(new Blob([bytes], { type }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export async function picture(file) {
  const ext = { 'image/png': 'png', 'image/webp': 'webp', 'image/jpeg': 'jpg' }[file?.type];
  if (!ext || file.size > 2e6) throw Error('Use a PNG, JPEG or WebP under 2 MB.');
  const url = await new Promise((ok, fail) => {
    const reader = new FileReader();
    reader.onload = () => ok(reader.result);
    reader.onerror = fail;
    reader.readAsDataURL(file);
  });
  const im = new Image();
  im.src = url;
  await im.decode();
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 32;
  const ctx = c.getContext('2d');
  ctx.drawImage(im, 0, 0, 32, 32);
  const pixels = ctx.getImageData(0, 0, 32, 32).data;
  let accent = '#ffb437',
    best = -1;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const rgb = Array.from(pixels.slice(i, i + 3)),
      rank = Math.max(...rgb) - Math.min(...rgb);
    if (rank > best) {
      best = rank;
      accent = '#' + rgb.map((x) => x.toString(16).padStart(2, '0')).join('');
    }
  }
  return { name: file.name, ext, url, accent };
}

export function Dialog({ title, children, close, wide = false }) {
  const ref = useRef();
  useEffect(() => {
    const d = ref.current;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      aria-modal="true"
      className={wide ? 'wide' : ''}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <section className="dialogBody">
        <div className="flex">
          <h2 className="spacer">{title}</h2>
          <Tool icon="close" title="Close" onClick={close} />
        </div>
        {children}
      </section>
    </dialog>
  );
}

function Agents({ list, provider, choose, refresh, checks, record, templatesOnly, checking }) {
  const [confirm, set] = useState(false);
  const [testing, test] = useState('');
  const pending = useRef();
  useEffect(() => () => pending.current?.abort(), []);
  async function check(id) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    test(id);
    record(id, null);
    try {
      const result = await api('test-agent', { provider: id, consent: true }, controller.signal);
      if (!controller.signal.aborted && result.verified === true) record(id, { ok: true });
    } catch (e) {
      if (!controller.signal.aborted) record(id, { error: e.message });
    } finally {
      pending.current = null;
      test('');
    }
  }
  return (
    <>
      <p>
        Test connection sends one short message using your plan. Chat also shares recent messages and visible
        project data. Paid API use is always opt-in.
      </p>
      {checking && <small role="status">Checking installed agents…</small>}
      {list.map((a) => {
        const ready = ['ready', 'experimental'].includes(a.status);
        const paid = a.id === 'codex-api';
        const chosen = provider === a.id;
        const proof = checks[a.id];
        const blocked = checking || !!testing;
        return (
          <section key={a.id} className="agentRow" data-provider={a.id} aria-label={a.label}>
            <div className="flex providerTitle">
              <strong className="spacer">{a.label}</strong>
              <small role="status" className={proof?.ok ? 'verified' : ''}>
                {testing === a.id
                  ? 'Testing…'
                  : proof?.ok
                    ? 'Tested this session'
                    : proof?.error
                      ? 'Test failed'
                      : !a.installed
                        ? 'Not installed'
                        : a.authenticated
                          ? 'Signed in'
                          : paid && ready
                            ? 'Key configured'
                            : 'Installed'}
              </small>
            </div>
            {(!a.authenticated || !ready || a.id === 'agy') && <p>{a.detail}</p>}
            {a.id === 'codex' && ready && (
              <small>
                Draft tools share selected source, attached images and rendered frames with Codex. You review
                edits before saving.
              </small>
            )}
            <details>
              <summary>
                Setup{a.version ? ' · ' + a.version : ''}
                {['claude', 'agy'].includes(a.id) ? ' · Experimental' : ''}
              </summary>
              <p>{a.setup}</p>
              {a.id === 'codex' && ready && (
                <button
                  className="secondary"
                  disabled={blocked || (chosen && templatesOnly)}
                  onClick={() => choose(a.id, true)}
                >
                  Use template edits only
                </button>
              )}
            </details>
            {proof?.error && (
              <p className="agentError" role="alert">
                {proof.error}
              </p>
            )}
            {ready && (
              <div className="flex agentChoices">
                <button
                  disabled={blocked || (chosen && !(a.id === 'codex' && templatesOnly))}
                  className="secondary"
                  onClick={() => (paid ? set(true) : choose(a.id))}
                >
                  {paid
                    ? chosen
                      ? 'Selected'
                      : 'Review billing'
                    : a.id === 'codex'
                      ? chosen && !templatesOnly
                        ? 'Draft tools enabled'
                        : 'Allow draft tools'
                      : chosen
                        ? 'Selected'
                        : 'Use agent'}
                </button>
                {!paid &&
                  (testing === a.id ? (
                    <button onClick={() => pending.current?.abort()}>Stop test</button>
                  ) : (
                    <button disabled={blocked} className="secondary" onClick={() => check(a.id)}>
                      Test connection
                    </button>
                  ))}
                {paid && confirm && (
                  <button className="primary" disabled={blocked} onClick={() => choose(a.id)}>
                    Use paid API for this session
                  </button>
                )}
              </div>
            )}
          </section>
        );
      })}
      <div className="flex agentChoices">
        <button className="secondary" disabled={checking || !!testing} onClick={() => refresh()}>
          Check again
        </button>
        {provider && (
          <button disabled={!!testing} className="secondary" onClick={() => choose('')}>
            Disconnect agent
          </button>
        )}
      </div>
      <small>
        Check again scans local sign-ins and clears previous tests. A successful reply verifies chat access in
        this tab. Other tools and quota depend on your account.
      </small>
      <small>Creator development build · {__CREATOR_REVISION__}</small>
    </>
  );
}
function ProjectList({ load, create, project }) {
  const [state, set] = useState(null),
    [title, name] = useState(''),
    [error, fail] = useState('');
  useEffect(() => {
    api('list').then(set, (e) => fail(e.message));
  }, []);
  return (
    <>
      <form
        className="flex"
        onSubmit={(e) => {
          e.preventDefault();
          if (title.trim()) create(title);
        }}
      >
        <input
          placeholder="New project name"
          className="spacer"
          aria-label="New project name"
          autoFocus
          maxLength={70}
          value={title}
          onChange={(e) => name(e.target.value)}
        />
        <button className="primary" disabled={!title.trim()}>
          Create project
        </button>
      </form>
      {state?.projects.map((p) => (
        <button key={p.id} disabled={p.broken} className="projectRow" onClick={() => load(p.id)}>
          <Icon id="folder" />
          <b className="spacer clip">{p.title}</b>
          <small>
            {p.count} graphics · v{p.rev}
          </small>
          {p.id === project.id && <Icon id="check" />}
        </button>
      ))}
      <small>
        Local storage
        <br />
        {state?.dir || error}
      </small>
    </>
  );
}
function Templates({ stage }) {
  const [filter, search] = useState(''),
    [id, pick] = useState(''),
    [design, designTo] = useState('');
  const kind = catalog.find((t) => t.id === id);
  if (kind)
    return (
      <>
        <button
          className="secondary"
          onClick={() => {
            pick('');
            designTo('');
          }}
        >
          ← All templates
        </button>
        <h3>{kind.label}</h3>
        <p>{kind.description}</p>
        <label>
          Design
          <select value={design} onChange={(e) => designTo(e.target.value)}>
            <option value="">Use creative setting</option>
            {kind.designs.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <button className="primary" onClick={() => stage([{ create: id, design }], kind.label + ' added')}>
          Add to project
        </button>
      </>
    );
  return (
    <>
      <input
        placeholder={'Search ' + catalog.length + ' graphic types'}
        aria-label="Search templates"
        autoFocus
        value={filter}
        onChange={(e) => search(e.target.value)}
      />
      {!filter && (
        <div className="flex wrap">
          <small>Packages</small>
          <button
            className="secondary"
            onClick={() =>
              stage(
                [{ create: 'disc-golf' }],
                'Disc golf · five graphics and a shared scorecard. Open Controls to select a player or import scores.',
              )
            }
          >
            Disc golf
          </button>
          {[
            ['Tournament', ['scoreboard', 'countdown', 'lower-third', 'winner-card']],
            ['Quiz show', ['title-card', 'quiz-show', 'scoreboard', 'countdown']],
            ['Live event', ['holding-screen', 'lower-third', 'ticker', 'process-steps']],
          ].map(([label, ids]) => (
            <button
              className="secondary"
              key={label}
              onClick={() =>
                stage(
                  ids.map((create, i) => ({
                    create,
                    segment: i === 0 ? 'Opening' : 'Main',
                    pinned: create === 'scoreboard',
                  })),
                  label + ' package',
                )
              }
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <Samples full filter={filter} onPick={pick} />
    </>
  );
}
function Edit({ project, graphic: g, selection, stage, remove }) {
  const { template: t } = g;
  const { font, controls, pos } = adjustable(t);
  const [confirm, ask] = useState(false);
  const [field, set] = useState({ id: g.id });
  const add = (values) => set({ ...field, ...values });
  const allow = bindable(g);
  const text = allow.filter((f) => f.key === selection?.field);
  const patch = (key, id, v) => add({ [key]: { ...field[key], [id]: v } });
  return (
    <>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          stage([field], 'Manual adjustments');
        }}
      >
        {selection && (
          <>
            <small>Selected · {selection.text || selection.selector}</small>
            <div className="flex">
              <label>
                Text color{' '}
                <input
                  type="color"
                  defaultValue="#ffffff"
                  onChange={(e) => patch('selectedStyle', 'color', e.target.value)}
                />
              </label>
              <label>
                Size
                <select defaultValue="" onChange={(e) => patch('selectedStyle', 'scale', e.target.value)}>
                  <option disabled value="">
                    Unchanged
                  </option>
                  {[0.8, 0.9, 1, 1.1, 1.2].map((n) => (
                    <option key={n} value={n}>
                      {Math.round(n * 100)}%
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </>
        )}
        {(text.length ? text : allow).map((f) => {
          const props = {
            defaultValue: f.defaultValue,
            onChange: (e) => patch('values', f.key, e.target.value),
          };
          return (
            <label key={f.key}>
              {f.label}
              {mapped(project, g.id, f.key) ? (
                <small>Linked · edit via Connect data</small>
              ) : f.kind === 'lines' || String(f.defaultValue).includes('\n') ? (
                <textarea rows={4} maxLength={6000} {...props} />
              ) : f.kind === 'select' ? (
                <select {...props}>
                  {f.options?.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : f.kind === 'toggle' ? (
                <select {...props}>
                  <option value="1">On</option>
                  <option value="0">Off</option>
                </select>
              ) : (
                <input
                  type={f.kind === 'number' ? 'number' : 'text'}
                  step="any"
                  {...props}
                  maxLength={6000}
                />
              )}
            </label>
          );
        })}
        <h3>Graphic</h3>
        <label>
          Graphic name
          <input maxLength={66} defaultValue={t.name} onChange={(e) => add({ name: e.target.value })} />
        </label>
        <div className="flex wrap">
          {g.logoPlacement && (
            <label>
              Logo position
              <select defaultValue={g.logoPlacement} onChange={(e) => add({ logoPlacement: e.target.value })}>
                {Object.entries({
                  above: 'Above',
                  below: 'Below',
                  left: 'Left',
                  right: 'Right',
                  corner: 'Inside top right',
                  remove: 'Remove logo',
                }).map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {font && (
            <label>
              Typeface
              <select defaultValue={font} onChange={(e) => add({ font: e.target.value })}>
                {FONTS.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.family}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Motion
            <select defaultValue={g.motion || ''} onChange={(e) => add({ motion: e.target.value })}>
              <option value="" disabled>
                Original
              </option>
              {motions.map((m) => (
                <option key={m} value={m}>
                  {
                    {
                      Static: 'Cut',
                      Essential: 'Fade',
                      Alive: 'Ambient sweep',
                      Cinematic: 'Wipe and sweep',
                    }[m]
                  }
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="flex wrap">
          {controls
            .filter((v) => v.kind === 'color')
            .slice(0, 8)
            .map((v) => (
              <label key={v.name}>
                {v.name}
                <input
                  type="color"
                  defaultValue={v.hex}
                  onChange={(e) => patch('variables', v.name, e.target.value)}
                />
              </label>
            ))}
        </div>
        <div className="flex wrap">
          {pos.map((v) => (
            <label key={v.axis}>
              {v.prop} (px)
              <input
                type="number"
                step="any"
                min={-1080}
                max={1920}
                defaultValue={v.value}
                onChange={(e) => patch('position', v.axis, Number(e.target.value))}
              />
            </label>
          ))}
          <label>
            Layer
            <input
              type="number"
              min={1}
              max={100}
              defaultValue={g.layer}
              onChange={(e) => add({ layer: Number(e.target.value) })}
            />
          </label>
        </div>
        <button className="primary" disabled={Object.keys(field).length === 1}>
          Review changes
        </button>
        <button type="button" className="danger" onClick={() => (confirm ? remove(g) : ask(true))}>
          {confirm ? 'Remove graphic and its table links' : 'Remove graphic'}
        </button>
      </form>
    </>
  );
}
function Brand({ project, save, stage, selected }) {
  const [brand, set] = useState(project.brand || { name: '', accent: '#FCB037', font: 'inter' });
  return (
    <>
      <p>Set a project brand for new graphics. Existing designs stay unchanged until you apply it.</p>
      <label>
        Brand name
        <input
          value={brand.name}
          placeholder="Brand name"
          onChange={(e) => set({ ...brand, name: e.target.value })}
        />
      </label>
      <div className="flex wrap">
        <label>
          Accent · {brand.accent}
          <input
            type="color"
            value={brand.accent}
            onChange={(e) => set({ ...brand, accent: e.target.value })}
          />
        </label>
        <label>
          Typeface
          <select value={brand.font} onChange={(e) => set({ ...brand, font: e.target.value })}>
            {FONTS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.family}
              </option>
            ))}
          </select>
        </label>
      </div>
      <button className="primary" onClick={() => save({ ...project, brand })}>
        Save project brand
      </button>
      {project.graphics.length > 0 && (
        <button
          className="secondary"
          onClick={() =>
            stage(
              project.graphics
                .filter((g) => !selected.length || selected.includes(g.id))
                .map((g) => ({
                  id: g.id,
                  font: brand.font,
                  accent: brand.accent,
                })),
              'Brand preview',
            )
          }
        >
          Preview on {selected.length ? 'selection' : 'all graphics'}
        </button>
      )}
    </>
  );
}
function Deliver({ project }) {
  const [busy, wait] = useState(''),
    [status, report] = useState(''),
    [checks, set] = useState([]);
  async function run(g) {
    wait(g?.id || 'pack');
    report('');
    try {
      if (g) {
        report('Checking the exported HTML and OGraf files…');
        const bytes = await exportPackage(forDelivery(g.template));
        const zip = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onerror = () => reject(reader.error);
          reader.onload = () => resolve(reader.result.split(',')[1]);
          reader.readAsDataURL(new Blob([bytes]));
        });
        const check = await api('verify-export', { zip });
        if (!check.ok) throw Error('Download paused. Your draft is unchanged. ' + check.error);
        saveFile(bytes, g.template.name + '.zip', 'application/zip');
      } else {
        const pack = await buildPack(project);
        saveFile(JSON.stringify(pack, null, 2), packFileName(project.title), 'application/json');
      }
      report('Download prepared. No production was changed.');
    } catch (e) {
      report(e.message);
    } finally {
      wait('');
    }
  }
  async function verify() {
    wait('check');
    set([]);
    report('');
    try {
      for (const g of project.graphics) {
        report('Running Studio checks on ' + g.template.name + '…');
        const result = await validate(forDelivery(g.template));
        const good = result.ok && result.bench?.ok;
        set((prev) => [
          ...prev,
          {
            name: g.template.name,
            ok: good,
            notes: [
              result.benchSkipped,
              ...result.merged.errors.map((e) => e.message),
              ...result.merged.warnings.map((e) => e.message),
            ].filter(Boolean),
          },
        ]);
      }
      report('Checks finished. Inspect graphic fit and transitions in Controls before delivery.');
    } catch (e) {
      report(e.message);
    } finally {
      wait('');
    }
  }
  return (
    <>
      <p>
        Install the pack in Studio under Productions → Import a package → Import a package file…. A new
        production starts with cues off.
      </p>
      {project.graphics.map((g) => (
        <div key={g.id} className="flex">
          <span className="spacer clip">{g.template.name}</span>
          <small>Layer {g.layer}</small>
          <button className="secondary" disabled={!!busy} onClick={() => run(g)}>
            <Icon id="export" /> OGraf ZIP
          </button>
        </div>
      ))}
      <small>
        Includes graphics, layers, rundown, segment folders, cue pins and mapped values.{' '}
        {project.tour
          ? 'The scorecard travels with the pack. Use the updated local Studio for the dashboard.'
          : 'Match controls require an updated Studio.'}{' '}
        Reconnect external feeds there.
      </small>
      <div className="flex wrap">
        <button className="secondary" disabled={!!busy} onClick={verify}>
          Run Studio checks
        </button>
        <button className="primary" disabled={!!busy || checks.some((x) => !x.ok)} onClick={() => run()}>
          Download Studio pack
        </button>
      </div>
      {status && <p role="status">{status}</p>}
      {checks.map((x) => (
        <details key={x.name} open={!x.ok}>
          <summary>
            {x.name} · {x.ok ? 'Passed' : 'Check required'} {x.notes.length ? '(' + x.notes.length + ')' : ''}
          </summary>
          <p>{x.notes.join('\n')}</p>
        </details>
      ))}
    </>
  );
}
export function Tools({
  name,
  canBill,
  problem,
  close,
  project,
  graphic,
  choose,
  provider,
  list,
  refresh,
  checks,
  record,
  templatesOnly,
  checking,
  save,
  selected,
  selection,
  stage,
  remove,
  create,
  load,
  onText,
}) {
  const [title, set] = useState(project.title);
  return (
    <Dialog title={name} close={close} wide={name === 'Connect data' || name === 'Start from template'}>
      {problem && (
        <div className="alert" role="alert">
          {problem}
        </div>
      )}
      {name === 'Agents' && (
        <Agents {...{ list, provider, choose, refresh, checks, record, templatesOnly, checking }} />
      )}
      {name === 'Projects' && <ProjectList {...{ load, create, project }} />}
      {name === 'Adjust' && graphic && <Edit {...{ project, graphic, selection, stage, remove }} />}
      {name === 'Start from template' && <Templates stage={stage} />}
      {name === 'Connect data' && (
        <Data project={project} graphicId={graphic?.id} onSave={save} onClose={close} />
      )}
      {name === 'Choose brand' && <Brand {...{ project, save, stage, selected }} />}
      {name === 'Voice input' && <Voice onText={onText} onClose={close} canBill={canBill} />}
      {name === 'Export to Studio' && <Deliver project={project} />}
      {name === 'Rename project' && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            save({ ...project, title: title.trim() });
          }}
        >
          <input
            autoFocus
            aria-label="Project title"
            value={title}
            onChange={(e) => set(e.target.value)}
            required
            maxLength={70}
          />
          <button className="primary" disabled={!title.trim()}>
            Rename
          </button>
        </form>
      )}
    </Dialog>
  );
}
