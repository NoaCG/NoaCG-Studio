import type {
	CompanionPresetDefinitions,
	CompanionPresetSection,
	CompanionPresetFeedback,
} from '@companion-module/base'
import { VERB_NAMES, rowOf, type PanelActions, type PanelRow, type PanelVerb } from './protocol.js'
import { ACTION_VERBS, type GraphicKeyOptions, type PageKeyOptions } from './actions.js'
import { OPEN_PAGE, keyText, type Deck, type DeckButton } from './deck.js'
import {
	AMBER,
	BLACK,
	DARK_AMBER,
	DIM,
	GREEN,
	GREY,
	GREYED,
	ON_AIR_WORDS,
	RED,
	WHITE,
	dimmed,
	type FeedbacksSchema,
	type Lit,
} from './feedbacks.js'
import type { ModuleSchema } from './main.js'
import type ModuleInstance from './main.js'

type Feedback = CompanionPresetFeedback<FeedbacksSchema>
type Presets = CompanionPresetDefinitions<ModuleSchema>

const actionOf = (verb: PanelVerb) =>
	(Object.keys(ACTION_VERBS) as (keyof typeof ACTION_VERBS)[]).find((k) => ACTION_VERBS[k] === verb)!

/** The feedbacks every NoaCG key carries last, so a key never looks pressable when nothing would run it. */
function statusFeedbacks(label: string): Feedback[] {
	return [
		{ feedbackId: 'no_page', options: {}, style: { bgcolor: DIM, color: GREY, text: 'No operator page', size: '14' } },
		{
			feedbackId: 'offline',
			options: {},
			style: { bgcolor: DIM, color: GREY, text: `$(${label}:connection)`, size: '7' },
		},
	]
}

const LIT_COLOUR: Record<Lit, number> = { 'on-air': RED, selected: GREEN, 'take-off': RED, preview: DARK_AMBER }

/** Grey words when the page would not run the key. On a key lit in a colour (`lit`, in the order its
 *  colours are drawn) grey words would not read (#2157), so a lit key goes darker and its words lighter. */
function verbFeedbacks(verb: PanelVerb, row = '', lit: Lit[] = []): Feedback[] {
	return [
		{ feedbackId: 'allowed', options: { verb, row }, isInverted: true, style: { color: GREY } },
		...lit.map((l): Feedback => ({
			feedbackId: 'lit_refused',
			options: { verb, row, lit: l },
			style: { bgcolor: dimmed(LIT_COLOUR[l]), color: GREYED },
		})),
		{ feedbackId: 'refused', options: { verb, row }, style: { bgcolor: AMBER, color: BLACK } },
	]
}

/** What a graphic key shows: grey when its page would not run it (on a darker green when it is the
 *  option on air), dark amber while it runs, amber when it failed or is not known, and dark with a
 *  question mark when its graphic no longer has it. */
function graphicFeedbacks(o: GraphicKeyOptions, text: string): Feedback[] {
	const key = { graphic: o.graphic, cap: o.cap }
	return [
		{ feedbackId: 'action_allowed', options: key, isInverted: true, style: { color: GREY } },
		...(o.option
			? [
					{
						feedbackId: 'action_active_refused',
						options: { ...key, option: o.option },
						style: { bgcolor: dimmed(GREEN), color: GREYED },
					} as const,
				]
			: []),
		{
			feedbackId: 'action_outcome',
			options: { ...key, outcome: 'running' },
			// White, so a key greyed while its press runs still reads on the dark amber.
			style: { bgcolor: DARK_AMBER, color: WHITE },
		},
		{ feedbackId: 'action_outcome', options: { ...key, outcome: 'failed' }, style: { bgcolor: AMBER, color: BLACK } },
		{
			feedbackId: 'action_outcome',
			options: { ...key, outcome: 'unknown' },
			style: { bgcolor: AMBER, color: BLACK, text: `${text}\\n?` },
		},
		{ feedbackId: 'action_unknown', options: key, style: { bgcolor: DIM, color: GREY, text: `? ${text}` } },
	]
}

