// POST /api/render/complete — the WORKER's terminal report, authorized by the per-job
// worker secret (distinct from the browser's job token: the browser can never forge
// completion, the worker can never cancel or probe). Records the job and stops its executor
// when no browser is polling: sandbox-job.mjs POSTs here after its upload, or its failure.
// Whichever of this and a status poll comes first ends the job; the other changes nothing.
// The local executor's worker does not report: the status reconciler reads its files.

import { RENDER_CONFIG } from '../../../src/render/limits.js';
import type { JobError } from '../../../src/render/types.js';
import { getExecutor } from '../executor.js';
import { apiError, json, methodGuard, readJson, secretMatches } from '../http.js';
import { getJobStore, type JobRecord } from '../jobStore.js';

interface CompleteBody {
  jobId?: string;
  ok?: boolean;
  blobUrl?: string;
  blobDownloadUrl?: string;
  bytes?: number;
  contentType?: string;
  error?: JobError;
}

export default {
  async fetch(req: Request): Promise<Response> {
    const guard = methodGuard(req, 'POST');
    if (guard) return guard;

    let body: CompleteBody;
    try {
      body = await readJson<CompleteBody>(req, 100_000);
    } catch {
      return apiError('invalid', 'bad request body', 400);
    }
    if (!body.jobId) return apiError('invalid', 'missing jobId', 400);

    const store = await getJobStore();
    const job = await store.get(body.jobId);
    const secret = req.headers.get('x-render-worker-secret');
    if (!job || !secretMatches(secret, job.workerSecretHash)) {
      return apiError('not_found', 'unknown job', 404);
    }

    let patch: Partial<JobRecord>;
    if (body.ok && body.blobUrl) {
      const expiresAt = Date.now() + RENDER_CONFIG.outputTtlMs[job.tier];
      patch = {
        state: 'complete',
        expiresAt,
        output: {
          url: body.blobUrl,
          downloadUrl: body.blobDownloadUrl ?? body.blobUrl,
          bytes: body.bytes ?? 0,
          contentType: body.contentType ?? 'application/octet-stream',
          expiresAt: new Date(expiresAt).toISOString(),
        },
      };
    } else {
      patch = { state: 'failed', error: body.error ?? { code: 'render_failed', message: 'render failed' } };
    }
    // Not endJob, which stops the executor even when the write fails: here the worker is alive to
    // send the report again, and its progress file is the only other record of the result.
    const ended = await store.update(job.id, patch, { guardNonTerminal: true });
    await (await getExecutor()).stop(ended ?? job);
    return json({ ok: true });
  },
};
