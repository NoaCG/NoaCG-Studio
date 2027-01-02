// covers: src/model/{outputSetup,shows,cueClipboard}.ts, src/backend/auth.ts
// covers: src/components/{DefaultOutputPreference,SettingsDialog,PlayoutSettingsDialog}.tsx, src/components/control/PrepareForLive.tsx
// covers: src/components/home/{RundownColors,ProductionPage,ProductionShell,ProductionLinks,PlayoutPanel,PlayoutStatusControl,ProductionSetupMenu,ServerCueEditor,CueRundown,sections/ProductionsSection}.tsx
// covers: src/components/home/DockHome.tsx, src/control/dockPick.ts
// covers: src/components/home/CueEditor.tsx
// covers: src/control/{playoutStatus,livePath,hostedControl,prepareBridge,prepareLive}.ts, src/output/main.ts, src/packs/graphicsPack.ts
// covers: e2e/_publish.ts
// covers: src/control/liveCue.ts, src/control/cueItems.ts, src/control/playoutSession.ts, src/control/productionDataSession.ts, src/components/home/useStorePart.ts
// covers: src/components/home/{CueActions,ProductionShell}.tsx, src/components/home/useAudienceInbox.ts
// covers: src/components/home/useProductionPublish.ts, src/app/afterPaint.ts
// covers: src/control/takeBlockers.ts, src/control/serverVerbs.ts
// covers: src/control/bridgeWatch.ts
// covers: src/components/home/useRundownAuthoring.ts
// covers: src/control/airState.ts, src/control/sessionWire.ts
// covers: src/control/graphicVerbs.ts, src/control/verbDispatch.ts, src/control/verbView.ts
// covers: src/control/cueDraft.ts
//
// PUBLISH ONCE, ONE SWITCH (docs/work-specs/playout-workflow-simplification AC-1, AC-3, AC-4, AC-5,
// AC-8): no output chooser; the account's "Use CasparCG in new productions" starts a new
// production's switch; the switch changes no playback; the browser source and its template file sit
// in the panel; the people links are under Setup › Links…; nothing in the UI unpublishes.
import { publishProduction, setCasparSwitch } from './_publish';
import { test, expect, type Page, type Request, type Route } from '@playwright/test';
import { standInBackendConfig } from './_backend';
import { awaitDurableReady } from './_durable';
import { fakeBridge, fakeVmix, seedSettings } from './_fakeBridge';
import { quietRpcBody } from './_quietLog';

const A='11111111-1111-4111-8111-111111111111';
const KEY='noacg_output_default_v1';
const choice=(profile:string,caspar=false)=>({v:1,destinations:[{id:'browser',profile},...(caspar?[{id:'casparcg',profile:'casparcg'}]:[])]});
const token=(id:string)=>[Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url'),Buffer.from(JSON.stringify({sub:id,exp:Math.floor(Date.now()/1000)+3600,role:'authenticated'})).toString('base64url'),Buffer.from('fixture-signature').toString('base64url')].join('.');
type Backend = { defaults: Record<string,unknown>; failPublish:boolean; failDefault:boolean; published: Record<string,{id:string;slug:string;outputSlug:string;joinSlug:null;presenterSlug:null;output?:{ver?:unknown}}>; writes: number; preferences: string[]; failList?: number };
function backend():Backend { return {defaults:{},failPublish:false,failDefault:false,published:{},writes:0,preferences:[]}; }
async function account(page:Page,state:Backend,signedIn=true) {
  // Network-owned fake Auth/PostgREST. Uses the real auth seam and real publish serializer;
  // no production backend, account or stored upcoming production is touched.
  await standInBackendConfig(page, 'https://noacg-test.supabase.co');
  if(signedIn)await page.addInitScript(({id,access})=>{ if(window.top!==window || localStorage.getItem('sb-noacg-test-auth-token'))return; localStorage.setItem('sb-noacg-test-auth-token',JSON.stringify({access_token:access,refresh_token:'fixture-refresh',expires_at:Math.floor(Date.now()/1000)+3600,expires_in:3600,token_type:'bearer',user:{id,aud:'authenticated',role:'authenticated',email:'fixture@example.test',user_metadata:{}}})); },{id:A,access:token(A)});
  await page.route('https://noacg-test.supabase.co/**',async r=>{
    const req=r.request(),url=new URL(req.url()),method=req.method();
    const bearer=req.headers().authorization?.split(' ')[1];
    const owner=bearer ? JSON.parse(Buffer.from(bearer.split('.')[1], 'base64url').toString()).sub : A;
    const user=()=>({id:owner,aud:'authenticated',role:'authenticated',email:'fixture@example.test',user_metadata:{[KEY]:state.defaults[owner]??null}});
    const answer=(body:unknown,status=200)=>r.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
    if(url.pathname==='/auth/v1/user') {
      if(method==='PUT') { if(state.failDefault)return answer({msg:'Default save refused for test'},503); state.preferences.push(owner); state.defaults[owner]=req.postDataJSON().data[KEY]; }
      return answer(user());
    }
    if(url.pathname.endsWith('/control_shows')) {
      const id=(url.searchParams.get('id')??'').replace('eq.','');
      if(method==='DELETE') { delete state.published[id]; return answer(null); }
      if(method==='PATCH'||method==='POST') {
        state.writes++; if(state.failPublish)return answer({message:'Publish refused for test',code:'test'},503);
        const data=req.postDataJSON(); const key=data.id??id;
        state.published[key]={...state.published[key],...data,id:key,slug:'control-'+key,outputSlug:'output-'+key,joinSlug:null,presenterSlug:null};
        return answer(method==='PATCH'?[{id:key}]:null);
      }
      if(method==='GET') {
        const row=state.published[id]; const select=url.searchParams.get('select')??'';
        // The permanent dock's list (obs-scene-operations AC-9): every published production of the account.
        if(!id && select.replace(/\s/g,'')==='id,title,team_id'&&state.failList){ state.failList--; return answer({message:'List refused for test',code:'test'},503); }
        if(!id && select.replace(/\s/g,'')==='id,title,team_id')return answer(Object.values(state.published).map(p=>({id:p.id,title:(p as {title?:string}).title??'',team_id:null})));
        if(select.startsWith('ver:'))return answer(row?[{ver:row.output?.ver}]:[]);
        const result=row??null;
        return answer(req.headers().accept?.includes('vnd.pgrst.object')?result:result?[result]:[]);
      }
    }
    if(url.pathname.endsWith('/rpc/team_overview'))return answer({code:'PGRST202',message:'Could not find the function'},404);
    if(url.pathname.includes('/rpc/'))return answer(null);
    return answer([]);
  });
}
async function seed(page:Page,legacy=false) {
  // A fresh mock account first reloads onto its isolated library. Allow that cold boot to
  // finish before seeding; the short interaction timeout was measuring Vite/auth startup.
  await page.goto('/app#/home'); await expect(page.getByTestId('home-page')).toBeVisible({timeout:30_000}); await awaitDurableReady(page);
  const owner=await page.evaluate(async()=>{const sb=await (await __noacgImport('/src/backend/supabase.ts')).getSupabase();return sb ? (await sb.auth.getSession()).data.session?.user.id : null;});
  if(owner) await expect.poll(()=>page.evaluate(async()=> (await __noacgImport('/src/model/durableStore.ts')).libraryInUse())).toBe(owner);
  const id=await page.evaluate(async old=>{
    const S=await __noacgImport('/src/model/shows.ts'); const {variantsFor}=await __noacgImport('/src/templates/catalog.ts');
    const show=S.createShowNamed('Output proof'); S.addGraphicToShow(show.id,variantsFor('lower-third')[0].create({}));
    if(old){const copy=S.loadShows().find(s=>s.id===show.id)!;delete copy.outputSetup;S.upsertShow(copy);}
    await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();
    return show.id;
  },legacy);
  // Finish persistence and return the ID before mounting the production's renderers.
  await page.goto('/app#/production/'+id);
  await expect(page.getByTestId('production-page')).toBeVisible();return id;
}
async function record(page:Page,id:string){ return page.evaluate(async key=>(await __noacgImport('/src/model/shows.ts')).loadShows().find(s=>s.id===key)!,id); }
async function openSettings(page:Page){await page.getByTestId('production-setup').click();await page.getByTestId('setup-playout-settings').click();const dialog=page.getByTestId('playout-settings');await expect(dialog).toBeVisible();return dialog;}

for (const chosen of [true, false]) {
  test(`first Publish ${chosen ? 'loads the chosen' : 'leaves the unselected'} vMix output`, async ({ page }) => {
    const b = backend();
    await account(page, b);
    await seedSettings(page);
    const vmix = fakeVmix(4);
    const bridge = await fakeBridge(page, { vmix });
    const id = await seed(page);
    if (chosen) {
      await page.getByTestId('production-status').click();
      await page.getByTestId('vmix-switch').click();
      await page.keyboard.press('Escape');
    }
    await publishProduction(page);
    if (chosen) {
      await expect(page.getByTestId('vmix-output')).toContainText('Source unverified');
      expect(vmix.actions).toEqual([{
        target: { adapter: 'vmix' },
        action: {
          verb: 'take', slot: { adapter: 'vmix', overlay: 4 }, expectedOverlayInput: null,
          item: { kind: 'url', name: expect.stringMatching(new RegExp('/output\\?production=output-' + id + '&name=vMix%20Overlay%204$')), label: 'Output proof' },
        },
      }]);
    } else {
      await expect(page.getByTestId('production-status')).not.toContainText('Publishing…');
      expect(vmix.actions).toEqual([]);
    }
    expect(bridge.actions).toEqual([]);
  });
}

for (const refused of [false, true]) {
  test(`first Publish from Interaction ${refused ? 'shows the vMix setup error' : 'loads the chosen vMix output'}`, async ({ page }) => {
    const b = backend();
    await account(page, b);
    await seedSettings(page);
    const vmix = fakeVmix(4);
    const bridge = await fakeBridge(page, { vmix });
    const id = await seed(page);
    await page.getByTestId('production-status').click();
    await page.getByTestId('vmix-switch').click();
    await expect(page.getByTestId('vmix-switch')).toBeChecked();
    await page.keyboard.press('Escape');
    await page.goto('/app#/production/' + id + '/audience');
    const setup = 'vMix is not running on this computer. Start vMix.';
    if (refused) vmix.state.refuseAction = { hop: 'target', code: 'unreachable', setup: 'not-running', detail: setup };
    await page.getByTestId('join-publish').click();
    await expect(page.getByTestId('production-status')).toHaveAttribute('data-started', 'true');
    const panel = page.getByTestId('production-status-panel');
    await expect(panel).toBeVisible();
    if (refused) {
      const note = panel.getByTestId('production-note');
      await expect(note).toBeVisible();
      await expect(note).toHaveText(setup);
    } else await expect(panel.getByTestId('vmix-output')).toContainText('Source unverified');
    expect(vmix.actions).toEqual([{
      target: { adapter: 'vmix' },
      action: {
        verb: 'take', slot: { adapter: 'vmix', overlay: 4 }, expectedOverlayInput: null,
        item: { kind: 'url', name: expect.stringContaining('/output?production=output-' + id + '&name=vMix%20Overlay%204'), label: 'Output proof' },
      },
    }]);
    expect(bridge.actions).toEqual([]);
    await page.screenshot({ path: test.info().outputPath(refused ? 'interaction-vmix-setup.png' : 'interaction-vmix-on-air.png') });
  });
}

test('a published production without an audience is hardly asked for messages, and one that still comes is counted', async ({ page }) => {
  const b = backend();
  await account(page, b);
  let reads = 0;
  let rows: object[] = [];
  await page.route('**/rest/v1/rpc/audience_changes', (r) => {
    reads += 1;
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ at: new Date().toISOString(), total: rows.length, rows }) });
  });
  await page.clock.install();
  await seed(page);
  await publishProduction(page);
  await expect.poll(() => reads).toBe(1);
  await page.clock.runFor(20_000);
  await expect.poll(() => reads).toBe(2);
  // Two empty readings: no more for two minutes, where it used to ask every 12 to 16 seconds.
  await page.clock.runFor(90_000);
  expect(reads).toBe(2);

  // One another operator pasted, or from Twitch: the rare reading finds it, and the full pace is back.
  rows = [{ id: 'm1', created_at: '2026-12-25T10:00:00+00:00', author: 'Ana', body: 'Hello', broadcast_author: 'Ana', broadcast_body: 'Hello', anonymize: false, status: 'new', shortlisted: false, used_at: null, skipped_at: null }];
  await expect(page.getByTestId('tab-audience')).toHaveCount(0);
  await page.clock.runFor(40_000);
  await expect(page.getByTestId('tab-audience-count')).toHaveText('1');
  const found = reads;
  await page.clock.runFor(20_000);
  await expect.poll(() => reads).toBeGreaterThan(found);
});