/** A preset's id, from what it presses and never its place in the list: Companion 5.1's Linked key
 *  follows its preset by id, so a key must not become another control when the list changes. */
const stableId = (...parts: string[]) => `graphic_${Buffer.from(JSON.stringify(parts)).toString('base64url')}`

/**
 * THE PINNED GRAPHICS' LIVE CONTROLS AS KEYS (L1 AC-8): for each graphic pinned on the production's
 * pages, its block's controls in the block's order, a pick as one key per option and a number as
 * its -1 and +1, leaving out a step an event of the graphic already presses (a score's +1 key is the
 * event that plays the point, not the bare number). A pin decides only what is listed here: every
 * graphic's actions stay pressable through the Graphic action, and a saved key keeps working after
 * its graphic is unpinned or its step is left out here.
 */
export function graphicPresets(
	label: string,
	actions: PanelActions | null,
): { presets: Presets; groups: { id: string; name: string; ids: string[] }[] } {
	const presets: Presets = {}
	const groups: { id: string; name: string; ids: string[] }[] = []
	const pinned = (actions?.graphics ?? []).filter((g) => g.pinned)
	for (const g of pinned) {
		const ids: string[] = []
		const key = (text: string, name: string, o: GraphicKeyOptions, extra: Feedback[] = []) => {
			const id = stableId(o.graphic, o.cap, o.option, o.delta)
			ids.push(id)
			presets[id] = {
				type: 'simple',
				name: `${name} (${g.graphic})`,
				style: { text, size: 'auto', color: WHITE, bgcolor: BLACK },
				steps: [{ down: [{ actionId: 'graphic_action', options: o }], up: [] }],
				feedbacks: [...extra, ...graphicFeedbacks(o, text), ...statusFeedbacks(label)],
			}
		}
		const base = { graphic: g.graphic, option: '', delta: '1', args: '' }
		for (const c of g.caps) {
			// A control the page says no panel can press gets no ready key.
			if (!c.invocable) continue
			if (c.kind === 'step') {
				if (!c.covered?.includes(-1)) key(`-1\\n${c.label}`, `${c.label} -1`, { ...base, cap: c.id, delta: '-1' })
				if (!c.covered?.includes(1)) key(`+1\\n${c.label}`, `${c.label} +1`, { ...base, cap: c.id })
			} else if (c.options?.length) {
				for (const opt of c.options)
					key(`${opt.label}`, `${c.label}: ${opt.label}`, { ...base, cap: c.id, option: opt.value }, [
						{
							feedbackId: 'action_active',
							options: { graphic: g.graphic, cap: c.id, option: opt.value },
							style: { bgcolor: GREEN, color: WHITE },
						},
					])
			} else {
				const row = rowOf(g, c)
				key(row ? `${c.label}\\n${row}` : c.label, row ? `${c.label} ${row}` : c.label, { ...base, cap: c.id })
			}
		}
		if (ids.length > 0) groups.push({ id: stableId(g.graphic), name: g.graphic, ids })
	}
	return { presets, groups }
}

/**
 * THE DASHBOARD'S PAGES AS KEYS (deck-rules.md K1 and K2): the page open on this deck with its two turning keys, then each
 * page by itself. A key is a place, so its id is the page and the number, and it goes on being that place when
 * the page is arranged; a figure has a second key, minus.
 */
