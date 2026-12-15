// The alert catalog: urgent notices, family-consistent with the rest of the package
// (docs/DESIGN_LANGUAGE.md §8).
//
// The list splits in two, and the split is the category's honesty rule. Seven designs carry
// the SEVERITY FLAG and are compiled by the `alert-level` graphic type, so their four
// severity states are real machine states with real control-page buttons. Five designs carry
// no flag and claim no states: a technical fault, a service note, two breaking straps and a
// standby card each have exactly one level, and a graphic that offered a severity ladder for
// them would be advertising a control that means nothing.

import type { TemplateVariant } from '../../model/wizard';
import { al01 } from './al01';
import { al02 } from './al02';
import { al03 } from './al03';
import { al04 } from './al04';
import { al05 } from './al05';
import { al06 } from './al06';
import { al07 } from './al07';
import { al08 } from './al08';
import { al09 } from './al09';
import { al10 } from './al10';
import { al11 } from './al11';
import { al12 } from './al12';
import { al13 } from './al13';

export const ALERTS: TemplateVariant[] = [
  // With a genuine severity machine (the `alert-level` type).
  al01, // Clean Alert — the minimal band (sibling lt01/lt02, tk01)
  al02, // House Alert — the noacg void bar (sibling lt11, tk05)
  al03, // Glass Alert — the glass panel for a busy picture (sibling lt08/lt09)
  al04, // Sport Alert — the sport rail (sibling lt05/lt06, tk02)
  al05, // Weather Warning - the met-office cap card
  al06, // Civil Emergency - the interrupt card
  al12, // Quiet Warning - cinematic severity alert (sibling lt32)
  // Single-state notices - no flag, no severity claim.
  al09, // Breaking Banner - the newsroom strap
  al13, // Bulletin Band - the rolling-news band with desk and update-time cells
  al07, // Technical Notice — the apology strip
  al08, // Service Status - the operations panel with a live stamp
  al10, // Standby Notice - the house holding card
  al11, // Breaking Edition - editorial single-state breaking strap (sibling lt25)
];

export function alertById(id: string): TemplateVariant | undefined {
  return ALERTS.find((v) => v.id === id);
}
