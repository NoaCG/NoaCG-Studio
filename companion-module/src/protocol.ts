// The NoaCG panel wire protocol, version 1, and its graphic actions (actions protocol 2), as the
// module sees it. The authority is docs/work-specs/hardware-panel-control/protocol.md in the NoaCG
// Studio repository (§10 for graphic actions).

/** The verbs a panel may press (spec D5). */
export const PANEL_VERBS = [
	'take',
	'retake',
	'update',
	'next',
	'out',
	'select-prev',
	'select-next',
	'pause',
	'resume',
	'pause-toggle',
	'all-out',
	'select-cue',
	'take-cue',
	'trigger-cue',
] as const
export type PanelVerb = (typeof PANEL_VERBS)[number]

/** The verbs whose enabled state the page publishes in `allowed`. The two per-row verbs are answered
 *  by `rows` and `blocked` instead. */
export type SharedVerb = Exclude<PanelVerb, 'select-cue' | 'take-cue' | 'trigger-cue'>
export const SHARED_VERBS = PANEL_VERBS.filter(
	(v): v is SharedVerb => v !== 'select-cue' && v !== 'take-cue' && v !== 'trigger-cue',
)

/** Verbs that act on the selected row, so the key's target is what was selected when it was drawn. */
export const SELECTED_ROW_VERBS: readonly PanelVerb[] = ['take', 'retake', 'update', 'next', 'out', 'pause', 'resume']

export const VERB_NAMES: Record<PanelVerb, string> = {
	take: 'Take (the SPACE toggle)',
	retake: 'Re-take',
	update: 'Update',
	next: 'Next',
	out: 'Out',
	'select-prev': 'Select the previous cue',
	'select-next': 'Select the next cue',
	pause: 'Pause the server clip',
	resume: 'Resume the server clip',
	'pause-toggle': 'Pause or resume the clip on air',
	'all-out': 'All out',
	'select-cue': 'Select a cue',
	'take-cue': 'Take a cue now',
	'trigger-cue': 'Play now, keep selection',
}

/** The press as the module sends it. */
export interface Press {
	verb: PanelVerb
	target: string
	seen: number
	id: string
}

export interface ClipState {
	cue: string
	label: string
	phase: 'counting' | 'holding' | 'paused' | 'looping'
	start: number | null
	end: number | null
	remaining: number | null
	estimated: boolean
	next?: string | null
}

/** The answering page's feedback state (protocol §8). */
export interface PanelState {
	v: number
	ver: number
	rowsVer: number
	page: string
	claim: number
	where: 'production' | 'control'
	label: string
	title: string
	at: number
	selected: string | null
	space: 'take' | 'take-off' | 'preview' | 'from-the-top' | null
	live: string[]
	allowed: Partial<Record<SharedVerb, boolean>>
	blocked: string[]
	clip: ClipState | null
	warn: [number, number]
	bridge: 'ok' | 'down' | 'off'
	/** A held One-by-one folder's step; null otherwise, and from a page that predates it. */
	step: FolderStep | null
}

/** A held One-by-one folder's step (protocol §8, issue #2156). */
export interface FolderStep {
	/** The cue a press of Take airs next; null at the folder's end. */
	next: { cue: string; label: string } | null
	/** The page's Take reads NEXT: something of the folder has been taken or is up. */
	started: boolean
	/** Part of the folder is on air. */
	up: boolean
}

export interface PanelRow {
	id: string
	label: string
	kind: 'cue' | 'folder'
	source: 'graphic' | 'server' | null
	folder?: string
}

export interface PanelRows {
	v: number
	rowsVer: number
	rows: PanelRow[]
	more: boolean
}

/** `invalid`: a graphic action's arguments do not fit its declared schema. */
export type Outcome = 'ran' | 'duplicate' | 'stale' | 'not-allowed' | 'not-here' | 'invalid'

export interface PressResult {
	v: number
	id: string
	panel: string
	outcome: Outcome
	note?: string
}

