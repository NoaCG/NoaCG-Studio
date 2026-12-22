import type { BrowserContext, Page } from '@playwright/test';

// MAKING BROWSER STORAGE REFUSE A WRITE.
//
// The saved documents live in IndexedDB (src/model/durableStore.ts), whose quota on a test
// profile is measured in GIGABYTES. The old helper filled localStorage to the last few bytes
// and that is no longer possible in any reasonable time - so these specs now INJECT the
// refusal instead of provoking it.
//
// That is a deliberate step down in fidelity and worth naming: what is still pinned is that a
// refused write is announced, that the library keeps its last good copy, and that freeing room
// recovers - the behaviour the acceptance pass of 2026-08-06 found missing. What is no longer
// pinned is the browser's own quota arithmetic, which is exactly the thing this branch made
// two orders of magnitude less likely to matter.
//
// The switch is armed on `window`, and the wrapper is installed for the whole page: writes go
// through one `IDBObjectStore.prototype.put`, so flipping the flag mid-test needs no reload
// and freeing space is the same flag going back down.

const FLAG = '__noacgStorageFull';

/** Install the refusal switch. Must run BEFORE the first goto (it is an init script). Arm the
 *  CONTEXT for a flow that opens its own tab (a production's Data and Audience workspaces): a
 *  page's init script never reaches a tab it opens. */
export async function armStorageFailure(target: Page | BrowserContext): Promise<void> {
  await target.addInitScript(() => {
    // The WHOLE body is guarded: an init script also runs inside the sandboxed preview iframes
    // (allow-scripts with no allow-same-origin), where touching storage APIs can throw - and an
    // uncaught error there lands in the page-error listeners some specs assert empty.
    try {
      if (typeof IDBObjectStore === 'undefined') return;
      const realPut = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function put(this: IDBObjectStore, ...args: unknown[]) {
        if ((window as unknown as Record<string, unknown>).__noacgStorageFull) {
          const e = new Error('The browser storage quota is exhausted.');
          e.name = 'QuotaExceededError';
          throw e;
        }
        return (realPut as (...a: unknown[]) => IDBRequest).apply(this, args);
      } as typeof IDBObjectStore.prototype.put;
    } catch {
      /* nothing to install here */
    }
  });
}

/** From now on every durable write is refused, as a device with no room left would. */
export async function fillStorage(page: Page): Promise<void> {
  await page.evaluate((flag) => {
    (window as unknown as Record<string, unknown>)[flag] = true;
  }, FLAG);
}

/** Room freed - the next write must land, with no reload. */
export async function freeStorage(page: Page): Promise<void> {
  await page.evaluate((flag) => {
    (window as unknown as Record<string, unknown>)[flag] = false;
  }, FLAG);
}

/**
 * What is ACTUALLY ON DISK for a durable key - read straight out of IndexedDB, past the app
 * entirely.
 *
 * A spec that is about to reload must wait on THIS, not on `loadProject()`. The model reads the
 * durable store's synchronous mirror, which holds a write from the instant it is accepted, while
 * the database has it a moment later - so polling the model proves the app knows, never that a
 * fresh session would. That gap cost a real failure: `ai.spec.ts` watched the autosave slot fill,
 * reloaded, and got the first-visit wizard over an empty studio.
 *
 * Going through the raw database rather than a module export also sidesteps the ghost-instance
 * trap: a dynamic import in an evaluate can resolve a SECOND, unhydrated copy of the store
 * (e2e/AGENTS.md "Gotchas when writing a spec"), whose answer would be an empty and very
 * convincing lie.
 */
export async function durableValue(page: Page, key: string): Promise<string | null> {
  return page.evaluate(
    (k) =>
      new Promise<string | null>((resolve) => {
        let request: IDBOpenDBRequest;
        try {
          request = indexedDB.open('noacg-studio', 1);
        } catch {
          resolve(null);
          return;
        }
        request.onerror = () => resolve(null);
        request.onsuccess = () => {
          const db = request.result;
          try {
            const get = db.transaction('kv', 'readonly').objectStore('kv').get(k);
            get.onsuccess = () => resolve(typeof get.result === 'string' ? get.result : null);
            get.onerror = () => resolve(null);
          } catch {
            resolve(null); // no store yet - nothing has been written
          }
        };
      }),
    key,
  );
}

/**
 * Refuse the NEXT save under one key, once, while saves of another document keep landing beside it
 * for a moment. A surface that waits for every pending save hears that the others landed after the
 * refusal has already been handed to the app's general notice, and reads its own save as landed
 * (#1360).
 */
export async function refuseNextSave(page: Page, refused: string): Promise<void> {
  await page.evaluate(async (refusedKey) => {
    const { durable } = await __noacgImport('/src/model/durableStore.ts');
    const beside = refusedKey === 'spx-gfx-looks' ? 'spx-gfx-video-saved' : 'spx-gfx-looks';
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function refuseOnce(this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      if (!String(key).startsWith(refusedKey)) return put.call(this, value, key);
      IDBObjectStore.prototype.put = put;
      const { db } = this.transaction;
      const { name } = this;
      // A steady row of saves rather than one: a refusal is known only after the store has read
      // back what it still holds, and that read waits behind every save queued before it.
      let left = 20;
      const save = () => {
        // Saves run one after another, so this transaction keeps the one queued behind it waiting.
        const busy = db.transaction(name, 'readwrite').objectStore(name);
        const until = performance.now() + 30;
        const hold = () => { if (performance.now() < until) busy.get('noacg-none').onsuccess = hold; };
        hold();
        durable.setItem(beside, durable.getItem(beside) ?? '[]');
        left -= 1;
        if (left > 0) setTimeout(save, 15);
      };
      save();
      throw new DOMException('The browser storage quota is exhausted.', 'QuotaExceededError');
    };
  }, refused);
}

/** `refuseNextSave` for a production. */
export const refuseNextProductionSave = (page: Page): Promise<void> => refuseNextSave(page, 'spx-gfx-shows');
