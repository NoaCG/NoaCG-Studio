/**
 * Just enough IndexedDB for the durable store: one object store, transactions that complete on a
 * later task, and a switch that makes the next library move's transaction abort.
 */
export function fakeIndexedDb() {
  const data = new Map();
  const control = { failNextMove: false, data };
  const later = (fn) => setTimeout(fn, 0);
  const db = {
    objectStoreNames: { contains: () => true },
    createObjectStore: () => {},
    close: () => {},
    transaction: () => {
      const writes = [];
      let aborted = false, cursorRequested = false;
      const tx = {
        error: null,
        abort: () => { aborted = true; },
        objectStore: () => ({
          get: (key) => {
            const request = { result: undefined };
            later(() => { request.result = data.get(key); request.onsuccess?.(); });
            return request;
          },
          put: (value, key) => { writes.push([key, value]); },
          delete: (key) => { writes.push([key, undefined]); },
          openCursor: () => {
            cursorRequested = true;
            const request = { result: null };
            later(() => request.onsuccess?.());
            return request;
          },
        }),
      };
      later(() => later(() => {
        if (cursorRequested && control.failNextMove) {
          control.failNextMove = false;
          aborted = true;
        }
        if (aborted) { tx.error = new Error('aborted'); tx.onabort?.(); return; }
        for (const [key, value] of writes) value === undefined ? data.delete(key) : data.set(key, value);
        tx.oncomplete?.();
      }));
      return tx;
    },
  };
  const indexedDB = {
    open: () => {
      const request = { result: db };
      later(() => { request.onupgradeneeded?.(); request.onsuccess?.(); });
      return request;
    },
  };
  return { indexedDB, control };
}