export interface Beat {
	v: number
	page: string
	claim: number
	ver: number
	rowsVer: number
	/** The page's newest graphic-actions offer (protocol §10.2); absent from a page without them. */
	actionsVer?: number
	/** The newest version of the dashboard's pages (protocol §11.2); absent from a page without them. */
	pagesVer?: number
}

/** The only protocol version this module understands. */
export const PROTOCOL = 1

/** The answers of the panel RPCs. An expected refusal is an answer, never a thrown error. */
export type Refusal = { ok: false; refused: string; note?: string }
export type Answer<T> = ({ ok: true } & T) | Refusal

export interface PairAnswer {
	key: string
	key_id: string
	label: string
	title: string
	feedback_topic: string
}

export interface HelloAnswer {
	key_id: string
	label: string
	title: string
	feedback_topic: string
	answering: boolean
}

export interface PressAnswer {
	claim: number
}

/** `panel_seen`'s answer: the report was taken. A refused key is a refusal like hello's. */
export type SeenAnswer = object

/** The sentence an operator reads for a refusal code from the server. */
export function refusalSentence(code: string, note?: string): string {
	switch (code) {
		case 'unknown-code':
			return 'That pairing code is not known. Check it on the production page.'
		case 'used-code':
			return 'That pairing code was already used. Make a new one on the production page.'
		case 'expired-code':
			return 'That pairing code has expired. Make a new one on the production page.'
		case 'slow-down':
			return 'Too many tries. Wait a minute and try again.'
		case 'unknown-key':
		case 'revoked':
			return 'Panel key revoked. Pair again.'
		case 'no-page':
			return 'No operator page'
		case 'not-a-panel-verb':
			return 'That action cannot be pressed from a panel.'
		case 'not-a-graphic-action':
			return 'Graphic actions wait for a NoaCG server update.'
		case 'bad-press':
			return 'The press was not understood. Update the NoaCG module.'
		default:
			return note || `Refused: ${code}`
	}
}

/** The sentence for an outcome the page answered. */
export function outcomeSentence(result: PressResult): string {
	if (result.note) return result.note
	switch (result.outcome) {
		case 'ran':
			return 'Done'
		case 'duplicate':
			return 'Already done'
		case 'stale':
			return 'Refused: the page changed since the key was drawn'
		case 'not-allowed':
			return 'Refused: not allowed right now'
		case 'not-here':
			return 'Refused: the answering page cannot do that'
		case 'invalid':
			return 'Refused: the action does not take that'
	}
}

export function isObject(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v)
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
export const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** Read a `state` payload, or null when it is not one. Unknown fields are ignored. */
export function readState(p: unknown): PanelState | null {
	if (!isObject(p) || num(p.ver) === null || typeof p.page !== 'string') return null
	const allowed: Partial<Record<SharedVerb, boolean>> = {}
	if (isObject(p.allowed))
		for (const v of SHARED_VERBS) if (typeof p.allowed[v] === 'boolean') allowed[v] = p.allowed[v]
	const clip = isObject(p.clip) && typeof p.clip.cue === 'string' ? readClip(p.clip) : null
	const warn = Array.isArray(p.warn) && p.warn.length === 2 ? [num(p.warn[0]) ?? 10, num(p.warn[1]) ?? 5] : [10, 5]
	const space =
		p.space === 'take' || p.space === 'take-off' || p.space === 'preview' || p.space === 'from-the-top' ? p.space : null
	return {
		v: num(p.v) ?? 0,
		ver: num(p.ver)!,
		rowsVer: num(p.rowsVer) ?? 0,
		page: p.page,
		claim: num(p.claim) ?? 0,
		where: p.where === 'control' ? 'control' : 'production',
		label: typeof p.label === 'string' ? p.label : '',
		title: typeof p.title === 'string' ? p.title : '',
		at: num(p.at) ?? 0,
		selected: typeof p.selected === 'string' ? p.selected : null,
		space,
		live: strings(p.live),
		allowed,
		blocked: strings(p.blocked),
		clip,
		warn: warn as [number, number],
		bridge: p.bridge === 'ok' || p.bridge === 'down' ? p.bridge : 'off',
		step: isObject(p.step) ? readStep(p.step) : null,
	}
}