test('a question makes a published production ask for messages at the full pace', async ({ page }) => {
  const b = backend();
  await account(page, b);
  let reads = 0;
  await page.route('**/rest/v1/rpc/audience_changes', (r) => {
    reads += 1;
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ at: new Date().toISOString(), total: 0, rows: [] }) });
  });
  await page.clock.install();
  const id = await seed(page);
  await publishProduction(page);
  await expect.poll(() => reads).toBe(1);
  await page.clock.runFor(20_000);
  await expect.poll(() => reads).toBe(2);
  await page.evaluate(async (key) => {
    const S = await __noacgImport('/src/model/shows.ts');
    const show = S.loadShows().find((s) => s.id === key)!;
    S.upsertShow({ ...show, questions: [{ id: 'q1', type: 'open', text: 'Who wins?' }], updatedAt: new Date(Date.now() + 1).toISOString() });
  }, id);
  await expect.poll(() => reads).toBe(3);
  for (let more = 4; more < 7; more += 1) {
    await page.clock.runFor(17_000);
    await expect.poll(() => reads).toBeGreaterThanOrEqual(more);
  }
});

test('Publish asks nothing, the account default starts the CasparCG switch, and Publish changes keeps every URL',async({page})=>{
  const b=backend();b.defaults[A]=choice('browser',true);await account(page,b);const id=await seed(page);
  // One control and one action in the header; no timer, no output label.
  await expect(page.getByTestId('production-status')).toContainText('Pair NoaCG Bridge');
  await expect(page.getByTestId('production-publish')).toBeVisible();
  await expect(page.locator('.pd-clock')).toHaveCount(0);
  await expect(page.getByTestId('publish-output-choice')).toHaveCount(0);
  await page.getByTestId('production-status').click();
  const panel=page.getByTestId('production-status-panel');
  await expect(panel.getByTestId('caspar-switch')).toBeChecked();
  await expect(panel.getByTestId('output-url')).toHaveText('Available after publishing');
  await expect(panel.getByTestId('download-output-embed')).toBeDisabled();
  await page.screenshot({path:test.info().outputPath('panel-before-publish.png')});
  await page.keyboard.press('Escape');
  await page.getByTestId('production-publish').click();
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started','true',{timeout:30_000});
  await expect(page.getByTestId('output-setup-dialog')).toHaveCount(0);
  // The switch as it read at the first publish is now the production's own.
  expect((await record(page,id)).outputSetup).toEqual({...choice('browser',true),caspar:true});
  // Unpaired, Publish says the one step it could not take instead of failing silently.
  await expect(page.getByTestId('production-note')).toContainText('Pair NoaCG Bridge to load the output on 1-20');
  const first=await record(page,id);
  await page.evaluate(async key=>{const S=await __noacgImport('/src/model/shows.ts');const current=S.loadShows().find(s=>s.id===key)!;S.upsertShow({...current,name:'Output proof again',updatedAt:new Date(Date.now()+1).toISOString()});},id);
  // The first publish opened the panel; a press on the status would close it again.
  if(!(await panel.isVisible()))await page.getByTestId('production-status').click();
  await expect(panel.getByTestId('panel-publish-changes')).toBeVisible();
  const writes=b.writes;await panel.getByTestId('panel-publish-changes').click();
  await expect.poll(()=>b.writes).toBeGreaterThan(writes);
  const again=await record(page,id);expect(again.outputSlug).toBe(first.outputSlug);expect(again.hostedSlug).toBe(first.hostedSlug);
  // Nothing in the operator's UI unpublishes.
  await expect(page.getByTestId('production-unpublish')).toHaveCount(0);
  await expect(panel.getByTestId('output-url')).toContainText('/output?production=');
  await page.screenshot({path:test.info().outputPath('panel-published.png')});
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:test.info().outputPath('panel-published-phone.png')});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth)).toBe(false);
});

test('the CasparCG switch sends no playback command, reveals CasparCG doors only when on, and leaves the account default alone',async({page})=>{
  const b=backend();await account(page,b);await seedSettings(page);const bridge=await fakeBridge(page);const id=await seed(page);
  await expect(page.getByTestId('production-status')).toContainText('Not published');
  await page.getByTestId('rundown-add').click();
  await expect(page.getByRole('menuitem',{name:/CasparCG files/})).toHaveCount(0);
  await page.keyboard.press('Escape');
  await setCasparSwitch(page,true);
  expect((await record(page,id)).outputSetup).toEqual({...choice('browser',true),caspar:true});
  // Before any publish, native cues can already air: green, in words.
  await expect(page.getByTestId('production-status')).toContainText('CasparCG ready');
  await page.getByTestId('rundown-add').click();
  await expect(page.getByRole('menuitem',{name:/CasparCG files/})).toHaveCount(1);
  await page.keyboard.press('Escape');
  await setCasparSwitch(page,false);
  expect((await record(page,id)).outputSetup).toEqual({...choice('browser'),caspar:false});
  await expect(page.getByTestId('production-status')).toContainText('Not published');
  expect(bridge.actions).toEqual([]);expect(b.preferences).toEqual([]);expect(b.writes).toBe(0);
});

