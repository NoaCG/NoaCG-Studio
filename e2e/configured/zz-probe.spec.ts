import { test, expect, type Page } from '@playwright/test';
import { bootstrapGraphic } from '../_create';
import { publishProduction } from '../_publish';
import { clearPublishedShows, signIn } from './_helpers';
import { answerPanel, pairPanel, shutStatusPanel } from './_panel';
for (let n = 1; n <= 8; n++) test(`probe ${n}`, async ({ page, context }) => {
  test.setTimeout(150_000);
  const op = page; const t0 = Date.now(); const log: string[] = [];
  const say = (s: string) => log.push(`${((Date.now() - t0) / 1000).toFixed(2)} ${s}`);
  const watch = (p: Page, n: string) => {
    let open = 0; const at = new Map<unknown, number>();
    const short = (u: string) => u.replace(/^https?:\/\/[^/]+/, '').slice(0, 90);
    const api = (u: string) => /\/(rest|auth|storage|realtime)\/v1/.test(u);
    p.on('request', (r) => { if (!api(r.url())) return; open++; at.set(r, Date.now()); if (/panel/.test(r.url())) say(`${n} > ${short(r.url())}`); });
    const end = (r: import('@playwright/test').Request, how: string) => { if (!api(r.url())) return; open--; const ms = Date.now() - (at.get(r) ?? 0); if (/panel/.test(r.url()) ) say(`${n} < ${how} ${short(r.url())} ${ms}ms open=${open} wait=${Math.round(r.timing().requestStart)}`); };
    p.on('requestfinished', (r) => end(r, 'ok')); p.on('requestfailed', (r) => end(r, 'FAIL'));
    p.on('websocket', (w) => { say(`${n} ws open ${short(w.url())}`); w.on('close', () => say(`${n} ws close`)); });
  };
  const shows = (t: string) => { try { const j = JSON.parse(t); return (Array.isArray(j) ? j : [j]).filter((r) => r?.kind === 'show' || r?.body?.cues).map((r) => `${r.id?.slice(0, 4)} ${String(r.body?.name).slice(-20)} at=${r.body?.updatedAt} slug=${String(r.body?.hostedSlug).slice(0, 4)} del=${r.deleted}`).join(' ; '); } catch { return ''; } };
  const store = async (p: Page, n: string) => {
    await p.exposeFunction('__probe', (l: string) => say(`${n} ${l}`));
    p.on('request', (r) => { if (r.method() !== 'GET' && /\/documents/.test(r.url())) { const x = shows(r.postData() ?? ''); if (x) say(`${n} PUT ${r.method()} ${decodeURIComponent(r.url().split('?')[1] ?? '').slice(0, 200)} :: ${x}`); } });
    p.on('response', (r) => { if (/\/documents/.test(r.url())) void r.text().then((t) => { const x = shows(t); if (x) say(`${n} GOT ${r.request().method()} ${r.status()} :: ${x}`); else if (/kind=eq.show/.test(r.url())) say(`${n} LIST ${t.slice(0, 300)}`); }, () => {}); });
    await p.addInitScript(() => {
      if (window !== window.top) return;
      let last = '', lastMeta = '';
      const w = window as unknown as { __noacgImport?: (p: string) => Promise<{ loadAllShows: () => { id: string; name: string; updatedAt: string; hostedSlug?: string; deleted?: boolean }[] }>; __probe: (l: string) => void };
      const tick = async () => {
        try {
          const m = await w.__noacgImport!('/src/model/shows.ts');
          const now = m.loadAllShows().filter((s) => !s.deleted).map((s) => `${s.id.slice(0, 4)} ${s.name.slice(-20)} at=${s.updatedAt} slug=${String(s.hostedSlug).slice(0, 4)}`).join(' ; ');
          if (now !== last) { last = now; w.__probe(`STORE ${now}`); }
          for (const k of Object.keys(localStorage)) if (k.includes('spx-gfx-sync')) {
            const j = JSON.parse(localStorage.getItem(k)!); const f = (o: Record<string, unknown> = {}) => JSON.stringify(Object.fromEntries(Object.entries(o).filter(([x]) => x.startsWith('show:')).map(([x, v]) => [x.slice(5, 9), v])));
            const meta = `since=${j.lastSyncedAt} cloud=${f(j.cloud)} bases=${f(j.bases)} local=${f(j.pendingLocal)} push=${(j.pendingPush ?? []).join()} confl=${(j.pendingConflict ?? []).join()} pull=${(j.pendingPull ?? []).join()}`;
            if (meta !== lastMeta) { lastMeta = meta; w.__probe(`META ${meta}`); }
          }
        } catch { /* booting */ }
        setTimeout(() => void tick(), 50);
      };
      void tick();
    });
  };
  watch(op, 'op'); await store(op, 'op');
  try {
    await signIn(op); await op.keyboard.press('Escape'); await clearPublishedShows(op);
    await bootstrapGraphic(op, { category: 'Lower thirds', name: 'Hairline' });
    const showId = await op.evaluate(async (title) => {
      const m = await __noacgImport('/src/model/shows.ts');
      const { commitDurableWrites } = await __noacgImport('/src/model/durableStore.ts');
      const { useTemplateStore, flushPendingProject } = await __noacgImport('/src/store/templateStore.ts');
      const { useRouter } = await __noacgImport('/src/app/router.ts');
      const { show } = m.createShowNamedChecked(title); const id = show!.id;
      const { template, saved } = useTemplateStore.getState();
      m.addGraphicToShow(id, template, { graphicId: saved.graphicId });
      const cue = m.loadShows().find((s) => s.id === id)!.cues![0].id;
      const desk = m.addFolderFromSelection(id, [cue], 'Desk');
      m.setShowObsScenes(id, true); m.setFolderObsScene(id, desk.folderId!, true);
      flushPendingProject(); await commitDurableWrites();
      useRouter.getState().navigate({ view: 'production', id });
      return id;
    }, `Probe ${Date.now()}`);
    await expect(op.getByTestId('production-page')).toBeVisible();
    const dock = await context.newPage(); watch(dock, 'dock'); await store(dock, 'dock');
    await dock.setViewportSize({ width: 300, height: 800 });
    await dock.goto(`/app#/dock/${encodeURIComponent(showId)}`);
    await expect(dock.getByTestId('live-dock')).toBeVisible({ timeout: 60_000 });
    await expect(dock.getByTestId('dock-owner')).toHaveText('Personal · Not published');
    say('publish'); await publishProduction(op); await shutStatusPanel(op); say('published');
    await dock.reload(); await expect(dock.getByTestId('live-dock')).toBeVisible({ timeout: 60_000 }); say('dock reloaded');
    const deck = await pairPanel(op); say('paired');
    await answerPanel(op); say('ANSWERING HERE');
    await deck.close();
  } catch (e) { say(`DIALOG ${(await op.getByTestId('panel-dialog').innerText().catch(() => 'none')).replace(/\n+/g, ' / ')}`); say(`FAILED ${(e as Error).message.split('\n').slice(0, 6).join(' | ')}`); throw e; }
  finally { const ok = log.some((l) => l.includes('ANSWERING')); console.log(`PROBE ok=${ok}`); console.log(`${log.join('\n')}\n=====`); }
});
