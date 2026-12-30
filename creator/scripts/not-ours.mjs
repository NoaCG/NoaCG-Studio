// Creator may not work with a person's Claude plan, so nothing that could do it goes out.
import fs from 'node:fs';

/** Stops the packing when such a package is there, also below another one. */
export function refuseNotOurs(modules) {
  const kept = fs.readdirSync(modules, { recursive: true }).filter((file) => /(^|[\\/])(@anthropic-ai|claude-agent-acp)$/.test(file));
  if (kept.length) throw new Error(`These may not go out with Creator: ${kept.join(', ')}`);
}