function readStep(s: Record<string, unknown>): FolderStep {
	const n = s.next
	return {
		next:
			isObject(n) && typeof n.cue === 'string'
				? { cue: n.cue, label: typeof n.label === 'string' ? n.label : '' }
				: null,
		started: s.started === true,
		up: s.up === true,
	}
}

function readClip(c: Record<string, unknown>): ClipState {
	const phase = c.phase === 'holding' || c.phase === 'paused' || c.phase === 'looping' ? c.phase : 'counting'
	return {
		cue: c.cue as string,
		label: typeof c.label === 'string' ? c.label : '',
		phase,
		start: num(c.start),
		end: num(c.end),
		remaining: num(c.remaining),
		estimated: c.estimated === true,
		next: typeof c.next === 'string' ? c.next : null,
	}
}

/** Read a `rows` payload, or null when it is not one. */
export function readRows(p: unknown): PanelRows | null {
	if (!isObject(p) || !Array.isArray(p.rows)) return null
	const rows: PanelRow[] = []
	for (const r of p.rows) {
		if (!isObject(r) || typeof r.id !== 'string' || !r.id) continue
		rows.push({
			id: r.id,
			label: typeof r.label === 'string' ? r.label : r.id,
			kind: r.kind === 'folder' ? 'folder' : 'cue',
			source: r.source === 'graphic' || r.source === 'server' ? r.source : null,
			...(typeof r.folder === 'string' ? { folder: r.folder } : {}),
		})
	}
	return { v: num(p.v) ?? 0, rowsVer: num(p.rowsVer) ?? 0, rows, more: p.more === true }
}

export function readResult(p: unknown): PressResult | null {
	if (!isObject(p) || typeof p.id !== 'string' || typeof p.outcome !== 'string') return null
	const outcomes: Outcome[] = ['ran', 'duplicate', 'stale', 'not-allowed', 'not-here', 'invalid']
	if (!outcomes.includes(p.outcome as Outcome)) return null
	return {
		v: num(p.v) ?? 0,
		id: p.id,
		panel: typeof p.panel === 'string' ? p.panel : '',
		outcome: p.outcome as Outcome,
		...(typeof p.note === 'string' && p.note ? { note: p.note } : {}),
	}
}

export function readBeat(p: unknown): Beat | null {
	if (!isObject(p) || typeof p.page !== 'string') return null
	return {
		v: num(p.v) ?? 0,
		page: p.page,
		claim: num(p.claim) ?? 0,
		ver: num(p.ver) ?? 0,
		rowsVer: num(p.rowsVer) ?? 0,
		...(num(p.actionsVer) !== null ? { actionsVer: num(p.actionsVer)! } : {}),
		...(num(p.pagesVer) !== null ? { pagesVer: num(p.pagesVer)! } : {}),
	}
}

// ── Graphic actions (protocol §10) ───────────────────────────────────────────────────────────────

/** The graphic-actions protocol this module speaks. Its events carry `av`, never `v`, so a module
 *  that predates them ignores them; a page advertising a newer `av` is answered "update the module"
 *  for its actions only, while every transport key keeps working. */
export const ACTIONS_PROTOCOL = 2
export const ACTION_VERB = 'graphic-action'

/** An argument schema, as the page sends it (NoaCG's typed model, read only as far as a key needs). */
export interface ArgSchema {
	type: string
	enum?: (string | number | boolean)[]
	properties?: { key: string; required: boolean; node: ArgSchema }[]
	[more: string]: unknown
}

