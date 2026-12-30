import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { RenderManifest } from '../../src/render/manifest.js';
import renderRoutes from '../render/[...path].js';
import { localOutputPath } from './executor.js';
import { REF_PREFIX, SandboxExecutor, type SandboxLike } from './executorSandbox.js';
import { sha256 } from './http.js';
import { getJobStore, type JobRecord } from './jobStore.js';
import { launchJob } from './reconcile.js';

// A render nobody polls (issue #5117). The real worker script runs with stand-ins for Remotion
// and Blob, started by the real executor, and reports to the real route over HTTP. No test here
// asks for the job's status, which is what a closed page means. The "machine" the route has to
// stop is a process recorded the way the local executor records its renders.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const repo = path.basename(root).startsWith('.tmp-api-runtime-') ? path.dirname(root) : root;
const WORKER = path.join('render-worker', 'sandbox-job.mjs');
const SANDBOX_JOB_DIR = '/vercel/sandbox/noacg-job';
const SECRET = 'worker-secret';
const BLOB_URL = 'https://blob.example/renders/x.mp4';

let server: Server;
let completeUrl: string;
let reports = 0;
/** Makes the job store fail its next write, as when the database does not answer for a moment. */
let storeFails = false;
/** Runs when a report arrives after the first. */
let onRetry = () => {};

