import { useCallback, useEffect, useRef, useState } from 'react';
import {
  bridgePaired, connectOgraf, loadPlayoutSettings, ografBridgeProblem, ografServerHeld, savePlayoutSettings, vmixPairing,
  type OgrafServer, type PlayoutResult, type PlayoutSettings,
} from '../control/playoutLink';
import { ografAddress, ografRendererFor } from '../control/ografSetup';
import { plural } from '../control/readiness';

/** The studio's OGraf server (docs/work-specs/bridge-ograf-cues, "The settings"): its address, the
 *  renderer new cues play on, Connect and Remove. Kept in this browser beside the CasparCG settings.
 *  `held` is why a production open on this page keeps the server where it is, or null; `wanted` is a
 *  production with OGraf cues, which needs a server whatever the Bridge says. */
export default function OgrafSettings({ settings, revision, held, wanted }: { settings: PlayoutSettings; revision: number; held?: () => string | null; wanted?: boolean }) {
  if (!bridgePaired(settings)) return null;
  return <OgrafSettingsForPairing key={JSON.stringify([revision, vmixPairing(settings)])} held={held} wanted={wanted} />;
}

const shownAddress = (ograf: PlayoutSettings['ograf']) => ograf?.baseUrl.replace(/^http:\/\//, '') ?? '';

function OgrafSettingsForPairing({ held, wanted }: { held?: () => string | null; wanted?: boolean }) {
  const [saved, setSaved] = useState(() => loadPlayoutSettings().ograf);
  const [typed, setTyped] = useState(() => shownAddress(saved));
  /** The Bridge plays OGraf cues. */
  const [offered, setOffered] = useState(false);
  const [server, setServer] = useState<OgrafServer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);

  /** Run one question at a time: an answer overtaken by a newer press, or for a pairing or a server
   *  changed meanwhile, is dropped. Another tab's server is shown instead, never written over. */
  const ask = useCallback(async (run: (asked: PlayoutSettings, current: () => boolean) => Promise<void>) => {
    const mine = ++request.current;
    const asked = loadPlayoutSettings();
    setBusy(true);
    try {
      await run(asked, () => {
        const now = loadPlayoutSettings();
        if (request.current !== mine || vmixPairing(asked) !== vmixPairing(now)) return false;
        if (now.ograf?.baseUrl === asked.ograf?.baseUrl) return true;
        setSaved(now.ograf);
        setTyped(shownAddress(now.ograf));
        setServer(null);
        setProblem('The server was changed in another window.');
        return false;
      });
    } finally {
      if (request.current === mine) setBusy(false);
    }
  }, []);

  /** Keep the server that answered, with the renderer new cues play on. */
  const keep = (found: OgrafServer) => {
    const before = loadPlayoutSettings().ograf;
    const rendererId = ografRendererFor(before?.rendererId, before?.baseUrl === found.baseUrl, found.renderers);
    savePlayoutSettings({ ograf: { baseUrl: found.baseUrl, ...(rendererId ? { rendererId } : {}) } });
    setSaved(loadPlayoutSettings().ograf);
    setServer(found);
    setOffered(true);
    setProblem(null);
  };
  const fault = (result: PlayoutResult) => setProblem(result.detail);

  useEffect(() => {
    void ask(async (asked, current) => {
      const bridge = await ografBridgeProblem(asked);
      if (!current()) return;
      setOffered(!bridge);
      if (bridge) return fault(bridge);
      if (!asked.ograf) return;
      const { result, server: found } = await connectOgraf(asked, asked.ograf.baseUrl);
      // The saved address stays as it is, whatever answered beside it.
      if (!current()) return;
      if (found?.baseUrl === asked.ograf.baseUrl) keep(found);
      else if (found) setProblem(`The server now answers at ${found.baseUrl}. Connect to use it.`);
      else fault(result);
    });
    return () => { request.current += 1; };
  }, [ask]);

  /** Why the server may not change now: a cue NoaCG Bridge took for any page, then this page's own, asked
   *  last because a Take can start while the Bridge answers. */
  const heldBy = async (asked: PlayoutSettings) => (await ografServerHeld(asked, server ?? undefined)) ?? held?.() ?? null;

  const connect = () => void ask(async (asked, current) => {
    setProblem(null);
    const { result, server: found } = await connectOgraf(asked, typed);
    if (!current()) return;
    if (!found) {
      if (saved && ografAddress(typed) === saved.baseUrl) setServer(null);
      return fault(result);
    }
    if (asked.ograf && found.baseUrl !== asked.ograf.baseUrl) {
      const why = await heldBy(asked);
      if (!current()) return;
      if (why) return setProblem(why);
    }
    keep(found);
  });

  const remove = () => void ask(async (asked, current) => {
    const why = await heldBy(asked);
    if (!current()) return;
    if (why) return setProblem(why);
    savePlayoutSettings({ ograf: undefined });
    setSaved(undefined);
    setServer(null);
    setTyped('');
    setProblem(null);
  });

  // An older Bridge, or none answering, is said here only once a server is set up or needed.
  if (!offered && !saved && !wanted) return null;
  const renderers = server?.renderers ?? [];
  const chosen = saved?.rendererId;
  const away = !!chosen && !!server?.renderers && !renderers.some((r) => r.id === chosen);
  return (
    <section aria-label="OGraf server" data-testid="settings-ograf">
      <p className="dlg-caption">OGraf server</p>
      <div className="dlg-rows">
        <label className="dlg-row">
          <span>Address</span>
          <input
            value={typed}
            placeholder="192.168.1.20:8080"
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !busy && typed.trim()) { e.preventDefault(); connect(); } }}
            data-testid="settings-ograf-address"
          />
        </label>
        {saved && (chosen || renderers.length > 0) && (
          <label className="dlg-row">
            <span>Renderer</span>
            <select
              value={chosen ?? ''}
              title="New cues play here"
              onChange={(e) => {
                // Another tab may have changed the server meanwhile, and these are not its renderers.
                const now = loadPlayoutSettings().ograf;
                if (now?.baseUrl === saved.baseUrl) savePlayoutSettings({ ograf: { baseUrl: now.baseUrl, rendererId: e.target.value } });
                setSaved(loadPlayoutSettings().ograf);
              }}
              data-testid="settings-ograf-renderer"
            >
              {!chosen && <option value="" disabled>Choose a renderer</option>}
              {chosen && !renderers.some((r) => r.id === chosen) && <option value={chosen}>{away ? `${chosen} (not connected)` : chosen}</option>}
              {renderers.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
        )}
      </div>
      {server && !problem && (
        <p className="status-ok" data-testid="settings-ograf-connection">
          Connected to {server.name} · {plural(server.graphics.length, 'graphic')}
        </p>
      )}
      {problem && <p className="status-bad" role="status" data-testid="settings-ograf-problem">{problem}</p>}
      {server && !problem && server.renderers?.length === 0 && !chosen && (
        <p className="status-bad" data-testid="settings-ograf-no-renderer">No renderer is connected to this server. Open its renderer page.</p>
      )}
      {away && <p className="status-bad" data-testid="settings-ograf-away">Open the renderer page with the same id, or choose another.</p>}
      <div className="row">
        <button type="button" disabled={busy || !typed.trim()} onClick={connect} data-testid="settings-ograf-connect">
          {busy ? 'Connecting…' : 'Connect'}
        </button>
        {saved && <button type="button" disabled={busy} onClick={remove} data-testid="settings-ograf-remove">Remove</button>}
      </div>
    </section>
  );
}
