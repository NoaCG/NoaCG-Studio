// THE WORDS A DATA BOARD PRINTS, in English, Finnish and Swedish (issue #972).
//
// A board that derives text ("13 SHORT", "of 200 seats") prints words nobody typed. Each of those
// words is a FIELD whose default is the English text, and a board with words carries one Board
// language field: pick Suomi or Svenska and every word still at its English default is printed in
// that language, and the figures follow it too. A word somebody typed is theirs and is printed as
// typed in every language.
//
// The Board language field IS the Number style field of the other boards (igNumbers.ts), on the
// same hidden holder and with the same values, so one production-data value bound to it sets the
// figures of every board and the words of the ones that have them.
//
// A figure written inside a phrase does not make the phrase somebody's own: "95% COUNTED" is still
// the board's "94% COUNTED" with tonight's figure, so it is translated with that figure in it.
//
// "{n}" in a word is where the figure goes, because the languages disagree about the side it
// stands on: "13 SHORT" is "PUUTTUU 13".
//
// The tables are shared by every design of a graphic: the editorial seat board and the minimal
// one say the same thing in the same words.

import { NUMBER_STYLE_FIELD } from './igNumbers';

/** One phrase in the three languages. `en` is the field's default value. */
export interface BoardWord {
  en: string;
  fi: string;
  sv: string;
  /** Set on a word the RUNTIME prints: the scaffold then adds a field with this title and a
   *  hidden holder for it. Absent = the words of a visible field the design already declares. */
  title?: string;
}

/** A board's phrases by field id. The titled ones come last, in field order, and carry on from
 *  the design's own fields (infographics/shared.ts checks it). */
export type BoardWords = Readonly<Record<string, BoardWord>>;

/** The Board language field's title - also how Browse knows it is a setting, not content. */
export const BOARD_LANGUAGE_TITLE = 'Board language';

/** The Number style field as a board WITH words offers it: by language, not by a sample figure. */
export const BOARD_LANGUAGE_FIELD = {
  ...NUMBER_STYLE_FIELD,
  label: BOARD_LANGUAGE_TITLE,
  options: [
    { label: 'English', value: 'en' },
    { label: 'Suomi', value: 'fi' },
    { label: 'Svenska', value: 'sv' },
  ],
};

export const ELECTION_BARS_WORDS: BoardWords = {
  f9: { en: 'ELECTION RESULTS', fi: 'VAALITULOS', sv: 'VALRESULTAT' },
  f10: { en: 'LIVE COUNT', fi: 'LASKENTA KÄYNNISSÄ', sv: 'RÖSTRÄKNING PÅGÅR' },
};

export const SEAT_BOARD_WORDS: BoardWords = {
  f1: { en: 'PARLIAMENT', fi: 'EDUSKUNTA', sv: 'RIKSDAGEN' },
  f2: { en: '94% COUNTED', fi: '94 % LASKETTU', sv: '94 % RÄKNAT' },
  f3: { en: 'SEATS', fi: 'PAIKAT', sv: 'MANDAT' },
};

export const MAJORITY_WORDS: BoardWords = {
  f3: { en: 'GOVERNMENT BLOC', fi: 'HALLITUSPUOLUEET', sv: 'REGERINGSPARTIERNA' },
  f4: { title: 'Majority line text', en: 'MAJORITY {n}', fi: 'ENEMMISTÖ {n}', sv: 'MAJORITET {n}' },
  f5: { title: 'Over the line text', en: '+{n} OVER', fi: '+{n} YLI', sv: '+{n} ÖVER' },
  f6: { title: 'Short of the line text', en: '{n} SHORT', fi: 'PUUTTUU {n}', sv: '{n} SAKNAS' },
  f7: { title: 'Chamber text', en: 'of {n} seats', fi: '{n} paikasta', sv: 'av {n} mandat' },
  f8: { title: 'On the line text', en: 'MAJORITY', fi: 'ENEMMISTÖ', sv: 'MAJORITET' },
};