test('legacy productions open and publish unchanged, and a duplicate keeps its setup',async({page})=>{
  const b=backend();b.defaults[A]=choice('spx');await account(page,b);const id=await seed(page,true);
  const before=await record(page,id);
  await publishProduction(page);
  const published=await record(page,id);expect(published.outputSetup).toBeUndefined();expect(published.cues).toEqual(before.cues);expect(published.graphics).toEqual(before.graphics);
  const copy=await page.evaluate(async key=>{const S=await __noacgImport('/src/model/shows.ts');const copy=S.duplicateShowChecked(key).show!;await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();return copy;},id);
  expect(copy.outputSetup).toBeUndefined();expect(copy.outputSlug).toBeUndefined();expect(copy.cues).toEqual(published.cues);
});

test('Setup › Links… holds the people links, marked private or public; the panel holds the output',async({page})=>{
  const b=backend();await account(page,b);await seed(page);
  await page.getByTestId('production-setup').click();await page.getByTestId('setup-links').click();
  const links=page.getByTestId('production-links');
  await expect(links.getByTestId('presenter-url')).toContainText('Available after publishing');
  await links.getByTestId('production-links-close').click();
  await publishProduction(page);
  await page.getByTestId('production-setup').click();await page.getByTestId('setup-links').click();
  await expect(links.locator('.dlg-row')).toHaveCount(2);
  await expect(links.getByTestId('control-url')).toHaveCount(0);
  await expect(links.getByTestId('presenter-url')).toContainText('Private');
  await expect(links.getByTestId('join-url')).toContainText('Public');
  await page.screenshot({path:test.info().outputPath('links-dialog.png')});
  await links.getByTestId('production-links-close').click();
  await page.getByTestId('production-status').click();
  const panel=page.getByTestId('production-status-panel');
  await expect(panel.getByTestId('control-url')).toHaveCount(0);
  const download=page.waitForEvent('download');await panel.getByTestId('download-output-embed').click();expect((await download).suggestedFilename()).toMatch(/html$/);
});

test('Setup and All out keep their place while the status and its action change',async({page})=>{
  const b=backend();await account(page,b);const id=await seed(page);
  const places=async()=>page.evaluate(()=>['production-setup','verb-out-all'].map(t=>Math.round(document.querySelector(`[data-testid="${t}"]`)!.getBoundingClientRect().x)));
  // The header clips rather than scrolls, so a page-width check cannot see All out pushed off the edge.
  const allOutOnScreen=async(width:number,state:string)=>expect(await page.evaluate(()=>Math.round(document.querySelector('[data-testid="verb-out-all"]')!.getBoundingClientRect().right)),`${width}: All out off screen ${state}`).toBeLessThanOrEqual(width);
  // 390 is the phone, where Setup stands down and the sync chip is a dot.
  for(const [pass,width] of [1920,1366,1280,390].entries()){
    await page.setViewportSize({width,height:800});
    // Each pass starts on a fresh page, and a label's width changes when its own face replaces the
    // fallback (CI read All out at 1261, then 1271), so the first reading waits for the faces.
    await page.evaluate(()=>document.fonts.ready.then(()=>undefined));
    const unpublished=await places();
    await allOutOnScreen(width,'before the first publish');
    await publishProduction(page);
    expect(await places(),`${width}: publishing moved Setup or All out`).toEqual(unpublished);
    await allOutOnScreen(width,'once published');
    // The ⋯ follows the status at once, with no gap where the empty action slot keeps its width.
    expect(await page.evaluate(()=>{const at=(id:string)=>document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect();return Math.round(at('publish-menu').left-at('production-status').right);}),`${width}: the ⋯ stands away from the status`).toBeLessThanOrEqual(12);
    // A design edit of a published graphic: what only Publish changes sends (a graphic ADDED to a
    // published production goes out by itself, live-production-reliability P2, and offers no press).
    await page.evaluate(async key=>{const S=await __noacgImport('/src/model/shows.ts');const g=S.loadShows().find((x)=>x.id===key.id)!.graphics[0];S.addGraphicToShow(key.id,{...g.template,name:g.name,css:`${g.template.css}\n/* edit ${key.pass} */`},{graphicId:g.graphicId??null});await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();},{id,pass});
    await expect(page.getByTestId('production-publish-changes')).toBeVisible();
    expect(await places(),`${width}: Publish changes moved Setup or All out`).toEqual(unpublished);
    await allOutOnScreen(width,'with Publish changes due');
    await page.getByTestId('production-publish-changes').click();
    await expect(page.getByTestId('production-publish-changes')).toHaveCount(0,{timeout:30_000});
    // Back to a never-published production for the next width: on the server too, which the page asks
    // when the record carries no links.
    b.published={};
    await page.evaluate(async key=>{const S=await __noacgImport('/src/model/shows.ts');S.setShowHostedSlug(key,undefined);S.setShowOutputSlug(key,undefined);await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();},id);
    await page.reload();await expect(page.getByTestId('production-page')).toBeVisible();
  }
});

test('the panel the first publish opens leaves Take free, whatever the window and the name (#3829)',async({page})=>{
  const b=backend();await account(page,b);const id=await seed(page);
  const panel=page.getByTestId('production-status-panel'),take=page.getByTestId('verb-take');
  /** Every corner of Take answers a press, and the whole panel is on screen. */
  const takeIsFree=async(state:string)=>{
    expect(await take.evaluate(el=>{
      const r=el.getBoundingClientRect();
      return [[r.left+4,r.top+4],[r.right-4,r.top+4],[r.left+4,r.bottom-4],[r.right-4,r.bottom-4]].filter(([x,y])=>!el.contains(document.elementFromPoint(x,y))).length;
    }),`${state}: corners of Take under something`).toBe(0);
    const box=(await panel.boundingBox())!;
    expect(box.x,`${state}: panel off the left edge`).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width,`${state}: panel off the right edge`).toBeLessThanOrEqual(page.viewportSize()!.width);
  };
  await page.setViewportSize({width:1440,height:900});
  await publishProduction(page);
  await expect(panel).toBeVisible();
  await takeIsFree('after the first publish');
  // The name sits left of the status, so a longer one pushes the panel towards Take.
  for(const name of ['Friday Show','Friday Evening News Live']){
    await page.evaluate(async key=>{const S=await __noacgImport('/src/model/shows.ts');S.upsertShow({...S.loadShows().find(s=>s.id===key.id)!,name:key.name});await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();},{id,name});
    await page.reload();await expect(page.getByTestId('production-page')).toContainText(name);
    for(const width of [1280,1366,1440,1600,1920]){
      await page.setViewportSize({width,height:900});
      await page.getByTestId('production-status').click();
      await expect(panel).toBeVisible();
      // At its tallest, where a stacked Take could end up under it.
      await panel.getByTestId('obs-overlay-toggle').click();
      await takeIsFree(`${width}, ${name}`);
      await page.keyboard.press('Escape');await expect(panel).toBeHidden();
    }
  }
  // A window resized under the open panel places it again, down to the phone's full-width sheet.
  await page.setViewportSize({width:1920,height:900});
  await page.getByTestId('production-status').click();await expect(panel).toBeVisible();
  await page.setViewportSize({width:1440,height:900});
  // The browser reports the new size with its next frame, so this is where it settles.
  await expect(()=>takeIsFree('narrowed while open')).toPass({timeout:5000});
  await page.setViewportSize({width:600,height:900});
  await expect.poll(async()=>(await panel.boundingBox())!.x,{message:'the sheet starts at the left edge'}).toBe(8);
  await page.keyboard.press('Escape');await expect(panel).toBeHidden();
  // The widest rundown puts Take too far left for the panel to fit before it, so it opens after it.
  await page.setViewportSize({width:1440,height:900});
  for(let i=0;i<60;i++)await page.getByTestId('rail-resizer').press('ArrowLeft');
  await page.getByTestId('production-status').click();await expect(panel).toBeVisible();
  await takeIsFree('widest rundown');
  const [t,m]=[(await take.boundingBox())!,(await panel.boundingBox())!];
  expect(m.x,'the panel sits right of Take').toBeGreaterThan(t.x+t.width);
  await page.keyboard.press('Escape');await expect(panel).toBeHidden();
  // One press does both: the panel closes and the cue goes to air.
  await page.setViewportSize({width:1440,height:900});
  await page.getByTestId('production-status').click();await expect(panel).toBeVisible();
  await take.click();
  await expect(panel).toBeHidden();
});

