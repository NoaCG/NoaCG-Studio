import type { DropdownChoice } from '@companion-module/base'
import { PANEL_VERBS, VERB_NAMES, capabilityState, type PanelVerb } from './protocol.js'
import { SELECTED, clipClock, isAllowed, isOnAir, isSelected, resolveRow } from './view.js'
import { graphicKeyOptions, pageKey, pageKeyOptions, rowChoices, type PageKeyOptions } from './actions.js'
import { keyText, type PageKey } from './deck.js'
import type { PanelClient } from './panel.js'
import type ModuleInstance from './main.js'

export type FeedbacksSchema = {
	on_air: { type: 'boolean'; options: { row: string } }
	selected: { type: 'boolean'; options: { row: string } }
	take_does: { type: 'boolean'; options: { does: string } }
	folder_step: { type: 'boolean'; options: { is: string } }
	allowed: { type: 'boolean'; options: { verb: string; row: string } }
	clip_warning: { type: 'boolean'; options: Record<string, never> }
	clip_final: { type: 'boolean'; options: { blink: boolean } }
	no_page: { type: 'boolean'; options: Record<string, never> }
	offline: { type: 'boolean'; options: Record<string, never> }
	refused: { type: 'boolean'; options: { verb: string; row: string } }
	action_allowed: { type: 'boolean'; options: { graphic: string; cap: string } }
	action_unknown: { type: 'boolean'; options: { graphic: string; cap: string } }
	action_active: { type: 'boolean'; options: { graphic: string; cap: string; option: string } }
	action_outcome: { type: 'boolean'; options: { graphic: string; cap: string; outcome: string } }
	lit_refused: { type: 'boolean'; options: { verb: string; row: string; lit: string } }
	action_active_refused: { type: 'boolean'; options: { graphic: string; cap: string; option: string } }
	page_button: { type: 'advanced'; options: PageKeyOptions }
	page_turns: { type: 'boolean'; options: { by: string } }
}

/** What can light a key in a colour of its own: its cue on air or selected, or the Take key's next press. */
export type Lit = 'on-air' | 'selected' | 'take-off' | 'preview'
const LIT_CHOICES: DropdownChoice<Lit>[] = [
	{ id: 'on-air', label: 'The cue is on air' },
	{ id: 'selected', label: 'The cue is selected' },
	{ id: 'take-off', label: 'Take takes it off air' },
	{ id: 'preview', label: 'Take puts it on PREVIEW' },
]

/** Broadcast tally colours: program red, preview green, the warning amber. */
export const RED = 0xcc0000
export const GREEN = 0x008a3e
export const AMBER = 0xe08a00
export const DARK_AMBER = 0x5c3a00
export const DIM = 0x333333
export const GREY = 0x808080
export const WHITE = 0xffffff
export const BLACK = 0x000000
/** The on-air red as words on black (6.9:1): part of a held folder is up, though Take does not take it off. */
export const ON_AIR_WORDS = 0xff5a5a
/**
 * A lit key its page would not run now (issue #2157): its colour at 40%, under GREYED words. Grey words
 * on the full colour read at 1.5:1 on red and 1.1:1 on green; these read at 4.5:1 or better.
 */
export const GREYED = 0x999999
export function dimmed(rgb: number): number {
	const at = (shift: number) => Math.round(((rgb >> shift) & 255) * 0.4) << shift
	return at(16) | at(8) | at(0)
}

/** Up, and not known to be on air as it reads: being sent, unconfirmed, owed (the page's own word says which). */
const UNSURE = ['sending', 'checking', 'last', 'up', 'owed', 'missed']
/** A practice run is no air: the page's own blue. */
export const PRACTICE = 0x1d5f96

