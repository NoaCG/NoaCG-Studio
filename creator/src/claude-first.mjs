// Runs in the adapter's program before the adapter does. Anthropic's own code finds the settings of a company in every
// place that Claude Code reads. Creator looked in those it knows (company.mjs). This one also knows the ones to come.
import fs from 'node:fs';
import { harmless, STOPS } from './company.mjs';

const stop = (place) => {
  fs.writeSync(2, `${STOPS}${place}\n`);
  process.exit(78);
};
try {
  const { resolveSettings } = await import('@anthropic-ai/claude-agent-sdk');
  const { sources, machinePolicy } = await resolveSettings({ settingSources: [] });
  const unread = machinePolicy?.didNotLoad;
  if (unread?.length) stop(`the ${unread.join(' and ')} of this computer, which could not be read`);
  const found = sources.find(({ source, settings }) => source === 'managed' && !harmless(settings));
  if (found) stop(found.path ?? { remote: 'the Claude Console of the key', plist: 'a profile of this Mac', hklm: 'the registry of Windows', hkcu: 'the registry of Windows' }[found.policyOrigin] ?? 'the settings for this computer');
} catch (error) {
  stop(`settings that could not be read (${error?.code ?? error?.name})`);
}
