// WHAT A LIVE CARD SAYS (#4685): its teams' names, its figures and why its Play is greyed. Apart from the layout
// (./liveCard.ts) because the exported controller carries these words into its page, and nothing else of it.

/** Why a card's Play would not go now, said on the greyed button. */
export const PLAY_UP = 'On air. Out takes it off.';
export const TAKE_STILL_OUT = 'Its Take is still being sent.';

/** What a card says of its teams and figures as they are now. */
export interface CardWords {
  /** What each team is called now: its name as the graphic has it, its declared title where there is
   *  none, and both where two teams read the same. */
  teamNames: (teams: readonly { nameField: string; title: string }[], values: Readonly<Record<string, string>> | null) => string[];
  /** Each name in two parts where another begins alike ("Northview Basketball Blue" beside "… Gold"): cut
   *  short, the first part gives way and the part that tells them apart stays, from its word's start where
   *  it has one ("Harbour-Red"). `end` is empty otherwise. */
  nameParts: (names: readonly string[]) => { start: string; end: string }[];
  /** A figure as the card shows it: a dash where the page has none to show. */
  figure: (field: string, values: Readonly<Record<string, string>> | null) => string;
  /** How a figure of this many letters is drawn in its place, which keeps its width. */
  figureClass: (declared: string, value: string) => string;
}

/**
 * The exported controller (productionControllerHtml.ts) carries this as its source, as it does the live-press
 * rule, so it IS ITS OWN WHOLE SCOPE: it reads nothing outside its body, and its body uses no syntax the build
 * lowers into a shared helper (no object spread or rest, no `?.`, no `??`). scripts/live-card.test.mjs runs it
 * on the module, on that source, and on the module as the production build emits it.
 */
export function createCardWords(): CardWords {
  const held = (values: Readonly<Record<string, string>> | null, key: string): string => {
    const value = values && Object.prototype.hasOwnProperty.call(values, key) ? values[key] : '';
    return value === undefined || value === null ? '' : String(value).replace(/\s+/g, ' ').trim();
  };
  const teamNames: CardWords['teamNames'] = (teams, values) => {
    const own = teams.map((t) => held(values, t.nameField));
    return teams.map((t, i) => {
      if (!own[i]) return t.title;
      return own.some((n, j) => j !== i && n.toLowerCase() === own[i].toLowerCase()) ? t.title + ': ' + own[i] : own[i];
    });
  };
  const nameParts: CardWords['nameParts'] = (names) => {
    const lower = names.map((n) => n.toLowerCase());
    return names.map((name, i) => {
      let alike = 0;
      lower.forEach((other, j) => {
        let n = 0;
        while (j !== i && other !== lower[i] && n < name.length && other[n] === lower[i][n]) n++;
        alike = Math.max(alike, n);
      });
      if (alike < 4) return { start: name, end: '' };
      let cut = alike;
      while (cut > 0 && name[cut] !== ' ' && !/\p{P}/u.test(name[cut - 1])) cut--;
      // One long word: cut where they differ, never inside a character.
      if (cut === 0) for (cut = alike; cut > 0 && cut < name.length && /[\p{M}\uDC00-\uDFFF]/u.test(name[cut]); ) cut--;
      return cut > 0 ? { start: name.slice(0, cut), end: name.slice(cut) } : { start: name, end: '' };
    });
  };
  return {
    teamNames,
    nameParts,
    figure: (field, values) => held(values, field) || '\u2013',
    figureClass: (declared, value) => (declared.length > 5 ? ' long' : '') + (value.length > 5 ? ' tiny' : value.length > 3 ? ' small' : ''),
  };
}

/** The production page's copy. */
export const cardWords = createCardWords();

/** `createCardWords` as a page's script declares it, already made: the exported controller's copy. */
export const CARD_WORDS_PAGE_JS = `var cardWords = (${String(createCardWords)})();`;
