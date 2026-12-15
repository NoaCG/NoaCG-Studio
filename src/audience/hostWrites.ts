// THE HOST TAB'S WRITE RULES (docs/work-specs/host-page/spec.md, phase 1), pure so they are tested
// in Node (scripts/host-writes.test.mjs). Before this, the tab sent each graphics list the moment it
// changed (OLD behaviour: an older request landing last put the older list back on the server) and
// emptied the note box when a send finished (OLD behaviour: words typed meanwhile were lost).

/**
 * One write in flight, and only the newest value waiting behind it: every value after the first
 * is sent after the one before has answered, and values that arrive while one is in flight
 * collapse into the latest. So the server ends on the newest list whatever the network does.
 * `settled` hears each answer, `null` for a write that landed.
 */
export function latestWrites<T>(write: (value: T) => Promise<unknown>, settled: (error: Error | null) => void): (value: T) => void {
  let running = false;
  let waiting: { value: T } | null = null;
  const pump = async () => {
    running = true;
    while (waiting) {
      const { value } = waiting;
      waiting = null;
      try {
        await write(value);
        settled(null);
      } catch (err) {
        settled(err as Error);
      }
    }
    running = false;
  };
  return (value: T) => {
    waiting = { value };
    if (!running) void pump();
  };
}

/** The note box after a send answers: emptied only while it still holds the text that was sent.
 *  A Clear (`sent` empty) never touches what is being typed. */
export function draftAfterSend(current: string, sent: string): string {
  return sent !== '' && current.trim() === sent ? '' : current;
}