before(async () => {
  // start() uploads the worker from beside the compiled tests; give it the real one.
  if (root !== repo) {
    mkdirSync(path.join(root, 'render-worker'), { recursive: true });
    copyFileSync(path.join(repo, WORKER), path.join(root, WORKER));
  }
  for (const name of ['SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'RENDER_EXECUTOR']) delete process.env[name];
  process.env.BLOB_READ_WRITE_TOKEN = 'test-token';
  server = createServer((req, res) => {
    void (async () => {
      reports += 1;
      if (reports > 1) onRetry();
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      if (storeFails) {
        storeFails = false;
        failNextWrite();
      }
      const answer = await renderRoutes.fetch(
        new Request(completeUrl, {
          method: req.method,
          headers: req.headers as Record<string, string>,
          body: Buffer.concat(chunks).toString('utf8'),
        }),
      ).catch(() => new Response('failed', { status: 500 }));
      res.statusCode = answer.status;
      res.end(await answer.text());
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  completeUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/render/complete`;
});

after(() => server.close());

function failNextWrite() {
  const jobs = (globalThis as { __noacgRenderJobs?: Map<string, JobRecord> }).__noacgRenderJobs!;
  jobs.set = () => {
    delete (jobs as Partial<typeof jobs>).set; // the Map's own method again
    throw new Error('render jobs update failed');
  };
}

function exited(child: ChildProcess): Promise<number | null> {
  return child.exitCode !== null || child.signalCode !== null
    ? Promise.resolve(child.exitCode)
    : new Promise((resolve) => child.once('exit', (code) => resolve(code)));
}

/** A job whose machine is a real idle process the local executor's stop can find. */
async function newJob(t: TestContext, over: Partial<JobRecord> = {}) {
  const now = Date.now();
  const id = `report-${Math.random().toString(36).slice(2)}`;
  const job: JobRecord = {
    id, principal: `ip:${id}`, userId: null, ipHash: id, tier: 'free', projectName: 'Lower third',
    jobTokenHash: 'x', workerSecretHash: sha256(SECRET), state: 'pending', format: 'mp4',
    width: 1920, height: 1080, fps: 25, scale: 1, totalFrames: 50, manifestHash: id,
    executorRef: null, deadlineAt: now + 600_000, expiresAt: null, output: null, error: null,
    progress: null, createdAt: now, updatedAt: now, ...over,
  };
  const machine = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const dir = path.dirname(localOutputPath(job));
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'pid'), String(machine.pid));
  t.after(() => {
    machine.kill();
    rmSync(dir, { recursive: true, force: true });
  });
  const store = await getJobStore();
  await store.create(job);
  return { job, machine, store };
}

/** Launch the job through the real executor into a directory standing in for the sandbox, run
 *  the worker to its end, and return its exit code and last progress file. */
async function render(t: TestContext, job: JobRecord, opts: { breakRender?: boolean } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'noacg-render-report-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const module = (name: string, source: string) => {
    const at = path.join(dir, 'node_modules', name);
    mkdirSync(at, { recursive: true });
    writeFileSync(path.join(at, 'package.json'), JSON.stringify({ name, type: 'module', exports: './index.js' }));
    writeFileSync(path.join(at, 'index.js'), source);
  };
  module('@vercel/blob', `export const put = async () => ({ url: '${BLOB_URL}' }); export const del = async () => {};`);
  module(
    '@remotion/renderer',
    `import { writeFileSync } from 'node:fs';
     export const ensureBrowser = async () => {};
     export const selectComposition = async () => ({ durationInFrames: 50 });
     export const renderMedia = async ({ outputLocation }) => {
       ${opts.breakRender ? "throw new Error('the graphic broke');" : "writeFileSync(outputLocation, 'video');"}
     };
     export const renderStill = renderMedia; export const renderFrames = renderMedia;`,
  );

  let worker: ChildProcess | undefined;
  const sandbox: SandboxLike = {
    name: 'sbx-report', persistent: false, runtime: 'node24',
    currentSession: () => { throw new Error('nobody polls in this test'); },
    update: async () => {},
    stop: async () => {},
    async writeFiles(files) {
      for (const file of files) {
        const at = path.join(dir, file.path);
        mkdirSync(path.dirname(at), { recursive: true });
        writeFileSync(at, file.content);
      }
    },
    async runCommand({ args, env }) {
      const local = args.map((arg) => arg.replace(SANDBOX_JOB_DIR, path.join(dir, 'noacg-job')));
      worker = spawn(process.execPath, local, { env: { ...process.env, ...env }, stdio: 'ignore' });
    },
  };
  const executor = new SandboxExecutor({
    provision: async () => ({ sandbox, addBundle: async () => {} }),
    get: async () => sandbox,
  });
  const manifest = { kind: 'html', projectName: job.projectName, fps: 25, output: { format: 'mp4' } } as unknown as RenderManifest;
  await launchJob(job, manifest, { workerSecret: SECRET, completeUrl }, await getJobStore(), executor);
  assert.ok(worker, 'the executor started the worker');
  const code = await exited(worker);
  const progressPath = path.join(dir, 'noacg-job', 'progress.json');
  assert.ok(existsSync(progressPath));
  return { code, progress: JSON.parse(readFileSync(progressPath, 'utf8')) as { state: string } };
}

test('a finished render nobody polls is recorded, frees its place and stops its machine', async (t) => {
  const { job, machine, store } = await newJob(t);

  const { code } = await render(t, job);

  assert.equal(code, 0);
  const stored = await store.get(job.id);
  assert.equal(stored?.state, 'complete');
  assert.equal(stored?.output?.url, BLOB_URL);
  assert.equal(stored?.output?.bytes, 5);
  assert.equal(stored?.output?.contentType, 'video/mp4');
  assert.ok((stored?.expiresAt ?? 0) > Date.now(), 'the sweep can delete the file later');
  assert.equal(stored?.executorRef, `${REF_PREFIX}sbx-report`);
  assert.equal(await store.countActive(job.principal), 0);
  await exited(machine);
});

test('a failed render nobody polls is recorded with its cause and stops its machine', async (t) => {
  const { job, machine, store } = await newJob(t);

  const { code } = await render(t, job, { breakRender: true });

  assert.equal(code, 1);
  const stored = await store.get(job.id);
  assert.equal(stored?.state, 'failed');
  assert.deepEqual(stored?.error, { code: 'render_failed', message: 'the graphic broke' });
  assert.equal(await store.countActive(job.principal), 0);
  await exited(machine);
});

test('a report the job store cannot record leaves the machine up to send it again', async (t) => {
  const { job, machine, store } = await newJob(t);
  let machineAtRetry: unknown = 'no retry';
  reports = 0;
  storeFails = true;
  onRetry = () => {
    machineAtRetry = machine.exitCode ?? machine.signalCode;
  };

  const { code, progress } = await render(t, job);

  assert.equal(code, 0);
  assert.equal(progress.state, 'complete', 'a poll could still have finished the job');
  assert.equal(reports, 2);
  assert.equal(machineAtRetry, null, 'the machine was still running when the report came again');
  assert.equal((await store.get(job.id))?.state, 'complete');
  await exited(machine);
});

/** Send one report by hand, as a late or foreign worker would. */
function report(body: Record<string, unknown>, secret = SECRET): Promise<Response> {
  return renderRoutes.fetch(
    new Request(completeUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-render-worker-secret': secret },
      body: JSON.stringify(body),
    }),
  );
}

test('a report after a cancel changes nothing', async (t) => {
  const { job, store } = await newJob(t);
  await store.update(job.id, { state: 'cancelled' });

  assert.equal((await report({ jobId: job.id, ok: true, blobUrl: BLOB_URL })).status, 200);

  const stored = await store.get(job.id);
  assert.equal(stored?.state, 'cancelled');
  assert.equal(stored?.output, null);
});

test('a report after a poll already finished the job leaves that result', async (t) => {
  const { job, store } = await newJob(t);
  const output = { url: 'first', downloadUrl: 'first', bytes: 1, contentType: 'video/mp4', expiresAt: null };
  await store.update(job.id, { state: 'complete', output });

  await report({ jobId: job.id, ok: false });

  const stored = await store.get(job.id);
  assert.equal(stored?.state, 'complete');
  assert.equal(stored?.output?.url, 'first');
});

test('a report with the wrong secret neither ends the job nor stops its machine', async (t) => {
  const { job, machine, store } = await newJob(t);

  assert.equal((await report({ jobId: job.id, ok: true, blobUrl: BLOB_URL }, 'guess')).status, 404);

  assert.equal((await store.get(job.id))?.state, 'pending');
  assert.equal(machine.exitCode ?? machine.signalCode, null);
});