test('the Playout tab keeps its place while the header fills',async({page})=>{
  // #765: operators press Playout by habit, so nothing that changes during a show may move it. The
  // tabs sit before the name, after controls of fixed width; the statuses that come and go sit
  // right of the spacer. Measured against the quiet header at each width, through a long name,
  // publishing, the follow never joining and the server not answering. The fake backend's library
  // sync fails, so the sync chip reads "Not synced" throughout.
  const b=backend();await account(page,b);const id=await seed(page);
  await page.evaluate(async key=>{const S=await __noacgImport('/src/model/shows.ts');S.setShowSeedData(key,{score:1});await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();},id);
  await page.reload();await expect(page.getByTestId('tab-playout')).toBeVisible();
  const widths=[1920,1366,1280];
  const tab=()=>page.evaluate(()=>{const r=document.querySelector('[data-testid="tab-playout"]')!.getBoundingClientRect();return [r.x,r.y,r.width,r.height].map(Math.round);});
  const allOutRight=()=>page.evaluate(()=>Math.round(document.querySelector('[data-testid="verb-out-all"]')!.getBoundingClientRect().right));
  const quiet:Record<number,number[]>={};
  // The quiet header is read with the wordmark in another face, the way a cold first load draws
  // it before its own faces land (CI read 389 against 390 that way), so a logo whose face can move
  // the tab fails here on every run rather than only on a cold runner.
  const cold=await page.addStyleTag({content:'.brand-lockup__type, .brand-lockup__type * { font-family: serif !important; }'});
  for(const width of widths){await page.setViewportSize({width,height:800});quiet[width]=await tab();}
  await cold.evaluate(el=>el.remove());
  const holds=async(state:string)=>{for(const width of widths){
    await page.setViewportSize({width,height:800});
    expect(await tab(),`${width}: ${state} moved the Playout tab`).toEqual(quiet[width]);
    expect(await allOutRight(),`${width}: All out off screen ${state}`).toBeLessThanOrEqual(width);
  }};
  await page.evaluate(async key=>{const S=await __noacgImport('/src/model/shows.ts');S.renameShowChecked(key,'Saturday evening quiz night with the long running title');await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();},id);
  await expect(page.getByTestId('production-name')).toContainText('long running title');
  await holds('a long name');
  await publishProduction(page);
  await expect(page.getByTestId('sync-status')).toContainText('Not synced');
  await holds('publishing');
  // The follow resolves but its live channel never joins (there is no realtime server here).
  const RESOLVE=/\/rest\/v1\/rpc\/control_show_(by_slug|resolve)/;
  const resolves=(r:Route)=>r.fulfill({status:200,contentType:'application/json',body:JSON.stringify({id,title:'Output proof',last_event_id:0})});
  await page.route(RESOLVE,resolves);
  await page.reload();await expect(page.getByTestId('production-follow')).toContainText('not joined, polling');
  await holds('the live connection not joining');
  // The server stops answering: the page says so and keeps asking.
  await page.unroute(RESOLVE,resolves);
  await page.route(RESOLVE,r=>r.fulfill({status:503,contentType:'application/json',body:JSON.stringify({code:'PGRST002',message:'Could not query the database for the schema cache. Retrying.'})}));
  await page.reload();await expect(page.getByTestId('production-follow')).toContainText('server not answering, retrying',{timeout:30_000});
  await holds('the server not answering');
});

test('signed in, Home keeps one top-bar row with the studio nav in it',async({page})=>{
  // #765: the account control is the tallest thing on Home's bar (34px, a 36px pill above 1480)
  // and grew the row, so every centred control sat a pixel below the studio nav, which is pinned
  // where every studio bar puts it. Measured as e2e/configured/signed-in-ux.spec.ts measures it
  // (one band of centres), on this file's stand-in account, so it runs without a local backend.
  const b=backend();await account(page,b);
  await page.goto('/app#/home');await expect(page.getByTestId('account-button')).toBeVisible({timeout:30_000});
  for(const width of [1920,1520,1481,1440,1366,1280,1100]){
    await page.setViewportSize({width,height:900});
    const bands=await page.locator('.topbar').evaluate(bar=>new Set([...bar.children].map(c=>c.getBoundingClientRect()).filter(r=>r.width>0).map(r=>Math.round((r.top+r.bottom)/12))).size);
    expect(bands,`${width}: the signed-in top bar is one row`).toBe(1);
  }
});

test('Settings: "Use CasparCG in new productions" is one checkbox on the account',async({page})=>{
  const b=backend();b.defaults[A]=choice('obs');await account(page,b);await seed(page);
  await page.getByRole('button',{name:'Home',exact:true}).click();
  await page.getByTestId('account-button').click();await page.getByTestId('menu-settings').click();await page.getByTestId('settings-nav-workflow').click();
  const box=page.getByTestId('default-caspar');await expect(box).not.toBeChecked();
  await box.check();await expect(box).toBeEnabled();await expect.poll(()=>b.defaults[A]).toEqual(choice('browser',true));
  await box.uncheck();await expect(box).toBeEnabled();await expect.poll(()=>b.defaults[A]).toEqual(choice('browser'));
  // A refused save puts the box back.
  b.failDefault=true;await box.click();await expect(box).not.toBeChecked();await expect(page.getByTestId('default-output-preference').getByRole('alert')).toBeVisible();
});

test('shared route confirmation, highlights and palette remain independent of playback and folder routing',async({page})=>{
  await seedSettings(page);const bridge=await fakeBridge(page);const id=await seed(page);
  const refs=await page.evaluate(async key=>{const S=await __noacgImport('/src/model/shows.ts');const {defaultChannelFor,loadPlayoutSettings}=await __noacgImport('/src/control/playoutLink.ts');const settings=loadPlayoutSettings();const add=S.addPlayoutItem(key,{adapter:'casparcg',kind:'media',mediaKind:'still',name:'POSTER',channel:defaultChannelFor(settings,'media')});const cue=S.loadShows().find(s=>s.id===key)!.cues!.find(c=>c.id===add.cueId)!;S.addShowCue(key,cue.sourceId);await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();return {cue:cue.id,item:cue.sourceId};},id);
  await page.reload();await expect(page.getByTestId('cue-list').locator('.pd-cue')).toHaveCount(3);
  const cue=page.getByTestId('cue-'+refs.cue);await cue.getByTestId('select-cue').click();await expect(page.getByTestId('shared-file-route')).toContainText('Shared file route: 2 cues');await expect(cue.getByTestId('cue-type-text')).toHaveText('Server image');await expect(cue.getByTestId('cue-layer')).toHaveText('2-10');
  await page.getByTestId('playout-channel').selectOption('1');await expect(page.getByTestId('shared-route-confirm')).toContainText('Change route for all 2 cues?');await page.getByRole('button',{name:'Cancel',exact:true}).click();expect((await record(page,id)).playoutItems![0].channel).toBe(2);
  const layerInput=page.getByTestId('playout-layer');await layerInput.fill('12');await layerInput.press('Enter');await expect(page.getByTestId('shared-route-confirm')).toContainText('Set layer to 12');await page.getByTestId('shared-route-confirm').getByRole('button',{name:'Cancel',exact:true}).click();await expect(layerInput).toHaveValue('10');
  await page.getByTestId('playout-channel').selectOption('1');await page.getByRole('button',{name:'Change all',exact:true}).click();await expect(cue.getByTestId('cue-layer')).toHaveText('1-10');expect(bridge.actions).toEqual([]);
  const badge=await cue.getByTestId('cue-layer').evaluate(el=>getComputedStyle(el).borderLeftColor);
  const color=page.getByTestId('control-area').getByLabel('Cue highlight color');await color.fill('#aabbcc');
  await expect.poll(async()=> (await record(page,id)).cues!.find(c=>c.id===refs.cue)?.accentColor).toBe('#aabbcc');expect(await cue.getByTestId('cue-layer').evaluate(el=>getComputedStyle(el).borderLeftColor)).toBe(badge);
  await cue.getByTestId('cue-menu').click();await page.getByTestId('cue-actions-menu').getByRole('menuitem',{name:/Duplicate/}).first().click();
  const current=await record(page,id);expect(current.cues!.filter(c=>c.accentColor==='#aabbcc')).toHaveLength(2);
  await page.getByTestId('control-area').getByRole('button',{name:'Reset to default',exact:true}).click();
  const fresh=await page.evaluate(async({id,item})=>(await __noacgImport('/src/model/shows.ts')).addShowCue(id,item).cueId!,{id,item:refs.item});expect((await record(page,id)).cues!.find(c=>c.id===fresh)?.accentColor).toBeUndefined();
  await cue.getByTestId('cue-menu').click();await page.getByTestId('cue-actions-menu').getByLabel('Colour for all POSTER cues').fill('#123456');await page.keyboard.press('Escape');
  await expect.poll(async()=> (await record(page,id)).graphicColors?.[refs.item]).toBe('#123456');expect(bridge.actions).toEqual([]);
  for(const theme of ['dark','light']){await page.emulateMedia({colorScheme:theme as 'dark'|'light'});await page.setViewportSize({width:1024,height:768});await page.screenshot({path:test.info().outputPath(`rundown-${theme}.png`)});}
});