export interface Capability {
	id: string
	kind: 'event' | 'step' | 'foreign'
	label: string
	place: 'pinned' | 'section' | 'more'
	section?: string
	args: ArgSchema | null
	options?: { value: string; label: string }[]
	active?: string
	allowed: boolean
	note?: string
	/** False for a control the page says a panel cannot press: shown, never pressed. */
	invocable: boolean
	/** A number's steps (-1, 1) an event of this graphic already presses: no ready key for them. */
	covered?: number[]
}

export interface ActionGraphic {
	graphic: string
	pinned: boolean
	live: string | null
	cue: string | null
	caps: Capability[]
}

/** The `actions` event: what the answering page offers on each pool graphic. */
export interface PanelActions {
	av: number
	actionsVer: number
	page: string
	claim: number
	/** The NoaCG server relays graphic actions. */
	relay: boolean
	graphics: ActionGraphic[]
	more: boolean
}

/** A graphic action as the module sends it. */
export interface ActionPress {
	v: typeof ACTIONS_PROTOCOL
	verb: typeof ACTION_VERB
	target: string
	seen: number
	id: string
	cap: string
	instance: string
	args: Record<string, unknown>
}

/** What a graphic action came to on the page, after its `result` said it ran. */
export interface Settled {
	id: string
	outcome: 'accepted' | 'refused' | 'failed' | 'unknown'
	note?: string
}

const CAP_ID = /^(event|step|foreign):\P{Cc}{1,96}$/u
const TEXT_128 = /^\P{Cc}{0,128}$/u
/** At most this many graphics and capabilities are read from one `actions` event. */
const GRAPHICS_MAX = 32
const CAPS_MAX = 48

/** Read an `actions` payload: the actions, `'newer'` for an actions protocol this module does not
 *  speak, or null when it is not one. Bounded: at most 32 graphics of 48 capabilities are read. */
export function readActions(p: unknown): PanelActions | 'newer' | null {
	const av = isObject(p) ? num(p.av) : null
	if (!isObject(p) || av === null) return null
	if (av !== ACTIONS_PROTOCOL) return 'newer'
	const actionsVer = num(p.actionsVer)
	if (actionsVer === null || typeof p.page !== 'string' || !Array.isArray(p.graphics)) return null
	const graphics: ActionGraphic[] = []
	for (const g of p.graphics.slice(0, GRAPHICS_MAX)) {
		if (!isObject(g) || typeof g.graphic !== 'string' || !g.graphic || !TEXT_128.test(g.graphic)) continue
		const caps: Capability[] = []
		for (const c of Array.isArray(g.caps) ? g.caps.slice(0, CAPS_MAX) : []) {
			if (!isObject(c) || typeof c.id !== 'string' || !CAP_ID.test(c.id)) continue
			const kind = c.id.slice(0, c.id.indexOf(':')) as Capability['kind']
			// Pressed only when the page says so: an older page offers foreign actions as descriptors.
			const invocable = c.invocable === true
			const options = Array.isArray(c.options)
				? c.options
						.filter(isObject)
						.flatMap((o) =>
							typeof o.value === 'string'
								? [{ value: o.value, label: typeof o.label === 'string' ? o.label : o.value }]
								: [],
						)
				: undefined
			caps.push({
				id: c.id,
				kind,
				label: typeof c.label === 'string' ? c.label : c.id,
				place: c.place === 'pinned' || c.place === 'more' ? c.place : 'section',
				...(typeof c.section === 'string' ? { section: c.section } : {}),
				args: isObject(c.args) && typeof c.args.type === 'string' ? (c.args as ArgSchema) : null,
				...(options ? { options } : {}),
				...(typeof c.active === 'string' ? { active: c.active } : {}),
				allowed: invocable && c.allowed === true,
				...(typeof c.note === 'string' && c.note ? { note: c.note } : {}),
				invocable,
				...(Array.isArray(c.covered) ? { covered: c.covered.filter((n) => n === 1 || n === -1) } : {}),
			})
		}
		graphics.push({
			graphic: g.graphic,
			pinned: g.pinned === true,
			live: typeof g.live === 'string' && TEXT_128.test(g.live) ? g.live : null,
			cue: typeof g.cue === 'string' ? g.cue : null,
			caps,
		})
	}
	return {
		av: ACTIONS_PROTOCOL,
		actionsVer,
		page: p.page,
		claim: num(p.claim) ?? 0,
		relay: p.relay === true,
		graphics,
		more: p.more === true || p.graphics.length > GRAPHICS_MAX,
	}
}

