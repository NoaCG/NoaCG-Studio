// THE FILES BEHIND A DELIVERY that is too large for one request (docs/AGENT_SAVE.md §13): the
// caller's own folder of the private `user-assets` bucket, the one the studio's sync already fills
// (src/backend/assets.ts), read and written with the service role.
//
// THE SERVICE ROLE IS NOT HELD BY THE STORAGE POLICIES, so what they enforce for a signed-in browser
// is enforced here instead: only the caller's own folder is named, and nothing is written past the
// account's ceiling in `storage_quotas` (0039) or a team's (0106). A total that cannot be read
// refuses the write. The one ceiling not repeated is the whole bucket's: no query within reach of
// the service role answers it.

import { serviceRoleDb } from '../agentAccessStore.js';

const BUCKET = 'user-assets';
/** The bucket's own ceiling for one file (0076), which Storage enforces; said early here. */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
/** `team_assets_within_quota` (0106). */
export const TEAM_BYTES = 200 * 1024 * 1024;

export interface StoredFile {
  name: string;
  bytes: number;
  createdAt: string;
}

export interface MediaStore {
  /** Everything under one folder; names are relative to it. */
  list(folder: string): Promise<StoredFile[]>;
  /** What one account may hold, in bytes. */
  accountLimit(): Promise<number>;
  /** A stored file's 32-bit content name, null for a file stored without one; undefined: no file. */
  shortName(key: string): Promise<string | null | undefined>;
  read(key: string): Promise<Uint8Array | null>;
  write(key: string, bytes: Uint8Array, type: string, shortName?: string): Promise<void>;
  copy(from: string, to: string): Promise<void>;
  remove(keys: string[]): Promise<void>;
}

const PAGE = 1000;

export function supabaseMediaStore(): MediaStore {
  const bucket = async () => (await serviceRoleDb()).storage.from(BUCKET);
  const gone = (error: unknown): boolean => {
    const e = error as { statusCode?: unknown; status?: unknown; message?: unknown } | null;
    return String(e?.statusCode) === '404' || e?.status === 404 || /not.?found/i.test(String(e?.message ?? ''));
  };
  const list = async (folder: string): Promise<StoredFile[]> => {
    const files: StoredFile[] = [];
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await (await bucket()).list(folder, { limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } });
      if (error) throw new Error(`storage list: ${error.message}`);
      for (const entry of data ?? []) {
        // A row without an id is a folder: what is inside it counts too.
        if (!entry.id) files.push(...(await list(`${folder}/${entry.name}`)).map((f) => ({ ...f, name: `${entry.name}/${f.name}` })));
        else files.push({ name: entry.name, bytes: Number((entry.metadata as { size?: unknown } | null)?.size) || 0, createdAt: String(entry.created_at ?? '') });
      }
      if ((data ?? []).length < PAGE) return files;
    }
  };
  return {
    list,
    async accountLimit() {
      const { data, error } = await (await serviceRoleDb()).from('storage_quotas').select('per_owner_bytes').eq('bucket', BUCKET).single();
      const limit = Number((data as { per_owner_bytes?: unknown } | null)?.per_owner_bytes);
      if (error || !(limit > 0)) throw new Error(`storage quota: ${error?.message ?? 'no limit is set'}`);
      return limit;
    },
    async shortName(key) {
      const { data, error } = await (await bucket()).info(key);
      if (error) {
        if (gone(error)) return undefined;
        throw new Error(`storage info: ${error.message}`);
      }
      const short = (data?.metadata as { short?: unknown } | undefined)?.short;
      return typeof short === 'string' ? short : null;
    },
    async read(key) {
      const { data, error } = await (await bucket()).download(key);
      if (data) return new Uint8Array(await data.arrayBuffer());
      if (gone(error)) return null;
      throw new Error(`storage read: ${error?.message ?? 'no answer'}`);
    },
    async write(key, bytes, type, shortName) {
      const { error } = await (await bucket()).upload(key, bytes, { contentType: type, upsert: true, ...(shortName ? { metadata: { short: shortName } } : {}) });
      if (error) throw new Error(`storage write: ${error.message}`);
    },
    async copy(from, to) {
      const { error } = await (await bucket()).copy(from, to);
      if (error) throw new Error(`storage copy: ${error.message}`);
    },
    async remove(keys) {
      if (!keys.length) return;
      const { error } = await (await bucket()).remove(keys);
      if (error) throw new Error(`storage remove: ${error.message}`);
    },
  };
}

/** The store with no network, for tests. */
export function memoryMediaStore(limit = 50 * 1024 * 1024, now: () => Date = () => new Date()): MediaStore & { files: Map<string, { bytes: Uint8Array; type: string; short?: string; createdAt: string }> } {
  const files = new Map<string, { bytes: Uint8Array; type: string; short?: string; createdAt: string }>();
  return {
    files,
    async list(folder) {
      return [...files].filter(([key]) => key.startsWith(`${folder}/`)).map(([key, f]) => ({ name: key.slice(folder.length + 1), bytes: f.bytes.byteLength, createdAt: f.createdAt }));
    },
    async accountLimit() { return limit; },
    async shortName(key) {
      const f = files.get(key);
      return f ? f.short ?? null : undefined;
    },
    async read(key) { return files.get(key)?.bytes ?? null; },
    async write(key, bytes, type, short) { files.set(key, { bytes, type, ...(short ? { short } : {}), createdAt: now().toISOString() }); },
    async copy(from, to) { files.set(to, files.get(from)!); },
    async remove(keys) { for (const key of keys) files.delete(key); },
  };
}
