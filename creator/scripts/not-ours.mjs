// Anthropic's own code is not free software. A person who wants Claude gets it from Anthropic (src/part.mjs), so none of
// it goes out with Creator. The adapter that speaks with it is free software and does.
import fs from 'node:fs';

/** Stops the packing when some of it is there, also below another package. */
export function refuseNotOurs(modules) {
  const kept = fs.readdirSync(modules, { recursive: true }).filter((file) => /(^|[\\/])(@anthropic-ai|claude|claude\.exe)$/.test(file));
  if (kept.length) throw new Error(`These may not go out with Creator: ${kept.join(', ')}`);
}
