import { useEffect, useRef, useState, type ReactNode } from 'react';
import { trackEvent } from '../../../backend/events';
import type { Show } from '../../../model/shows';
import { STARTER_TILES } from '../../../model/basics';
import { fetchStarter, storeStarter } from '../../../packs/basicsFiles';
import { installPack, parsePack } from '../../../packs/graphicsPack';
import WizardConfirm from '../WizardConfirm';

// Duel Cup and Toon Cup are two looks of one set (packs/duel-cup), filled from the same sheet.
const cupKeywords = 'starcraft sc2 esports e-sports gaming tournament cup playoffs knockout versus players races terran zerg protoss maps google sheet excel';
const notConnected = (publisher: string) => `Drawn by NoaCG. Not connected to or endorsed by ${publisher}.`;
const sheetDetails = (folder: string, sheet: string, what: string, note: string) => <>
  <p>One Excel file or Google Sheet fills {what}. In Chrome or Edge on a computer, "Make my sheet" in the
    production's Data tab saves a filled example and connects it. Or open the <a href={`/packs/${folder}/${sheet}-empty.xlsx`} download>empty sheet</a> or
    a <a href={`/packs/${folder}/${sheet}-example.xlsx`} download>filled example</a> yourself: its first tab says how to
    connect it. For an agent: <a href={`/packs/${folder}/HOW-TO.md`} download>instructions</a>.</p>
  <p>{note}</p>
</>;
const cupDetails = sheetDetails('duel-cup', 'cup-sheet', 'all six graphics', notConnected('Blizzard Entertainment'));

// These kits reuse graphics across cues. The regular one-cue-per-design builder
// would lose the running order, pins and shared data bindings.
interface ReadyKit {
  id: string;
  file: string;
  name: string;
  description: string;
  keywords: string;
  cues: number;
  details: ReactNode;
  /** The basics, which keep their mark, so + Add finds them again: made from their own files, not a pack. */
  basics?: true;
}

export const readyProductions: ReadyKit[] = [
  {
    id: 'basics',
    file: 'basics',
    name: 'Basic graphics',
    description: 'Names, titles, clocks, score, ticker and full screens for any show.',
    keywords: 'starter simple lower third lower thirds name title countdown timer text ticker scoreboard corner logo bug starting soon topic list thank you end start',
    cues: STARTER_TILES.length,
    details: <p>Create a new 1920 × 1080 production with {STARTER_TILES.length} editable graphics, one cue each. Change the words before going live.</p>,
    basics: true,
  },
  {
    id: 'basketball',
    file: 'baseline-basketball',
    name: 'Baseline Basketball',
    description: 'OBS scoreboard, lineups, halftime stats and final score.',
    keywords: 'scorebug clock school club starters lower third timeout sponsor player of the game',
    cues: 11,
    details: <>
      <p>Create a new production with four editable graphics and 11 cues in game order.</p>
      <p>Opens in the original Baseline style at 1920 × 1080, 30 fps. Replace the sample teams and scores before going live.</p>
    </>,
  },
  {
    id: 'cricket',
    file: 'monsoon-t20',
    name: 'Monsoon T20 Cricket',
    description: 'Toss, playing XIs, live score, batting, bowling and chase analysis.',
    keywords: 'India club scorebar scoreboard scorecard runs overs wickets scorer result',
    cues: 24,
    details: <>
      <p>Create a 1920 × 1080 production at 25 fps. All 24 cues share one editable graphic and one score.</p>
      <p><a href="/packs/monsoon-t20-scorer.html" download="Monsoon-T20-Scorer.html">Download the offline scorer</a> to
        set up teams and record deliveries. After each ball, copy the score into Data → Advanced → score.</p>
    </>,
  },
  {
    id: 'duel-cup',
    file: 'duel-cup',
    name: 'Duel Cup',
    description: 'StarCraft II events: opening, match, bracket, groups, casters and champion.',
    keywords: cupKeywords,
    cues: 6,
    details: cupDetails,
  },
  {
    id: 'toon-cup',
    file: 'toon-cup',
    name: 'Toon Cup',
    description: 'StarCraft II events with a cartoon cast. The same six graphics as Duel Cup.',
    keywords: cupKeywords,
    cues: 6,
    details: cupDetails,
  },
  {
    id: 'squad-cup',
    file: 'squad-cup',
    name: 'Squad Cup',
    description: 'Counter-Strike events: schedule, line-ups, map picks, bracket and champion.',
    keywords: 'cs2 csgo cs:go esports e-sports gaming tournament cup playoffs knockout versus teams players maps veto bans schedule lan google sheet excel',
    cues: 8,
    details: sheetDetails('squad-cup', 'squad-sheet', 'all eight graphics', notConnected('Valve')),
  },
  {
    id: 'home-ice',
    file: 'home-ice',
    name: 'Home Ice',
    description: 'Ice hockey: score, clock and penalties, line-ups, goals, periods, three stars and league table.',
    keywords: 'hockey nhl iihf sport match game scorebug scoreboard power play penalty shootout overtime rink puck team club jersey standings google sheet excel',
    cues: 13,
    details: sheetDetails('home-ice', 'home-ice-sheet', 'the names, goals and tables', 'Score, clock and penalties are buttons in the production.'),
  },
  {
    id: 'home-ground',
    file: 'home-ground',
    name: 'Home Ground',
    description: 'Soccer: score and clock, line-ups, goals, cards, substitutions, shoot-out and league table.',
    keywords: 'football fifa uefa sport match game scorebug scoreboard formation starting eleven added stoppage injury time yellow red card penalty shootout extra time half pitch team club shirt standings google sheet excel',
    cues: 14,
    details: sheetDetails('home-ground', 'home-ground-sheet', 'the names, goals and tables', 'Score, clock, added time and red cards are buttons in the production.'),
  },
];