test('cue highlight survives copy and reorder while a fresh reference uses its route color',async({page})=>{
  const id=await seed(page);const result=await page.evaluate(async key=>{
    const S=await __noacgImport('/src/model/shows.ts');const {copyClip}=await __noacgImport('/src/model/cueClipboard.ts');const show=S.loadShows().find(s=>s.id===key)!;const cue=show.cues![0];S.setCueAccentColor(key,cue.id,'#123456');
    const clip=copyClip(S.loadShows().find(s=>s.id===key)!,[cue.id])!;const pasted=S.pasteInRundown(key,clip,{end:true});if(pasted.error||pasted.refused)throw Error(pasted.error??pasted.refused!);S.moveShowCue(key,pasted.cueIds[0],-1);const fresh=S.addShowCue(key,cue.sourceId).cueId;await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();return {show:S.loadShows().find(s=>s.id===key)!,fresh};
  },id);
  expect(result.show.cues!.filter(c=>c.accentColor==='#123456')).toHaveLength(2);expect(result.show.cues!.find(c=>c.id===result.fresh)?.accentColor).toBeUndefined();
  await page.reload();await expect(page.getByTestId('cue-type-text').first()).toHaveText('Graphic');
  await page.setViewportSize({width:390,height:844});await page.screenshot({path:test.info().outputPath('rundown-phone.png')});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth)).toBe(false);
});

// AC-7: before the first publish a graphic's Take plays on this page only, and every word says so.
test('before the first publish a graphic Take is rehearsal, and the first publish clears it',async({page})=>{
  const b=backend();await account(page,b);const id=await seed(page);
  // The published page says what is on air once it has read it, so the row must be there to read (#5010).
  await page.route('**/rest/v1/rpc/{control_show_resolve,control_log_read,control_tail_seq}',r=>{const path=new URL(r.request().url()).pathname;const row=b.published[id]??null;return r.fulfill({status:200,contentType:'application/json',body:path.endsWith('_resolve')?JSON.stringify(row):quietRpcBody(path)});});
  const row=page.locator('.pd-cue').first();const take=page.getByTestId('verb-take');
  await row.getByTestId('select-cue').click();
  await expect(take).toHaveClass(/pd-verb-rehearsal/);
  await take.click();
  await expect(row.getByTestId('cue-up-here')).toHaveText('UP');
  await expect(row.locator('.pd-tag.air')).toHaveCount(0);
  await expect(take).toHaveClass(/pd-verb-rehearsal/);
  await expect(page.getByTestId('program-monitor-name')).toHaveText('PROGRAM · NOT PUBLISHED');
  await expect(page.getByTestId('program-monitor')).toHaveAttribute('data-live','false');
  await expect(page.locator('.pd-editor-kicker')).not.toContainText(/ON.AIR/);
  await page.screenshot({path:test.info().outputPath('rehearsal-1366.png')});
  await publishProduction(page);
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started','true',{timeout:30_000});
  await page.keyboard.press('Escape');
  // Nothing rehearsed is left up to be mistaken for air.
  await expect(row.getByTestId('cue-up-here')).toHaveCount(0);
  await expect(row.locator('.pd-tag.air')).toHaveCount(0);
  await expect(page.getByTestId('program-monitor').locator('.pd-what')).toHaveText('nothing on air');
  await expect(take).not.toHaveClass(/pd-verb-rehearsal/);
});

// AC-6: a native CasparCG cue plays through NoaCG Bridge before any publish, and is called on air.
test('native CasparCG cues take, update, next and clear before any publish',async({page})=>{
  await seedSettings(page);const bridge=await fakeBridge(page);
  const b=backend();await account(page,b);const id=await seed(page);
  const cueId=await page.evaluate(async showId=>(await __noacgImport('/src/model/shows.ts')).addPlayoutItem(showId,{adapter:'casparcg',kind:'template',name:'HOUSE_STRAP/HOUSE_STRAP',channel:1,layer:21}).cueId,id);
  const cue=page.getByTestId(`cue-${cueId}`);
  await cue.getByTestId('select-cue').click();
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started','false');
  const take=page.getByTestId('verb-take');
  await expect(take).not.toHaveClass(/pd-verb-rehearsal/);
  await take.click();
  await expect.poll(()=>bridge.actions.map(a=>a.verb)).toEqual(['take']);
  await expect(cue.locator('.pd-tag.air')).toHaveText('ON AIR');
  await expect(page.getByTestId('program-monitor-name')).toHaveText('PROGRAM · ON AIR');
  await page.getByTestId('verb-update').click();
  await expect.poll(()=>bridge.actions.map(a=>a.verb)).toEqual(['take','update']);
  await page.getByTestId('verb-next').click();
  await expect.poll(()=>bridge.actions.map(a=>a.verb)).toEqual(['take','update','next']);
  await page.getByTestId('verb-out-all').click();
  await expect.poll(()=>bridge.actions.length).toBeGreaterThan(3);
  await expect(cue.locator('.pd-tag.air')).toHaveCount(0);
  expect(b.writes,'nothing was published').toBe(0);
  await page.unrouteAll({behavior:'ignoreErrors'});
});

// AC-9 / D10: the badge loses its output word; the layer, its clash repair and the server address stay.
test('the rundown badge reads the layer, with the CasparCG slot only when CasparCG is on',async({page})=>{
  await seedSettings(page);const bridge=await fakeBridge(page);
  const b=backend();await account(page,b);const id=await seed(page);
  const graphic=page.locator('.pd-cue').first().getByTestId('cue-layer');
  await expect(graphic).toHaveText(/^\d+$/);
  const before=await page.locator('.pd-cue').first().boundingBox();
  await setCasparSwitch(page,true);
  await expect(graphic).toHaveText(/^1-20 · G\d+$/);
  // Two layer systems side by side: the badge's hover says they are separate.
  await expect(graphic).toHaveAttribute('title',/layers are separate/);
  expect((await page.locator('.pd-cue').first().boundingBox())!.height).toBe(before!.height);
  const cueId=await page.evaluate(async showId=>(await __noacgImport('/src/model/shows.ts')).addPlayoutItem(showId,{adapter:'casparcg',kind:'media',name:'OPENER',channel:2,layer:10}).cueId,id);
  const clip=page.getByTestId(`cue-${cueId}`);
  await expect(clip.getByTestId('cue-layer')).toHaveText('2-10');
  await expect(clip.getByTestId('cue-caspar-off')).toHaveCount(0);
  // Switched off, a native cue says why it cannot be taken, in place.
  await setCasparSwitch(page,false);
  await expect(graphic).toHaveText(/^\d+$/);
  await expect(clip.getByTestId('cue-caspar-off')).toHaveText('CasparCG off');
  // Its greyed TAKE says the same, rather than nothing.
  await clip.getByTestId('select-cue').click();
  await expect(page.getByTestId('verb-take')).toBeDisabled();
  await expect(page.getByTestId('verb-take')).toHaveAttribute('title','CasparCG is off for this production.');
  expect(bridge.actions).toEqual([]);
  await page.unrouteAll({behavior:'ignoreErrors'});
});