/** A PAGE KEY AS ITS BUTTON IS NOW (deck-rules.md K3): its words, red only on air, its own colour else. */
export function pageButtonStyle(panel: PanelClient, key: PageKey): { text?: string; color?: number; bgcolor?: number } {
	if (panel.status !== 'ok') return {}
	const at = panel.keyAt(key)
	if ('none' in at) return { text: '', color: GREY, bgcolor: BLACK }
	const b = at.button
	const text = keyText(key, b)
	const outcome = panel.pageOutcome(key, at)
	if (outcome === 'failed') return { text, color: BLACK, bgcolor: AMBER }
	// On air by the page's own word: red, and still marked as a press nobody answered.
	if (outcome === 'unknown' && b.look === 'air') return { text: `${text}\\n?`, color: WHITE, bgcolor: RED }
	if (outcome === 'unknown') return { text: `${text}\\n?`, color: BLACK, bgcolor: AMBER }
	if (outcome === 'running') return { text, color: WHITE, bgcolor: DARK_AMBER }
	if (b.look === 'gone') return { text, color: GREY, bgcolor: DIM }
	const lit =
		b.look === 'air'
			? RED
			: b.look === 'on'
				? GREEN
				: b.look === 'practice'
					? PRACTICE
					: UNSURE.includes(b.look)
						? DARK_AMBER
						: b.preview
							? GREEN
							: b.color
	// Take that would go is the lightest key there is, as on the page.
	if (!b.refused && b.verb === 'take' && lit === undefined) return { text, color: BLACK, bgcolor: WHITE }
	if (!b.refused) return { text, color: WHITE, bgcolor: lit ?? BLACK }
	return lit === undefined ? { text, color: GREY, bgcolor: BLACK } : { text, color: GREYED, bgcolor: dimmed(lit) }
}

const VERB_CHOICES: DropdownChoice<string>[] = PANEL_VERBS.map((v) => ({ id: v, label: VERB_NAMES[v] }))

