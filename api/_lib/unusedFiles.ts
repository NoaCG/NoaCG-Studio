// Deletes the stored files nothing has used for 30 days (#4047). The database decides which they are:
// `unused_files_due` (migration 0181) lists them from that night's check, checked again against every
// row written since. Only the Storage API removes a file's bytes, so this half runs here.

const BUCKET = 'user-assets';
/** Names asked for and removed at a time, so each file is checked moments before it goes. */
export const BATCH = 50;
/** At most this many batches a night: a mistake in the check then costs a little, not everything. */
export const BATCHES = 10;

export interface UnusedFilesDb {
  rpc(name: 'unused_files_due', args: { p_limit: number }): PromiseLike<{ data: unknown; error: { message: string } | null }>;
  storage: {
    from(bucket: string): { remove(names: string[]): Promise<{ data: unknown[] | null; error: { message: string } | null }> };
  };
}

/** How many files were removed. Throws on a refusal, with what was removed before it kept. */
export async function deleteUnusedFiles(db: UnusedFilesDb): Promise<number> {
  let removed = 0;
  for (let i = 0; i < BATCHES; i++) {
    const due = await db.rpc('unused_files_due', { p_limit: BATCH });
    if (due.error) throw new Error(`unused_files_due failed: ${due.error.message}`);
    const names = Array.isArray(due.data) ? due.data.filter((n): n is string => typeof n === 'string') : [];
    if (names.length === 0) break;
    const gone = await db.storage.from(BUCKET).remove(names);
    if (gone.error) throw new Error(`Storage remove failed: ${gone.error.message}`);
    removed += gone.data?.length ?? 0;
    // Files still there would be answered again: leave them for tomorrow.
    if ((gone.data?.length ?? 0) < names.length) break;
  }
  return removed;
}