// AC-14: a native cue's Take never waits on a save. The save is made to hang for real: a write
// transaction held open on the app's own store, so the cue's edit cannot land until it is released.
test('a native cue Take goes to the Bridge while the save of its edit still hangs',async({page})=>{
  await seedSettings(page);const bridge=await fakeBridge(page);
  const b=backend();await account(page,b);const id=await seed(page);
  const cueId=await page.evaluate(async showId=>(await __noacgImport('/src/model/shows.ts')).addPlayoutItem(showId,{adapter:'casparcg',kind:'template',name:'HOUSE_STRAP/HOUSE_STRAP',channel:1,layer:21}).cueId,id);
  const cue=page.getByTestId(`cue-${cueId}`);
  await cue.getByTestId('select-cue').click();
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const open=indexedDB.open('noacg-studio');
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result;const tx=db.transaction('kv','readwrite');const store=tx.objectStore('kv');
      const w=window as unknown as {__hold:boolean;__held:number};w.__hold=true;w.__held=0;
      const spin=()=>{w.__held++;if(w.__hold)store.get('__e2e_hold').onsuccess=spin;};
      spin();tx.oncomplete=()=>db.close();resolve();
    };
  }));
  await page.getByTestId('cue-label').fill('Strap typed before the Take');
  const sent=Date.now();
  await page.getByTestId('verb-take').click();
  await expect.poll(()=>bridge.actions.map(a=>a.verb),{timeout:3_000}).toEqual(['take']);
  expect(Date.now()-sent,'the Take went within the Bridge round trip, not after the save').toBeLessThan(3_000);
  // The save is still held: the Take did not wait for it. Nothing promises the save has started
  // when the Bridge sees the Take (it starts once the answer is handled, #2392), so wait until the
  // edit's own write is handed to the store and still unsettled before checking that it is held.
  await expect.poll(()=>page.evaluate(async label=>(await __noacgImport('/src/model/durableStore.ts')).unsettledWrites('spx-gfx-shows').some(w=>w.value?.includes(label)),'Strap typed before the Take'),{message:'the edit is being saved'}).toBe(true);
  expect(await page.evaluate(()=>(window as unknown as {__hold:boolean}).__hold)).toBe(true);
  expect(await page.evaluate(async()=>{const {commitDurableWrites}=await __noacgImport('/src/model/durableStore.ts');return Promise.race([commitDurableWrites().then(()=>'landed'),new Promise(r=>setTimeout(()=>r('pending'),300))]);}),'the edit has not reached the disk yet').toBe('pending');
  // Released, the edit lands behind the Take, and nothing reports a failure.
  await page.evaluate(()=>{(window as unknown as {__hold:boolean}).__hold=false;});
  await expect.poll(()=>page.evaluate(async([showId,cid])=>{const {commitDurableWrites}=await __noacgImport('/src/model/durableStore.ts');await commitDurableWrites();return (await __noacgImport('/src/model/shows.ts')).loadShows().find(s=>s.id===showId)?.cues?.find(c=>c.id===cid)?.label??null;},[id,cueId] as const),{timeout:15_000}).toBe('Strap typed before the Take');
  await expect(page.getByTestId('production-note').filter({hasText:/not saved|failed/i})).toHaveCount(0);
  await page.unrouteAll({behavior:'ignoreErrors'});
});

