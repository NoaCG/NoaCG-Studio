// NoaCG Studio's own doors (api/_lib/me/) over a store in memory, for the real `noacg` command: without an account and
// without the internet. For delivery.mjs and whole-shows.mjs. The page that reads and checks a graphic (/bridge) is the caller's.
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { keepSignInIn } from '../src/agents.mjs';
import { mustBeListed, readBy } from '../scripts/listed.mjs';

const repository = fileURLToPath(new URL('../..', import.meta.url));
const { build } = createRequire(path.join(repository, 'cli', 'package.json'))('esbuild');

/** Studio's own source as one file. What it takes from the internet or an account is not a part of this.
 *  @param {string} outfile */
export async function made(contents, outfile, more) {
  const { metafile } = await build({
    stdin: { contents, resolveDir: repository, loader: 'ts' }, bundle: true, outfile, logLevel: 'error', metafile: true, absWorkingDir: repository, ...more,
    plugins: [{ name: 'no-packages', setup(it) {
      it.onResolve({ filter: /^[^./]/ }, ({ path: name, kind }) => (kind === 'entry-point' || name.startsWith('node:') || name.startsWith('src/') ? undefined : { path: name, namespace: 'none' }));
      it.onLoad({ filter: /.*/, namespace: 'none' }, () => ({ contents: 'module.exports = {};' }));
    } }],
  });
  mustBeListed(readBy(metafile, repository).filter((one) => /^(src|api)\//.test(one)), repository);
  return outfile;
}

/**
 * @param {string} root a folder for what this writes
 * @param {(pathname: string) => [type: string, content: string | Buffer] | null} page what the site answers besides the doors
 */
export async function studioDoors(root, page) {
  const api = await import(pathToFileURL(await made(`
    export { createGraphicSetsHandler as sets } from './api/_lib/me/graphicSets';
    export { createDeliveryPlanHandler as plan } from './api/_lib/me/deliveryPlan';
    export { createDeliveriesHandler as deliveries } from './api/_lib/me/deliveries';
    export { createProductionsHandler as productions } from './api/_lib/me/productions';
    export { createGraphicReplaceHandler as replace } from './api/_lib/me/graphicReplace';
    export { createAgentKeysHandler as keys } from './api/_lib/me/agentKeys';
    export { memoryAgentAccessStore as memory } from './api/_lib/agentAccessStore';
    export { memoryMediaStore as media } from './api/_lib/me/mediaStore';
    export { sha256 } from './api/_lib/http';
    export { AGENT_KEY_PREFIX as prefix } from './src/entitlements/permissions';
  `, path.join(root, 'api.mjs'), { format: 'esm', platform: 'node' })));

  Object.assign(process.env, { AGENT_SAVE_RATE_MAX: '1000', AGENT_SAVE_USER_RATE_MAX: '1000', AGENT_DELIVERIES_RATE_MAX: '1000', AGENT_KEYS_RATE_MAX: '1000' });
  const USER = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
  const KEY = `${api.prefix}${'ab'.repeat(32)}`;
  const store = api.memory();
  await store.createKey({ userId: USER, name: 'Creator', keyHash: api.sha256(KEY), prefix: 'a', scopes: ['graphics:create', 'productions:create', 'productions:edit', 'productions:read', 'graphics:update'] });
  store.emails.set(USER, 'maker@example.test');
  const deps = { store, configured: () => true, ...(api.media && { media: api.media() }) };
  // Nothing is on air here.
  const row = ({ id, name, body }) => ({ id, name, updatedAt: body.updatedAt ?? '', brandId: null, graphics: body.graphics, cues: body.cues, folders: body.folders, bindings: body.bindings });
  const listed = () => store.productions.filter(({ id }) => !store.deletedProductions.has(id)).map(row);
  const productions = { productions: async () => ({ productions: listed(), teams: [] }), production: async (_, id) => listed().find((one) => one.id === id) ?? null, air: async () => [], airWithReports: async () => [] };
  const doors = { 'graphic-sets': api.sets(deps), 'delivery-plan': api.plan(deps), deliveries: api.deliveries(deps), 'agent-keys': api.keys(deps), productions: api.productions({ ...deps, productions }), 'graphic-replace': api.replace(deps) };
  /** What comes in by its door. While `away`, what is sent arrives and every answer is lost. */
  const it = { store, came: [], away: false, close: () => { site.close(); site.closeAllConnections(); } };
  const site = http.createServer(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://site');
    const own = page(pathname);
    if (own) { response.writeHead(200, { 'content-type': own[0] }).end(own[1]); return; }
    const name = /^\/api\/me\/([^/]+)$/.exec(pathname)?.[1];
    if (!doors[name]) { response.writeHead(404, { 'content-type': 'application/json' }).end('{}'); return; }
    const body = [];
    for await (const part of request) body.push(part);
    it.came.push(name);
    const answer = await doors[name].fetch(new Request(`${process.env.NOACG_URL}${request.url}`, { method: request.method, headers: { ...request.headers }, ...(body.length && { body: Buffer.concat(body) }) }));
    if (it.away && !['delivery-plan', 'agent-keys'].includes(name)) { response.destroy(); return; }
    response.writeHead(answer.status, { 'content-type': 'application/json' }).end(await answer.text());
  });
  await new Promise((resolve) => { site.listen(0, '127.0.0.1', resolve); });
  process.env.NOACG_URL = `http://127.0.0.1:${site.address().port}`;
  fs.mkdirSync(path.join(root, 'signin'));
  fs.writeFileSync(path.join(root, 'signin', 'credentials.json'), JSON.stringify({ version: 1, deployments: { [process.env.NOACG_URL]: { key: KEY, prefix: 'a', name: 'Creator', savedAt: new Date().toISOString() } } }), { mode: 0o600 });
  keepSignInIn(path.join(root, 'signin'));
  return it;
}
