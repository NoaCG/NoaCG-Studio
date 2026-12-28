// guards: src/components/home/strayPress.ts
//
// A quick press after Unpin never reaches what moved up into its place (src/components/home/strayPress.ts).
import test from 'node:test';
import assert from 'node:assert/strict';

/** A page of one button at 100,100 to 140,130. `press` and `key` say whether the page got the event. */
async function page(t) {
  const listeners = new Map();
  const body = {};
  const before = [globalThis.window, globalThis.document];
  globalThis.window = {
    addEventListener: (type, listen) => listeners.set(type, listen),
    removeEventListener: (type) => listeners.delete(type),
  };
  globalThis.document = { body, activeElement: body };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => ([globalThis.window, globalThis.document] = before));
  const { holdPlaceOf } = await import('../src/components/home/strayPress.ts');
  const button = {
    isConnected: true,
    top: 100,
    getBoundingClientRect() { return { left: 100, right: 140, top: this.top, bottom: this.top + 30 }; },
    contains: (target) => target === button,
  };
  const send = (type, event) => {
    let through = true;
    listeners.get(type)?.({ preventDefault() {}, stopImmediatePropagation() { through = false; }, ...event });
    return through;
  };
  return {
    button,
    listeners,
    hold: (at) => holdPlaceOf(button, at),
    press: (timeStamp, place = {}) => send('click', { detail: 1, clientX: 120, clientY: 115, target: {}, timeStamp, ...place }),
    key: (timeStamp, key = ' ') => send('keydown', { key, timeStamp }),
  };
}

test('what moved up under the pointer gets no press for a moment, and a press elsewhere goes at once', async (t) => {
  const p = await page(t);
  p.hold(0);
  p.button.isConnected = false;
  assert.equal(p.press(100), false);
  assert.equal(p.press(150, { clientX: 300 }), true, 'elsewhere');
  assert.equal(p.key(200), false, 'Space would be Take');
  assert.equal(p.key(210, 'n'), true, 'another key');
  assert.equal(p.press(790), false, 'the moment starts again with each press held back');
  assert.equal(p.press(1400), true, 'over');
  assert.equal(p.listeners.size, 0);
});

test('however fast the presses keep coming, the place works again after two seconds', async (t) => {
  const p = await page(t);
  p.hold(0);
  p.button.isConnected = false;
  for (let at = 200; at <= 2000; at += 200) assert.equal(p.press(at), false, `${at}`);
  assert.equal(p.press(2200), true);
  assert.equal(p.listeners.size, 0);
});

test('a pin press that moved nothing holds nothing back, Space included; one that moved its button does', async (t) => {
  const p = await page(t);
  p.hold(0);
  assert.equal(p.key(50), true);
  p.hold(100);
  p.button.top = 260;
  assert.equal(p.press(150), false);
});