export const TURNOUT_WORDS: BoardWords = {
  f1: { en: 'TURNOUT', fi: 'ÄÄNESTYSPROSENTTI', sv: 'VALDELTAGANDE' },
  f3: { en: 'VS 2022', fi: 'VRT. 2022', sv: 'JFR 2022' },
  f4: { title: 'Change text', en: '{n} pts', fi: '{n} %-yks.', sv: '{n} %-enh.' },
};

export const RESULTS_RAIL_WORDS: BoardWords = {
  f1: { en: 'ANALYSIS', fi: 'ANALYYSI', sv: 'ANALYS' },
  f2: { en: 'Election Night Dashboard', fi: 'Vaali-illan tilanne alueittain', sv: 'Valkvällens läge per område' },
  f3: { en: 'Live updates and regional swings', fi: 'Tulokset päivittyvät illan aikana', sv: 'Resultaten uppdateras under kvällen' },
  f4: { en: '% OF VOTE COUNTED', fi: '% ÄÄNISTÄ LASKETTU', sv: '% AV RÖSTERNA RÄKNADE' },
};

/** The goal meters' caption under the track, a field on every one of them. */
export const GOAL_CAPTION = { title: 'Goal text', en: 'of {n}', fi: 'tavoite {n}', sv: 'av {n}' };

/** A goal meter's words: its own label (each design words it differently) and the caption. */
export function goalWords(label: BoardWord): BoardWords {
  return { f2: label, f4: GOAL_CAPTION };
}
export const TOTAL_RAISED: BoardWord = { en: 'TOTAL RAISED', fi: 'KERÄTTY YHTEENSÄ', sv: 'INSAMLAT TOTALT' };

/** The words runtime, emitted only by a board that has words. Function declarations, like the
 *  number helpers: a rebuild that runs the moment its script loads calls these first. */
export function boardWordsJs(words: BoardWords): string {
  const table = Object.entries(words)
    .map(([id, w]) => `    ${id}: ${JSON.stringify({ en: w.en, fi: w.fi, sv: w.sv })}`)
    .join(',\n');
  return `// ---- Words: what this board says in each language ----

// igWords(): the English default of every worded field, with its Finnish and Swedish text.
function igWords() {
  return {
${table}
  };
}

// igWord(): what field id says on air. A field still holding its English default, whatever figure
// stands in it, is said in the board's language; anything the operator typed is printed as typed.
function igWord(id) {
  var el = document.getElementById(id);
  if (!el) return '';
  var typed = el.getAttribute('data-target');    // update() keeps it; the drawn text may be translated
  if (typed === null) typed = el.textContent;
  var word = igWords()[id];
  var figure = /\\d+(?:[.,]\\d+)*/g;             // "94", "94.5", "2022"
  if (!word || typed.trim().replace(figure, '#') !== word.en.replace(figure, '#')) return typed;
  var holder = document.querySelector('[data-number-style]');
  var code = holder ? holder.textContent.trim().slice(0, 2).toLowerCase() : 'en';
  if (code === 'en' || !word[code]) return typed;
  var figures = typed.match(figure) || [];       // the operator's own figures, in order
  return word[code].replace(figure, function () {
    return figures.shift().replace(/^(\\d+)\\.(\\d{1,2})$/, '$1,$2');  // a decimal comma in both languages
  });
}

// igWordWith(): the word with its figure where "{n}" stands.
function igWordWith(id, figure) {
  return igWord(id).split('{n}').join(figure);
}

// igPaintWords(): write the worded fields the board shows. The operator's own text is kept in
// data-target, so switching the language back brings it back.
function igPaintWords() {
  for (var id in igWords()) {
    var el = document.getElementById(id);
    if (!el || el.classList.contains('noacg-data-source')) continue;
    if (el.getAttribute('data-target') === null) el.setAttribute('data-target', el.textContent);
    var said = igWord(id);
    if (el.textContent !== said) el.textContent = said;
  }
}

// A board saved in Finnish or Swedish says so before its first update().
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', igPaintWords);
else igPaintWords();`;
}