export function pagePresets(
	label: string,
	deck: Deck | null,
): { presets: Presets; groups: { id: string; name: string; ids: string[] }[] } {
	const presets: Presets = {}
	const pages = deck?.pages?.filter((p) => p.buttons.length > 0) ?? []
	if (!pages.length) return { presets, groups: [] }
	const key = (name: string, options: PageKeyOptions, text: string) => {
		const id = `page_${stableId(options.page, String(options.button), options.half)}`
		presets[id] = {
			type: 'simple',
			name,
			style: { text, size: 'auto', color: WHITE, bgcolor: BLACK },
			steps: [{ down: [{ actionId: 'page_button', options }], up: [] }],
			feedbacks: [{ feedbackId: 'page_button', options }, ...statusFeedbacks(label)],
		}
		return id
	}
	const keys = (page: string, name: string, at: (readonly [DeckButton | undefined, boolean])[]) =>
		at.flatMap(([b, figure], i) => {
			const place = { page, button: i + 1 }
			const says = (half: 'main' | 'minus') => (b ? keyText({ ...place, half }, b) : `${i + 1}`)
			return [
				key(`${name}, button ${i + 1}${b ? `: ${b.name}` : ''}`, { ...place, half: 'main' }, says('main')),
				...(figure ? [key(`${name}, button ${i + 1}, minus`, { ...place, half: 'minus' }, says('minus'))] : []),
			]
		})
	const turn = (by: '-1' | '1', name: string, text: string) => {
		const id = `page_turn_${by === '1' ? 'next' : 'back'}`
		presets[id] = {
			type: 'simple',
			name,
			style: { text, size: 'auto', color: WHITE, bgcolor: BLACK },
			steps: [{ down: [{ actionId: 'turn_page', options: { by } }], up: [] }],
			feedbacks: [
				{ feedbackId: 'page_turns', options: { by }, isInverted: true, style: { color: GREY } },
				...statusFeedbacks(label),
			],
		}
		return id
	}
	const most = Math.max(...pages.map((p) => p.buttons.length))
	const open = Array.from(
		{ length: most },
		(_, i) => [undefined, pages.some((p) => p.buttons[i]?.kind === 'figure')] as const,
	)
	return {
		presets,
		groups: [
			{
				id: 'page_open',
				name: 'The page open on this deck',
				ids: [
					turn('-1', 'The page before', `<\\n$(${label}:deck_page)`),
					turn('1', 'The next page', `>\\n$(${label}:deck_page)`),
					...keys(OPEN_PAGE, 'Open page', open),
				],
			},
			...pages.map((p) => ({
				id: `page_${stableId(p.id)}`,
				name: p.name,
				ids: keys(
					p.id,
					p.name,
					p.buttons.map((b) => [b, b.kind === 'figure'] as const),
				),
			})),
		],
	}
}

/** Companion hides a section with no keys, and with it the section's description. A template group
 *  with no values draws no key and keeps the section, so its description can say how to get keys. */
const noKeysYet = (id: string): CompanionPresetSection<ModuleSchema>['definitions'] => [
	{
		id: `${id}_none`,
		type: 'template',
		name: '',
		presetId: 'status',
		templateVariableName: 'none',
		templateValues: [],
	},
]

/**
 * The ready keys an operator drags onto the grid: the transport, the clip clock, one Select key per
 * rundown row, one Take and one Play now key per cue, and the pinned graphics' live controls,
 * rebuilt whenever the production's rows or the graphics' controls change.
 */
