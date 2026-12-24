/** What the faked server holds and can do: every clip and sound of the show, and OSC. */
export const SERVER = {
  features: ['state', 'playback', 'sequence', 'osc'],
  list: [
    { name: 'ELECTION/OPENING', kind: 'movie', frames: 1000, fps: 25 }, { name: 'ELECTION/LONG_COUNT', kind: 'movie', frames: 3750, fps: 25 }, { name: 'ELECTION/FIRST_VOTERS', kind: 'movie', frames: 3000, fps: 25 },
    { name: 'ELECTION/OPENING_MUSIC', kind: 'audio', frames: 1500, fps: 25 }, { name: 'ELECTION/CLOSING_MUSIC', kind: 'audio', frames: 2250, fps: 25 },
  ],
};
