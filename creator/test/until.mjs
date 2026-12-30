import assert from 'node:assert/strict';

/**
 * Waits until something is so, and says what never was. By the clock, as the window's own tests do it:
 * a number of looks ended after about five seconds, and an agent on a busy Windows machine has started
 * later than that (#5005). `how` tells how far it got.
 */
export async function until(what, how = () => '', seconds = 25) {
  for (const end = Date.now() + seconds * 1000; !await what();) {
    if (Date.now() >= end) assert.fail(`After ${seconds} seconds this was still not so: ${what}\n${JSON.stringify(await (async () => how())().catch(String), null, 1)}`);
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
}