export function buildPresets(
	label: string,
	rows: readonly PanelRow[],
	actions: PanelActions | null = null,
	deck: Deck | null = null,
): { structure: CompanionPresetSection<ModuleSchema>[]; presets: Presets } {
	const presets: Presets = {}
	const v = (name: string) => `$(${label}:${name})`
	const key = (
		id: string,
		name: string,
		text: string,
		verb: PanelVerb,
		extra: Feedback[] = [],
		size: '14' | '18' | 'auto' = '18',
		lit: Lit[] = [],
	) => {
		presets[id] = {
			type: 'simple',
			name,
			style: { text, size, color: WHITE, bgcolor: BLACK },
			steps: [{ down: [{ actionId: actionOf(verb), options: {} }], up: [] }],
			feedbacks: [...extra, ...verbFeedbacks(verb, '', lit), ...statusFeedbacks(label)],
		}
	}
	key(
		'take',
		'Take (SPACE)',
		`TAKE\\n${v('selected')}`,
		'take',
		[
			// A held One-by-one folder part way (#2156): the cue Take airs next, in on-air red words while
			// part of the folder is up (words, since a red key means a press takes it off). First, so the
			// red OUT at the folder's end draws over them.
			{ feedbackId: 'folder_step', options: { is: 'next' }, style: { text: `NEXT\\n${v('take_next')}` } },
			{ feedbackId: 'folder_step', options: { is: 'up' }, style: { color: ON_AIR_WORDS } },
			{
				feedbackId: 'take_does',
				options: { does: 'take-off' },
				style: { bgcolor: RED, color: WHITE, text: `OUT\\n${v('selected')}` },
			},
			{
				feedbackId: 'take_does',
				options: { does: 'preview' },
				style: { bgcolor: DARK_AMBER, color: WHITE, text: `PREVIEW\\n${v('selected')}` },
			},
			{
				feedbackId: 'take_does',
				options: { does: 'from-the-top' },
				style: { text: `FROM THE TOP\\n${v('selected')}` },
			},
		],
		'14',
		['take-off', 'preview'],
	)
	key('retake', 'Re-take', 'RE-TAKE', 'retake')
	key('update', 'Update', 'UPDATE', 'update', [], '14')
	key('next', 'Next', 'NEXT', 'next')
	key('out', 'Out', 'OUT', 'out')
	key('select_prev', 'Previous cue', 'CUE\\nUP', 'select-prev')
	key('select_next', 'Next cue', 'CUE\\nDOWN', 'select-next')
	key('all_out', 'All out', 'ALL\\nOUT', 'all-out')
	key('pause_toggle', 'Pause or resume the clip', 'PAUSE\\nRESUME', 'pause-toggle')
	key('pause', 'Pause the clip', 'PAUSE', 'pause')
	key('resume', 'Resume the clip', 'RESUME', 'resume')

	presets['clip_clock'] = {
		type: 'simple',
		name: 'Clip clock (press: pause or resume)',
		style: { text: `${v('clip_name')}\\n${v('clip_left')}`, size: '14', color: WHITE, bgcolor: BLACK },
		steps: [{ down: [{ actionId: 'pause_toggle', options: {} }], up: [] }],
		feedbacks: [
			{ feedbackId: 'clip_warning', options: {}, style: { bgcolor: AMBER, color: BLACK } },
			{ feedbackId: 'clip_final', options: { blink: true }, style: { bgcolor: RED, color: WHITE } },
			...statusFeedbacks(label),
		],
	}
	presets['status'] = {
		type: 'simple',
		name: 'Connection status',
		style: { text: v('connection'), size: '7', color: WHITE, bgcolor: BLACK },
		steps: [{ down: [], up: [] }],
		feedbacks: statusFeedbacks(label),
	}

	const takeIds: string[] = []
	const selectIds: string[] = []
	const triggerIds: string[] = []
	for (const row of rows) {
		const name = row.kind === 'folder' ? `Folder: ${row.label}` : row.label
		const tally = (onAir: { text?: string } = {}): Feedback[] => [
			{ feedbackId: 'selected', options: { row: row.id }, style: { bgcolor: GREEN, color: WHITE } },
			{ feedbackId: 'on_air', options: { row: row.id }, style: { bgcolor: RED, color: WHITE, ...onAir } },
		]
		// A folder row is there to be selected. Only a cue can be taken or played by its own row id, which
		// leaves the selection alone. Take names its next press, as the Show control Take does.
		const keys = [
			{
				verb: 'select-cue',
				ids: selectIds,
				prefix: 'select',
				title: `Select ${name}`,
				action: 'select_cue',
				text: row.label,
				onAir: {},
			},
			...(row.kind === 'cue'
				? [
						{
							verb: 'take-cue',
							ids: takeIds,
							prefix: 'take',
							title: `Take ${name} now`,
							action: 'take_cue',
							text: `TAKE\\n${row.label}`,
							onAir: { text: `OUT\\n${row.label}` },
						} as const,
						{
							verb: 'trigger-cue',
							ids: triggerIds,
							prefix: 'trigger',
							title: `Play ${name} now, keep selection`,
							action: 'trigger_cue',
							text: `\u25B6 ${row.label}`,
							onAir: {},
						} as const,
					]
				: []),
		] as const
		for (const { verb, ids, prefix, title, action, text, onAir } of keys) {
			const id = `${prefix}_${row.id}`
			ids.push(id)
			presets[id] = {
				type: 'simple',
				name: title,
				style: { text, size: 'auto', color: WHITE, bgcolor: BLACK },
				steps: [{ down: [{ actionId: action, options: { row: row.id } }], up: [] }],
				feedbacks: [...tally(onAir), ...verbFeedbacks(verb, row.id, ['selected', 'on-air']), ...statusFeedbacks(label)],
			}
		}
	}

	const graphics = graphicPresets(label, actions)
	const pages = pagePresets(label, deck)
	Object.assign(presets, graphics.presets, pages.presets)

	const structure: CompanionPresetSection<ModuleSchema>[] = [
		{
			id: 'show',
			name: 'Show control',
			description: 'The operator page verb bar as keys. Keys go grey when the page would not run them.',
			definitions: ['take', 'retake', 'update', 'next', 'out', 'select_prev', 'select_next', 'all_out', 'status'],
		},
		{
			id: 'clip',
			name: 'Server clip',
			description: 'The clip clock counts down on the key and turns amber at 10 s and red at 5 s.',
			definitions: ['clip_clock', 'pause_toggle', 'pause', 'resume'],
		},
		{
			id: 'cues',
			name: 'Cues',
			description: rows.length
				? 'Select a cue, then press Take in Show control. The other two go straight to air and keep the selection: Take a cue now takes it off on a second press, Play now restarts it. Red on air, green selected.'
				: 'The cues of your rundown appear here while an operator page answers the panel.',
			definitions: rows.length
				? [
						{ id: 'select_cues', type: 'simple', name: VERB_NAMES['select-cue'], presets: selectIds },
						{ id: 'take_cues', type: 'simple', name: VERB_NAMES['take-cue'], presets: takeIds },
						{ id: 'trigger_cues', type: 'simple', name: VERB_NAMES['trigger-cue'], presets: triggerIds },
					]
				: noKeysYet('cues'),
		},
		{
			id: 'pages',
			name: 'Dashboard pages',
			description: pages.groups.length
				? 'Each key is a place on a page of your dashboard and shows the button that stands there. Arrange the page in NoaCG and the keys follow.'
				: 'The buttons of your dashboard pages appear here. Add a dashboard from Setup on the production page.',
			definitions: pages.groups.length
				? pages.groups.map((g) => ({ id: g.id, type: 'simple' as const, name: g.name, presets: g.ids }))
				: noKeysYet('pages'),
		},
		{
			id: 'graphics',
			name: 'Pinned graphics',
			description: graphics.groups.length
				? "The live controls of each graphic pinned on the production page. They go straight to air, on that graphic's cue on air."
				: "Pin a graphic's live controls on the open production page to get them here.",
			definitions: graphics.groups.length
				? graphics.groups.map((g) => ({ id: g.id, type: 'simple' as const, name: g.name, presets: g.ids }))
				: noKeysYet('graphics'),
		},
	]
	return { structure, presets }
}

export function UpdatePresets(self: ModuleInstance): void {
	const { structure, presets } = buildPresets(
		self.label,
		self.panel.rows?.rows ?? [],
		self.panel.actions,
		self.panel.deck,
	)
	self.setPresetDefinitions(structure, presets)
}