// The panel's CasparCG section ends in Playout settings while CasparCG is on, and has none with it
// off: the rundown colours left the dialog for the rundown (#2302).
test('the panel opens Playout settings with CasparCG on, and offers none with it off',async({page})=>{
  const b=backend();await account(page,b);await seed(page);
  const panel=page.getByTestId('production-status-panel');const dialog=page.getByTestId('playout-settings');
  await page.getByTestId('production-status').click();
  await expect(panel.getByTestId('caspar-switch')).not.toBeChecked();
  await expect(panel.getByTestId('panel-playout-settings')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await setCasparSwitch(page,true);
  await page.getByTestId('production-status').click();
  await panel.getByTestId('panel-playout-settings').click();
  await expect(dialog.getByTestId('settings-playout')).toBeVisible();
});

// THE OFFLINE CLEAR (docs/work-specs/offline-clear/spec.md AC-1, AC-3, AC-4): All out that cannot
// clear NoaCG graphics through the cloud takes this production's renderer off CasparCG through the
// Bridge, and only then. AC-2 (the outputs still saying a graphic is on) is not driven here: it needs
// a live sequence head, and it shares the one unload call with AC-1.
test('All out unloads the NoaCG renderer from CasparCG through the Bridge when the cloud does not answer',async({page})=>{
  test.setTimeout(90_000);
  const b=backend();b.defaults[A]=choice('browser',true);await account(page,b);await seedSettings(page);const bridge=await fakeBridge(page);await seed(page);
  // The fake backend takes every send until the cloud is cut; then no send gets an answer.
  let cloud=true;
  await page.route('https://noacg-test.supabase.co/rest/v1/rpc/control_send*',r=>cloud?r.fallback():r.abort('failed'));
  await publishProduction(page);
  // Publish loaded the renderer on 1-20, and the Bridge reads it there. The first publish opened
  // the panel; a press on the status would close it again.
  const panel=page.getByTestId('production-status-panel');
  if(!(await panel.isVisible()))await page.getByTestId('production-status').click();
  await expect(panel.getByTestId('caspar-take-off-air')).toBeVisible({timeout:20_000});
  await expect(panel.getByTestId('caspar-put-on-air')).toHaveCount(0);
  await page.keyboard.press('Escape');
  const unloads=()=>bridge.actions.filter(a=>a.verb==='out'&&a.slot.channel===1&&a.slot.layer===20).length;
  const allOut=page.getByTestId('verb-out-all');
  const note=page.getByTestId('production-note');

  // AC-3: the cloud clears it, so the renderer stays where it is.
  await allOut.click();
  await expect(allOut).not.toHaveAttribute('data-clearing','true',{timeout:20_000});
  expect(unloads(),'All out that reached the outputs unloaded nothing').toBe(0);
  await expect(note.filter({hasText:'Unloaded'})).toHaveCount(0);

  // AC-1: the cloud stops answering. All out fails, and unloads the renderer through the Bridge.
  cloud=false;
  await allOut.click();
  await expect(note).toContainText('Unloaded NoaCG graphics from 1-20. When the connection is back, press All out before Load.',{timeout:20_000});
  expect(unloads()).toBe(1);
  expect(bridge.runs['1-20'],'the slot is empty').toBeUndefined();
  await page.screenshot({path:test.info().outputPath('offline-clear-note.png')});

  // AC-4: nothing of this production is on the slot now, so a second All out touches no slot.
  if(!(await panel.isVisible()))await page.getByTestId('production-status').click();
  await expect(panel.getByTestId('caspar-put-on-air')).toBeVisible({timeout:20_000});
  await page.keyboard.press('Escape');
  await allOut.click();
  await expect(allOut).not.toHaveAttribute('data-clearing','true',{timeout:20_000});
  await expect(note).not.toContainText('Unloaded',{timeout:20_000});
  expect(unloads(),'All out left the empty slot alone').toBe(1);
});

test('with OBS scenes the panel copies each scene link, the Live dock link and the multiview link, the whole production link and template file are in Playout settings, and Browser source leaves the panel only once a scene exists (obs-scene-operations AC-10); without a scene that row is the OBS overlay with its steps (obs-overlay-default AC-1)',async({page})=>{
  const b=backend();await account(page,b);await page.context().grantPermissions(['clipboard-read','clipboard-write']);
  const id=await seed(page);
  const origin=new URL(page.url()).origin;
  const base=`${origin}/output?production=output-${id}`;
  const clipboard=()=>page.evaluate(()=>navigator.clipboard.readText());
  const panel=page.getByTestId('production-status-panel');
  const openPanel=async()=>{if(!(await panel.isVisible()))await page.getByTestId('production-status').click();await expect(panel).toBeVisible();};
  const downloads=async(button:ReturnType<Page['getByTestId']>)=>{const d=page.waitForEvent('download');await button.click();expect((await d).suggestedFilename()).toMatch(/\.html$/);};
  /** An output address opens the renderer page, not the app. */
  const opensOutput=async(url:string)=>{const air=await page.context().newPage();const response=await air.goto(url);expect(response?.ok()).toBe(true);await expect(air).toHaveTitle('Output');await air.close();};

  // A link from NoaCG Creator opens the panel with the OBS steps unfolded, once: a reload shows the page as ever.
  // It opens a page of its own. On the page open here only the hash would change, and the page takes `/obs` off it at once.
  await page.goto('about:blank');await page.goto(`${origin}/app#/production/${id}/obs`);
  await expect(panel.getByTestId('obs-overlay-steps')).toBeVisible();
  await expect(panel.getByTestId('panel-publish')).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>location.hash)).toBe(`#/production/${id}`);
  await page.reload();await expect(page.getByTestId('production-status')).toBeVisible();await expect(panel).toBeHidden();

  // Scenes off, before the first publish: the Browser source row, its template file waiting for it.
  await openPanel();
  await expect(panel.getByTestId('playout-panel-browser')).toBeVisible();
  await expect(panel.getByTestId('download-output-embed')).toBeDisabled();
  // obs-overlay-default AC-1: the row names OBS and unfolds the overlay steps; before the first
  // publish the link says it comes with publishing, and the Live dock's permanent link is offered.
  const steps=panel.getByTestId('obs-overlay-steps');
  await expect(panel.getByTestId('output-url')).toHaveText('Available after publishing');
  await expect(panel.getByTestId('copy-output-url')).toBeDisabled();
  await expect(steps).toHaveCount(0);
  await expect(panel.getByTestId('obs-overlay-toggle')).toHaveAttribute('aria-expanded','false');
  await panel.getByTestId('obs-overlay-toggle').click();
  await expect(panel.getByTestId('obs-overlay-toggle')).toContainText('Steps for OBS');
  await expect(panel.getByTestId('obs-overlay-toggle')).toHaveAttribute('aria-expanded','true');
  await expect(steps.locator('li')).toHaveText([
    /make a scene “NoaCG overlay” and add a Browser source with this link.*“Shutdown source when not visible” and “Refresh browser when scene becomes active” off/,
    /In every other scene, Add Existing and pick that source, or add the overlay scene as a Scene source/,
    /Keep it at the top of each scene's source list/,
    /open Docks, Custom Browser Docks and add the Live dock link below/,
  ]);
  await expect(steps.getByTestId('obs-overlay-guide')).toHaveAttribute('href',/docs\/OBS_SCENES\.md$/);
  await steps.getByTestId('overlay-dock-copy').click();
  await expect.poll(clipboard).toMatch(/#\/dock$/);
  expect((await clipboard()).startsWith(origin)).toBe(true);
  // Scenes on and no scene yet: the whole link is still the source, so the panel is unchanged, with
  // the overlay's dock line and no scene dock row.
  // The switch belongs to the link, and the Bridge's own switches stand apart under their heading.
  await expect(panel.getByTestId('playout-panel-bridge').getByTestId('obs-scenes-switch')).toHaveCount(0);
  // Each (i) opens by mouse and by keyboard, and Escape closes it alone, never the panel under it.
  for(const [tip,says] of [['obs-scenes-info','one link for the whole production'],['bridge-info','One of the two at a time']]){
    const info=panel.getByTestId(tip);
    const words=panel.getByTestId(`${tip}-panel`);
    await info.click();await expect(words).toContainText(says);
    await page.keyboard.press('Escape');await expect(words).toHaveCount(0);await expect(panel).toBeVisible();
    await info.focus();await page.keyboard.press('Enter');await expect(words).toBeVisible();
    await page.keyboard.press('Enter');await expect(words).toHaveCount(0);
  }
  await panel.getByTestId('obs-scenes-switch').click();
  await expect(panel.getByTestId('obs-scene-none')).toBeVisible();
  await expect(panel.getByTestId('playout-panel-browser')).toBeVisible();
  await expect(panel.getByTestId('overlay-dock-row')).toHaveCount(1);
  await expect(panel.getByTestId('obs-dock-row')).toHaveCount(0);
  await expect(panel.getByTestId('obs-multiview-row')).toHaveCount(0);
  await page.keyboard.press('Escape');
  // Settings holds the whole production's link and file too; before the first publish they wait.
  let dialog=await openSettings(page);
  await expect(dialog.getByTestId('settings-output-url')).toHaveText('Available after publishing');
  await expect(dialog.getByTestId('settings-output-copy')).toBeDisabled();
  await expect(dialog.getByTestId('settings-output-template')).toBeDisabled();
  await dialog.getByTestId('playout-settings-close').click();

  await publishProduction(page);
  await openPanel();
  // No scene: the panel's row copies the whole production's link and downloads its template file.
  const whole=(await panel.getByTestId('output-url').textContent())!;
  expect(whole.startsWith(base)).toBe(true);
  await panel.getByTestId('copy-output-url').click();
  await expect.poll(clipboard).toBe(whole);
  await expect(panel.getByTestId('copy-output-url')).toHaveText('Link copied');
  // The steps are the same after the first publish, and the link they name is the one copied.
  await panel.getByTestId('obs-overlay-toggle').click();
  await expect(panel.getByTestId('obs-overlay-steps').locator('li')).toHaveCount(4);
  await downloads(panel.getByTestId('download-output-embed'));
  await page.keyboard.press('Escape');

  // Desk becomes an OBS scene.
  const desk=await page.evaluate(async key=>{
    const S=await __noacgImport('/src/model/shows.ts');
    const cue=S.loadShows().find(s=>s.id===key)!.cues![0].id;
    const made=S.addFolderFromSelection(key,[cue],'Desk');if(!made.folderId)throw new Error(made.error??'no folder');
    const marked=S.setFolderObsScene(key,made.folderId,true);if(marked.error)throw new Error(marked.error);
    const failure=await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();if(failure)throw new Error(failure);
    return made.folderId;
  },id);
  await page.reload();
  await expect(page.getByTestId('production-page')).toBeVisible();
  await openPanel();
  // With a scene the Browser source row is gone; the scene row and the Live dock row copy their links.
  await expect(panel.getByTestId('playout-panel-browser')).toHaveCount(0);
  const row=panel.getByTestId('obs-scene-row').filter({hasText:'Desk'});
  await row.getByTestId('obs-scene-copy').click();
  await expect.poll(clipboard).toBe(`${base}&scene=${desk}`);
  await expect(row.getByTestId('obs-scene-copy')).toHaveText('Copied');
  // The scene links' own steps say how a score stays right on a Cut (#5466).
  const sceneSteps=panel.getByTestId('obs-scene-steps');
  await expect(sceneSteps).toHaveCount(0);
  await panel.getByTestId('obs-scene-steps-toggle').click();
  await expect(sceneSteps.locator('li')).toHaveText([/that scene's link/,/Add Existing to put the same source in your other OBS scenes too.*wholly outside the picture/,/a Cut can show the old picture first/]);
  await panel.getByTestId('obs-scene-steps-toggle').click();
  await panel.getByTestId('obs-dock-copy').click();
  // The permanent dock link (obs-scene-operations AC-9): one for every production.
  const dock=`${origin}/app#/dock`;
  await expect.poll(clipboard).toBe(dock);
  // The multiview's row copies its address and opens it in a tab of its own.
  const multiview=`${origin}/app#/multiview/${id}`;
  await panel.getByTestId('obs-multiview-copy').click();
  await expect.poll(clipboard).toBe(multiview);
  await expect(panel.getByTestId('obs-multiview-open')).toHaveAttribute('href',multiview);
  const [tab]=await Promise.all([page.context().waitForEvent('page'),panel.getByTestId('obs-multiview-open').click()]);
  await expect(tab).toHaveURL(multiview);
  // The tab has none of this page's stand-in backend, so it can only name the production it opened.
  await expect(tab.getByTestId('multiview-page-title')).toContainText('Output proof');
  await tab.close();
  await page.keyboard.press('Escape');

  // In Playout settings: the whole production's link as the panel gave it, its copy and its file.
  dialog=await openSettings(page);
  await expect(dialog.getByTestId('settings-output-url')).toHaveText(whole);
  await dialog.getByTestId('settings-output-copy').click();
  await expect.poll(clipboard).toBe(whole);
  await downloads(dialog.getByTestId('settings-output-template'));
  await expect(dialog.getByTestId('settings-obs-scene-link')).toHaveText(`${base}&scene=${desk}`);
  await expect(dialog.getByTestId('settings-obs-multiview-link')).toHaveText(multiview);
  await dialog.getByTestId('settings-obs-multiview-copy').click();
  await expect.poll(clipboard).toBe(multiview);
  await dialog.getByTestId('playout-settings-close').click();

  // Each address opens what it names.
  await opensOutput(whole);
  await opensOutput(`${base}&scene=${desk}`);

  // A production that also feeds another playout system: CasparCG on, the browser source in
  // settings is still the one the panel gave, and its file still downloads.
  await setCasparSwitch(page,true);
  await page.keyboard.press('Escape');
  dialog=await openSettings(page);
  await expect(dialog.getByTestId('settings-output-url')).toHaveText(whole);
  await downloads(dialog.getByTestId('settings-output-template'));
  await dialog.getByTestId('playout-settings-close').click();

  // Scenes off again: the panel is as it was, Browser source row and all.
  await openPanel();
  await panel.getByTestId('obs-scenes-switch').click();
  const ask=panel.getByTestId('obs-scenes-off-confirm');
  if(await ask.isVisible())await ask.click();
  await expect(panel.getByTestId('playout-panel-browser')).toBeVisible();
  await expect(panel.getByTestId('obs-dock-row')).toHaveCount(0);
  await expect(panel.getByTestId('obs-multiview-row')).toHaveCount(0);
  await downloads(panel.getByTestId('download-output-embed'));
  await page.keyboard.press('Escape');

  // The permanent dock link (obs-scene-operations AC-9): signed in with no pick, the account's
  // published productions; the pick opens the dock, and a reload opens it again with no list. The
  // configured walk is e2e/configured/panel-lease.spec.ts. A link naming the production still opens it.
  await page.goto(dock);
  const choice=page.locator(`[data-testid="dock-home-choice"][data-id="${id}"]`);
  await expect(choice).toContainText('Output proof');
  await expect(choice).toContainText('Personal');
  await expect(page.getByTestId('dock-home-why')).toHaveText(/^Only published productions are listed/);
  await choice.click();
  await expect(page.getByTestId('dock-title')).toHaveText('Output proof');
  await expect(page.getByTestId('dock-switch')).toBeVisible();
  // Reopened while the list cannot be read (OBS before the network): it says so, then reads again by
  // itself and opens the pick with no press.
  b.failList=Infinity;
  await page.reload();
  await expect(page.getByTestId('dock-home-list-failed')).toBeVisible({ timeout: 15_000 });
  b.failList=0;
  await expect(page.getByTestId('dock-title')).toHaveText('Output proof', { timeout: 15_000 });
  await expect(page.getByTestId('dock-home-list')).toHaveCount(0);
  await page.goto(`${dock}/${id}`);
  await expect(page.getByTestId('live-dock')).toBeVisible();
  await expect(page.getByTestId('dock-title')).toHaveText('Output proof');
  await expect(page.getByTestId('dock-switch')).toHaveCount(0);
});

/** Hold the page's frames, and with `limit` also the 100 ms after which `afterPaint` starts without one. */
async function holdFrames(page:Page) {
  await page.addInitScript(()=>{
    if(window.top!==window)return;
    const w=window as unknown as {__hold:(limit:boolean)=>void;__release:()=>void};
    const frame=window.requestAnimationFrame.bind(window),timer=window.setTimeout.bind(window);
    let frames=false,limits=false,kept:(()=>void)[]=[];
    window.requestAnimationFrame=cb=>{if(!frames)return frame(cb);kept.push(()=>frame(cb));return 0;};
    window.setTimeout=((run:TimerHandler,ms?:number,...rest:unknown[])=>{
      if(!limits||ms!==100||typeof run!=='function')return timer(run,ms,...rest);
      kept.push(()=>timer(run,0,...rest));return 0;
    }) as typeof window.setTimeout;
    w.__hold=limit=>{frames=true;limits=limit;};
    w.__release=()=>{frames=limits=false;const now=kept;kept=[];now.forEach(go=>go());};
  });
}
const hold=(page:Page,limit=true)=>page.evaluate(on=>(window as unknown as {__hold:(limit:boolean)=>void}).__hold(on),limit);
const release=(page:Page)=>page.evaluate(()=>(window as unknown as {__release:()=>void}).__release());
/** A design edit of a published graphic: what only Publish changes sends. */
async function editDesign(page:Page,id:string,mark:string) {
  await page.evaluate(async key=>{const S=await __noacgImport('/src/model/shows.ts');const g=S.loadShows().find(x=>x.id===key.id)!.graphics[0];S.addGraphicToShow(key.id,{...g.template,name:g.name,css:`${g.template.css}\n/* ${key.mark} */`},{graphicId:g.graphicId??null});await (await __noacgImport('/src/model/durableStore.ts')).commitDurableWrites();},{id,mark});
}
/** Every write of a published production, and every command, in the order the page sent them. */
function sent(page:Page) {
  const all:{what:'publish'|'command';body:string;id:string}[]=[];
  page.on('request',(r:Request)=>{
    const url=new URL(r.url()),body=r.postData()??'';
    if(url.pathname.endsWith('/control_shows')&&/^(POST|PATCH)$/.test(r.method()))all.push({what:'publish',body,id:(url.searchParams.get('id')??'').replace('eq.','')});
    else if(/\/rpc\/.*(send|command)/.test(url.pathname))all.push({what:'command',body,id:url.pathname});
  });
  return all;
}

// A PRESS ON PUBLISH IS ANSWERED BEFORE ITS WORK (docs/PLAYOUT_DASHBOARD.md §1b).
test('Publish changes says Publishing before anything is sent, sends what is true when it starts, and holds up no Take or Out',async({page})=>{
  const b=backend();await account(page,b);await holdFrames(page);const id=await seed(page);
  await publishProduction(page);
  await page.keyboard.press('Escape');
  await editDesign(page,id,'before the press');
  const press=page.getByTestId('production-publish-changes'),status=page.getByTestId('production-status');
  // A sample name would make Take ask first.
  await page.locator('.pd-cue').first().click();
  await page.getByLabel('F0 · Name').fill('Ada Berg');
  await expect(press).toBeEnabled();
  const calls=sent(page),commands=()=>calls.filter(c=>c.what==='command').length;
  await hold(page);
  await press.click();
  await expect(status).toContainText('Publishing…');
  await editDesign(page,id,'in the wait');
  await page.getByTestId('verb-take').click();
  await expect.poll(commands).toBe(1);
  await page.getByTestId('verb-out-all').click();
  await expect.poll(commands).toBe(2);
  expect(calls.filter(c=>c.what==='publish'),'nothing is published before the answer is drawn').toEqual([]);
  // Text typed in the wait, released before its own save is due (300 ms).
  await page.getByLabel('F0 · Name').fill('Grace Berg');
  await release(page);
  await expect(press).toHaveCount(0,{timeout:30_000});
  await expect(status).not.toContainText('Publishing…');
  const writes=calls.filter(c=>c.what==='publish');
  expect(writes).toHaveLength(1);
  expect(writes[0].body).toContain('in the wait');
  expect(writes[0].body).toContain('Grace Berg');
});

test('Publish starts on a page that draws no frames, and a failure gives the button back',async({page})=>{
  const b=backend();await account(page,b);await holdFrames(page);const id=await seed(page);
  await publishProduction(page);
  await page.keyboard.press('Escape');
  const press=page.getByTestId('production-publish-changes'),note=page.getByTestId('production-note'),calls=sent(page);
  // Frames that never come: the limit starts it. Then hidden, which waits for neither.
  await editDesign(page,id,'no frames');
  await hold(page,false);await press.click();
  await expect.poll(()=>calls.length,{timeout:30_000}).toBe(1);
  await release(page);await expect(press).toHaveCount(0,{timeout:30_000});
  await editDesign(page,id,'hidden');
  await expect(press).toBeEnabled();
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});});
  await hold(page);await press.click();
  await expect.poll(()=>calls.length,{timeout:30_000}).toBe(2);
  await page.evaluate(()=>{delete (document as unknown as {hidden?:boolean}).hidden;});
  await release(page);await expect(press).toHaveCount(0,{timeout:30_000});
  // Refused by the server, then broken on the page before anything is sent.
  await editDesign(page,id,'refused');
  b.failPublish=true;await press.click();
  await expect(note).toContainText('Publish failed: Publish refused for test');
  await page.getByTestId('production-status').click();
  await expect(page.getByTestId('production-status-panel')).toContainText('The production did not publish');
  await page.keyboard.press('Escape');
  await expect(press).toBeEnabled();
  b.failPublish=false;const before=calls.length;
  await page.evaluate(()=>{const timer=window.setTimeout;Object.assign(window,{__mend:()=>{window.setTimeout=timer;}});window.setTimeout=((run:TimerHandler,ms?:number,...rest:unknown[])=>{if(ms!==100)return timer(run,ms,...rest);throw new Error('Broken before sending');}) as typeof window.setTimeout;});
  await press.click();
  await expect(note).toContainText('Publish failed: Broken before sending');
  await page.evaluate(()=>(window as unknown as {__mend:()=>void}).__mend());
  await expect(page.getByTestId('production-status')).not.toContainText('Publishing…');
  await expect(press).toBeEnabled();
  expect(calls).toHaveLength(before);
});

