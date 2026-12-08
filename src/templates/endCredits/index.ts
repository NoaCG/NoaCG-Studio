// The end-credits catalog — the LIST set. Every design here is the same data model (one
// textarea of lines, parsed into sections at runtime) shown at a different speed: rolled,
// paged, crawled, looped, or held perfectly still.
//
// Choosing between them is really choosing a SPEED, and the speed follows the job:
//   roll   — a list read once, at the end of something (cr01, cr02, cr11)
//   pages  — sections read one at a time (cr03)
//   crawl  — a strip that runs while the show continues (cr04, cr12)
//   loop   — a reel for the long tail after a show, or a wall too long for one screen (cr06, cr08)
//   board  — a list nobody should have to chase: a schedule, a wall of names (cr05, cr07, cr09)
//
// Family-consistent with the rest of the package (docs/DESIGN_LANGUAGE.md §8).
//
// cr10 "Graduation Roll" was RETIRED 2026-08-28 (owner ruling, the catalog duplicate round):
// rendered near-identical to cr01 "Classic Roll Credits" (card-pair-sweep distance 0.0187, the
// category's closest pair). Its one layout idea — the first half of a line set large, the
// second small — is cr01's Emphasis style choice, and its credits-loop preset moved onto
// cr01 with the retirement. Do not re-mint the id.

import type { TemplateVariant } from '../../model/wizard';
import { cr01 } from './cr01';
import { cr02 } from './cr02';
import { cr03 } from './cr03';
import { cr04 } from './cr04';
import { cr05 } from './cr05';
import { cr06 } from './cr06';
import { cr07 } from './cr07';
import { cr08 } from './cr08';
import { cr09 } from './cr09';
import { cr11 } from './cr11';
import { cr12 } from './cr12';
import { cr13 } from './cr13';
import { cr14 } from './cr14';

export const END_CREDITS: TemplateVariant[] = [
  // ── Credits proper ──
  cr01, // Classic Roll Credits — stacked role-above-name (minimal, sibling lt01)
  cr02, // Column Roll Credits — title left / name right (glass, sibling lt10)
  cr03, // Pager — one-pager section swaps (sport, sibling lt05)
  cr04, // Crawl — horizontal single-line credits (minimal, sibling lt02)
  cr06, // Credit Reel — the seamless looping reel (noacg, sibling lt11)
  cr13, // Programme Roll Credits - serif leader rows on paper (editorial, sibling lt59 / card80)
  cr14, // Team Roll - opening and closing logo, teams in capitals over their people (minimal)
  // ── Walls & acknowledgements ──
  cr07, // Thank You Wall — held board of names in columns (minimal)
  cr08, // Donor Wall — giving levels, looping (glass)
  cr09, // Sponsor Board — held tiers, sized by contract (noacg)
  cr12, // Sponsor Crawl — the bottom-of-frame partner strip (sport)
  // ── Ceremony lists ──
  cr11, // Remembrance Credits — memorial names (glass)
  // ── Schedules ──
  cr05, // Schedule Hold — the running order as a static board (minimal)
];

export function endCreditsById(id: string): TemplateVariant | undefined {
  return END_CREDITS.find((v) => v.id === id);
}