export function readSettled(p: unknown): Settled | null {
	if (!isObject(p) || num(p.av) !== ACTIONS_PROTOCOL || typeof p.id !== 'string') return null
	const outcomes: Settled['outcome'][] = ['accepted', 'refused', 'failed', 'unknown']
	if (!outcomes.includes(p.outcome as Settled['outcome'])) return null
	return {
		id: p.id,
		outcome: p.outcome as Settled['outcome'],
		...(typeof p.note === 'string' && p.note ? { note: p.note } : {}),
	}
}

/** The sentence for what a graphic action came to. */
export function settledSentence(s: Settled): string {
	if (s.outcome === 'accepted') return 'Done'
	if (s.outcome === 'unknown') return s.note ? `Not confirmed: ${s.note}` : 'Sent, not confirmed'
	return s.note || (s.outcome === 'failed' ? 'Failed' : 'Refused')
}

/** WHAT A SAVED KEY FOR A GRAPHIC ACTION SHOWS: its capability by id only, never by label or
 *  position, so a key whose action the graphic no longer declares reads unknown and stays dark. */
export function capabilityState(
	actions: PanelActions | null,
	graphic: string,
	id: string,
): { state: 'allowed' | 'refused' | 'unknown'; note: string; cap?: Capability; live?: string | null } {
	if (!actions) return { state: 'unknown', note: 'No graphic actions from the operator page' }
	const g = actions.graphics.find((x) => x.graphic === graphic)
	const cap = g?.caps.find((c) => c.id === id)
	if (!g || !cap) return { state: 'unknown', note: `That action is not on ${graphic}` }
	const base = { cap, live: g.live }
	if (!actions.relay) return { state: 'refused', note: 'Graphic actions wait for a NoaCG server update', ...base }
	if (!cap.invocable)
		return { state: 'refused', note: cap.note ?? `${cap.label} cannot be pressed from a panel`, ...base }
	if (!cap.allowed) return { state: 'refused', note: cap.note ?? 'Not allowed right now', ...base }
	return { state: 'allowed', note: cap.label, ...base }
}

/** The relay's bounds on the argument object (migration 0103): its text as the server writes it
 *  back (`", "` and `": "` between members), and how deep its containers nest (the object is 1). */
export const ARGS_MAX_CHARS = 4096
export const ARGS_MAX_DEPTH = 8

/** Why the relay would refuse these arguments, or null: measured as the server measures them, so a
 *  key refuses here what would come back `bad-press`. One walk, iterative. */
/** NUL, or a surrogate without its pair. */
// eslint-disable-next-line no-control-regex -- NUL is the character refused
const UNSTORABLE = /\u0000|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/