export default function ReadyProduction({ kit, onInstalled }: {
  kit: ReadyKit;
  onInstalled: (show: Show) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const download = useRef<AbortController | null>(null);
  useEffect(() => () => download.current?.abort(), []);

  function cancel() {
    // Once saving has started, wait for the importer to finish the write.
    if (busy && !download.current) return;
    download.current?.abort();
    setBusy(false);
    setOpen(false);
  }

  async function create() {
    const request = new AbortController();
    download.current = request;
    setBusy(true);
    setError('');
    try {
      if (kit.basics) {
        const starter = await fetchStarter().catch(() => { throw new Error('Could not download the graphics. Check your connection and try again.'); });
        if (request.signal.aborted) return;
        download.current = null;
        const show = await storeStarter('My show', starter);
        trackEvent('activation', 'pack');
        onInstalled(show);
        return;
      }
      const response = await fetch(`/packs/${kit.file}.noacgpack.json`, {
        signal: request.signal,
      });
      if (!response.ok) throw new Error('Could not download the kit. Check your connection and try again.');
      const result = parsePack(await response.text());
      if (request.signal.aborted) return;
      download.current = null;
      if (!result.pack) throw new Error(result.error ?? 'Could not read the kit.');
      // First-party graphics remain editable. installPack confirms storage before returning.
      const show = await installPack(result.pack);
      trackEvent('activation', 'pack');
      onInstalled(show);
    } catch (reason) {
      if (request.signal.aborted) return;
      download.current = null;
      setError(reason instanceof Error ? reason.message : String(reason));
      setBusy(false);
    }
  }

  return (
    <div role="listitem">
      <button
        className="wz-kit-card"
        style={{ width: '100%', height: '100%' }}
        onClick={() => { setError(''); setOpen(true); }}
      >
        <img className="wz-kit-thumb wz-kit-cover" width="136" loading="lazy"
          src={`/packs/${kit.file}.webp`} alt="" />
        <span className="wz-kit-card-text">
          <strong>{kit.name}</strong>
          <span className="hint">{kit.description}</span>
          <span className="wz-kit-count mono">Ready to run · {kit.cues} cues</span>
        </span>
      </button>
      {open && (
        <WizardConfirm
          title={kit.name}
          testid={`create-${kit.id}`}
          confirmLabel={busy ? 'Creating…' : 'Create production'}
          confirmDisabled={busy}
          onConfirm={() => void create()}
          cancelLabel="Back"
          onCancel={cancel}
        >
          {kit.details}
          {error && <p role="alert">{error}</p>}
        </WizardConfirm>
      )}
    </div>
  );
}