export function UpdateFeedbacks(self: ModuleInstance): void {
	const rows = rowChoices(self)
	const rowOrSelected = {
		id: 'row' as const,
		type: 'dropdown' as const,
		label: 'Cue',
		choices: [{ id: SELECTED, label: 'The selected cue' }, ...rows],
		default: SELECTED,
		allowCustom: true,
		minChoicesForSearch: 8,
	}
	const forRow = {
		...rowOrSelected,
		label: 'Cue (for the keys of one cue)',
		choices: [{ id: '', label: 'None' }, ...rows],
		default: '',
	}
	const now = () => Date.now()
	const { graphic: graphicOption, cap: capOption, option: optionOption } = graphicKeyOptions(self.panel.actions)
	const keyOf = (o: { graphic: string; cap: string }) => capabilityState(self.panel.actions, o.graphic, o.cap)
	const isActive = (o: { graphic: string; cap: string; option: string }) => {
		const k = keyOf(o)
		return !!k.cap && k.live !== null && k.cap.active === String(o.option)
	}
	self.setFeedbackDefinitions({
		on_air: {
			type: 'boolean',
			name: 'Cue is on air',
			description: 'The cue is on air, as the answering page shows it.',
			defaultStyle: { bgcolor: RED, color: WHITE },
			options: [rowOrSelected],
			callback: (fb) => isOnAir(self.panel.state, String(fb.options.row)),
		},
		selected: {
			type: 'boolean',
			name: 'Cue is selected',
			description: 'The cue is the one selected on the answering page (what PREVIEW shows).',
			defaultStyle: { bgcolor: GREEN, color: WHITE },
			options: [{ ...rowOrSelected, choices: rows, default: rows[0]?.id ?? '' }],
			callback: (fb) => isSelected(self.panel.state, String(fb.options.row)),
		},
		take_does: {
			type: 'boolean',
			name: 'What Take does next',
			description: 'What the next press of Take does on the answering page, so a key can say it.',
			defaultStyle: { bgcolor: RED, color: WHITE },
			options: [
				{
					id: 'does',
					type: 'dropdown',
					label: 'Next press',
					choices: [
						{ id: 'take', label: 'Takes the selected cue' },
						{ id: 'take-off', label: 'Takes it off air' },
						{ id: 'preview', label: 'Puts it on PREVIEW' },
						{ id: 'from-the-top', label: 'Goes back to the top of its folder' },
					],
					default: 'take-off',
				},
			],
			// The page's own word for the press (`space`, protocol §8), never worked out here from `live`: it
			// depends on the SPACE mode and on a held folder's step, which only the page knows, and a press
			// is refused as stale when it changes.
			callback: (fb) => self.panel.state?.space === fb.options.does,
		},
		folder_step: {
			type: 'boolean',
			name: 'One-by-one folder: where Take is',
			description:
				'A held One-by-one folder on the answering page: Take moves it on to its next cue, or part of it is on air.',
			defaultStyle: { color: ON_AIR_WORDS },
			options: [
				{
					id: 'is',
					type: 'dropdown',
					label: 'When',
					choices: [
						{ id: 'next', label: 'Take moves it on to its next cue' },
						{ id: 'up', label: 'Part of it is on air' },
					],
					default: 'up',
				},
			],
			callback: (fb) => {
				const step = self.panel.state?.step
				if (!step) return false
				return fb.options.is === 'next' ? step.started && step.next !== null : step.up
			},
		},
		allowed: {
			type: 'boolean',
			name: 'Action is allowed now',
			description: 'The answering page would run this action now: its own button is enabled.',
			defaultStyle: { color: WHITE },
			showInvert: true,
			options: [{ id: 'verb', type: 'dropdown', label: 'Action', choices: VERB_CHOICES, default: 'take' }, forRow],
			callback: (fb) =>
				isAllowed(self.panel.state, self.panel.rows, String(fb.options.verb) as PanelVerb, String(fb.options.row)),
		},
		clip_warning: {
			type: 'boolean',
			name: 'Clip: last 10 seconds',
			description: 'The server clip on air has 10 seconds or less left (and more than 5).',
			defaultStyle: { bgcolor: AMBER, color: BLACK },
			options: [],
			callback: () => clipClock(self.panel.state, self.panel.stateAt, now()).phase === 'warning',
		},
		clip_final: {
			type: 'boolean',
			name: 'Clip: last 5 seconds',
			description: 'The server clip on air has 5 seconds or less left.',
			defaultStyle: { bgcolor: RED, color: WHITE },
			options: [{ id: 'blink', type: 'checkbox', label: 'Blink', default: true }],
			callback: (fb) => {
				if (clipClock(self.panel.state, self.panel.stateAt, now()).phase !== 'final') return false
				return !fb.options.blink || Math.floor(now() / 500) % 2 === 0
			},
		},
		no_page: {
			type: 'boolean',
			name: 'No operator page',
			description: 'No operator page answers the panel: presses are refused.',
			defaultStyle: { bgcolor: DIM, color: GREY, text: 'No operator page', size: '14' },
			options: [],
			callback: () => self.panel.status === 'no-page',
		},
		offline: {
			type: 'boolean',
			name: 'Not connected',
			description: 'Not paired, revoked, offline, or the module needs an update.',
			defaultStyle: { bgcolor: DIM, color: GREY },
			options: [],
			callback: () => self.panel.status !== 'ok' && self.panel.status !== 'no-page',
		},
		refused: {
			type: 'boolean',
			name: 'Press was refused',
			description: 'Flashes for a moment when a press of this action was refused or not answered.',
			defaultStyle: { bgcolor: AMBER, color: BLACK },
			options: [{ id: 'verb', type: 'dropdown', label: 'Action', choices: VERB_CHOICES, default: 'take' }, forRow],
			callback: (fb) => {
				const f = self.panel.flash
				if (!f || f.verb !== fb.options.verb) return false
				return !fb.options.row || resolveRow(self.panel.state, String(fb.options.row)) === f.row
			},
		},
		action_allowed: {
			type: 'boolean',
			name: 'Graphic action: allowed now',
			description: 'The production page would run this graphic action now: its own button is enabled.',
			defaultStyle: { color: WHITE },
			showInvert: true,
			options: [graphicOption, capOption],
			callback: (fb) => keyOf(fb.options).state === 'allowed',
		},
		action_unknown: {
			type: 'boolean',
			name: 'Graphic action: not on the graphic',
			description:
				'The graphic no longer offers this action (renamed or removed after a package edit), so the key does nothing.',
			defaultStyle: { bgcolor: DIM, color: GREY },
			options: [graphicOption, capOption],
			callback: (fb) => self.panel.actions !== null && keyOf(fb.options).state === 'unknown',
		},
		action_active: {
			type: 'boolean',
			name: 'Graphic action: option on air',
			description: 'This option of a pick is the one on air, as its block on the production page shows it.',
			defaultStyle: { bgcolor: GREEN, color: WHITE },
			options: [graphicOption, capOption, optionOption],
			callback: (fb) => isActive(fb.options),
		},
		lit_refused: {
			type: 'boolean',
			name: 'Lit, and the action is not allowed now',
			description:
				'The key is lit (its cue on air or selected, or Take about to take off or preview) and the answering page would not run its action now, so the key can show a darker colour with readable grey words.',
			defaultStyle: { bgcolor: dimmed(RED), color: GREYED },
			options: [
				{ id: 'verb', type: 'dropdown', label: 'Action', choices: VERB_CHOICES, default: 'take' },
				forRow,
				{ id: 'lit', type: 'dropdown', label: 'Lit when', choices: LIT_CHOICES, default: 'on-air' },
			],
			callback: (fb) => {
				const { verb, row, lit } = fb.options as { verb: PanelVerb; row: string; lit: Lit }
				if (isAllowed(self.panel.state, self.panel.rows, verb, row)) return false
				if (lit === 'on-air') return isOnAir(self.panel.state, row)
				if (lit === 'selected') return isSelected(self.panel.state, row)
				return self.panel.state?.space === lit
			},
		},
		action_active_refused: {
			type: 'boolean',
			name: 'Graphic action: option on air, and not allowed now',
			description:
				'This option of a pick is the one on air and the production page would not run it now, so the key can show a darker colour with readable grey words.',
			defaultStyle: { bgcolor: dimmed(GREEN), color: GREYED },
			options: [graphicOption, capOption, optionOption],
			callback: (fb) => isActive(fb.options) && keyOf(fb.options).state !== 'allowed',
		},
		page_button: {
			type: 'advanced',
			name: 'Button of a dashboard page: as it is now',
			description: 'The words and the colour of the button that stands at this place of the page, as the page has it.',
			options: Object.values(pageKeyOptions(self.panel.deck)),
			callback: (fb) => pageButtonStyle(self.panel, pageKey(fb.options)),
		},
		page_turns: {
			type: 'boolean',
			name: 'There is a dashboard page to turn to',
			description: 'The page open on this deck has a page before it, or after it.',
			defaultStyle: { color: WHITE },
			showInvert: true,
			options: [
				{
					id: 'by',
					type: 'dropdown',
					label: 'To',
					choices: [
						{ id: '-1', label: 'The page before' },
						{ id: '1', label: 'The next page' },
					],
					default: '1',
				},
			],
			callback: (fb) => self.panel.deck?.turns(String(fb.options.by) === '-1' ? -1 : 1) ?? false,
		},
		action_outcome: {
			type: 'boolean',
			name: 'Graphic action: what the last press came to',
			description:
				'Running: sent and running on the graphic. Done: the production took it. Not known: it may have run, and is never sent again. Refused or failed: nothing ran.',
			defaultStyle: { bgcolor: AMBER, color: BLACK },
			options: [
				graphicOption,
				capOption,
				{
					id: 'outcome',
					type: 'dropdown',
					label: 'Outcome',
					choices: [
						{ id: 'running', label: 'Running' },
						{ id: 'done', label: 'Done' },
						{ id: 'unknown', label: 'Not known' },
						{ id: 'failed', label: 'Refused or failed' },
					],
					default: 'unknown',
				},
			],
			callback: (fb) =>
				self.panel.keyOutcome(String(fb.options.graphic), String(fb.options.cap)) === fb.options.outcome,
		},
	})
}