function argsFault(args: Record<string, unknown>): string | null {
	let spaces = 0
	const stack: [unknown, number][] = [[args, 1]]
	while (stack.length) {
		const [v, depth] = stack.pop()!
		// The server writes a number out in full: one JavaScript writes with an exponent (or cannot
		// write at all) would not be what was typed, or not the length measured here.
		if (
			typeof v === 'number' &&
			(!/^-?\d+(\.\d+)?$/.test(String(v)) || (Number.isInteger(v) && !Number.isSafeInteger(v)))
		)
			return 'A number in the arguments is too large or too small to send'
		// The server stores no NUL and no half of a surrogate pair: such text would fail the call.
		if (typeof v === 'string' && UNSTORABLE.test(v)) return 'The arguments hold a character that cannot be sent'
		if (typeof v !== 'object' || v === null) continue
		if (depth > ARGS_MAX_DEPTH) return `The arguments nest deeper than ${ARGS_MAX_DEPTH} levels`
		if (!Array.isArray(v) && Object.keys(v).some((k) => UNSTORABLE.test(k)))
			return 'The arguments hold a character that cannot be sent'
		const items = Array.isArray(v) ? (v as unknown[]) : Object.values(v)
		spaces += Math.max(0, items.length - 1) + (Array.isArray(v) ? 0 : items.length)
		for (const item of items) stack.push([item, depth + 1])
	}
	// Counted in characters, as the server counts them, never in UTF-16 units.
	return longer(JSON.stringify(args), ARGS_MAX_CHARS - spaces) ? 'The arguments are longer than a press takes' : null
}

/** Whether `text` holds more than `max` characters (code points), counting no further than that. */
function longer(text: string, max: number): boolean {
	if (text.length <= max) return false
	let n = 0
	for (const _char of text) if (++n > max) return true
	return false
}

/**
 * THE ARGUMENTS A SAVED KEY SENDS, from its options and its capability's kind (the id's prefix, never
 * the offer): a pick's option, a number's step, a foreign action's JSON object, or none. A foreign
 * key with no arguments sends the live cue's, as the page's own button does. Null, with why, for
 * arguments a key cannot send; the page validates the rest against the declared schema.
 */
export function keyArgs(
	cap: string,
	o: { option?: unknown; delta?: unknown; args?: unknown },
): { args: Record<string, unknown> } | { refused: string } {
	const kind = cap.slice(0, cap.indexOf(':'))
	if (kind === 'step') return Number(o.delta) < 0 ? { args: { delta: -1 } } : { args: { delta: 1 } }
	if (kind === 'event') {
		// A pick's value exactly as the page declares it: spaces may be part of it.
		const option = typeof o.option === 'string' ? o.option : ''
		return { args: option ? { option } : {} }
	}
	const text = typeof o.args === 'string' ? o.args.trim() : ''
	// Empty, or `{}`, sends the cue's own arguments: the page reads an empty object so.
	if (kind !== 'foreign' || !text) return { args: {} }
	if (longer(text, ARGS_MAX_CHARS)) return { refused: 'The arguments are longer than a press takes' }
	let parsed: unknown
	try {
		parsed = JSON.parse(text)
	} catch {
		return { refused: 'The arguments are not JSON: write them like {"team": 2}' }
	}
	if (!isObject(parsed)) return { refused: 'The arguments must be an object, like {"team": 2}' }
	const fault = argsFault(parsed)
	return fault ? { refused: fault } : { args: parsed }
}

/** The row that tells a control from another of the same words: an imported score tracker's rows all
 *  read +1 and -1. Empty when its label says enough. */
export function rowOf(g: ActionGraphic, c: Capability): string {
	return c.section && g.caps.filter((x) => x.kind !== 'step' && x.label === c.label).length > 1 ? c.section : ''
}

/** What a graphic key shows of its capability's offer, for redefining presets and choices: the
 *  graphics, their pins and their capabilities' ids, labels, options, sections and covered steps, never what
 *  moves live. */
export function offerShape(actions: PanelActions | null): string {
	if (!actions) return ''
	return JSON.stringify(
		actions.graphics.map((g) => [
			g.graphic,
			g.pinned,
			g.caps.map((c) => [
				c.id,
				c.label,
				c.invocable,
				c.options?.map((o) => [o.value, o.label]) ?? null,
				c.section ?? null,
				c.covered ?? null,
			]),
		]),
	)
}

/** A payload's protocol version, for the "update the module" check. */
export function versionOf(p: unknown): number | null {
	return isObject(p) ? num(p.v) : null
}
