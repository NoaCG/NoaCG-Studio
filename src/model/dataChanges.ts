// HOW MANY CHANGES THE STORES HAVE ANNOUNCED (`spx-data-changed`) since the app loaded.
//
// A page reads the store while it renders and listens only once it has mounted. The page being left
// saves what is still typed as it unmounts, which is between the two, so its announcement reaches no
// listener. A page that takes the count with its first read and compares it when it starts to listen
// knows that it must read again.
//
// Counted from load, so this module must be imported by the page that asks, not on demand.

let changes = 0;
if (typeof window !== 'undefined') window.addEventListener('spx-data-changed', () => { changes += 1; });

export const dataChangeCount = (): number => changes;