test('a first Publish pressed twice on the Audience page and then left publishes that production once',async({page})=>{
  const b=backend();await account(page,b);await seedSettings(page);const bridge=await fakeBridge(page);await holdFrames(page);
  const other=await seed(page),id=await seed(page);
  await setCasparSwitch(page,true);
  await page.goto('/app#/production/'+id+'/audience');
  const calls=sent(page),press=page.getByTestId('join-publish');
  await hold(page);
  await press.click();await press.click();
  await page.evaluate(to=>{location.hash='#/production/'+to;},other);
  await expect(press).toHaveCount(0);
  expect(calls).toEqual([]);
  await release(page);
  await expect.poll(async()=>(await record(page,id)).hostedSlug,{timeout:30_000}).toBe('control-'+id);
  expect(calls.filter(c=>c.what==='publish').map(c=>JSON.parse(c.body).id)).toEqual([id]);
  await expect(page.getByTestId('production-status')).toHaveAttribute('data-started','false');
  expect((await record(page,other)).hostedSlug).toBeUndefined();
  expect(bridge.actions).toEqual([]);
});

test('signed out, Publish opens the sign-in dialog and says nothing of publishing',async({page})=>{
  const b=backend();await account(page,b,false);await seed(page);
  const calls=sent(page);
  await page.getByTestId('production-publish').click();
  await expect(page.getByRole('dialog',{name:'Sign in'})).toBeVisible();
  await expect(page.getByTestId('production-status')).not.toContainText('Publishing…');
  expect(calls).toEqual([]);
});
