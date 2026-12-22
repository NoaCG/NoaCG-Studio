// Only this worker may contact a user-supplied score service. Never proxy it
// through the local agent server or grant network access to graphic frames.
import { readTour } from '../src/control/tourFeed';
self.onmessage = async ({ data }) => {
  try {
    self.postMessage({ tour: await readTour(data.url, data.base) });
  } catch (error) {
    self.postMessage({ error: (error as Error).message });
  }
};
