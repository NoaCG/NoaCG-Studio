import { isObject, num } from './protocol.js'

// THE PAGES OF THE DASHBOARD ON THE KEYS (protocol §11, docs/work-specs/dashboard-pages/deck-rules.md). A key is a place on a
// page, "button 3 of Match": what stands there, what it says and whether it goes is the page's to say, and this
// holds what the page said last. Nothing here knows Companion or the network.

/** The page option's special value: the page that is open on this deck. */
export const OPEN_PAGE = '__open__'
/** Two presses of a button within this are one, except where every press counts: the same as on the page. */
export const DOUBLE_TAP_MS = 400
/** How long a key that became another button is refused: nobody has read it yet (K5). */
export const CHANGED_MS = 500
/** For this long after this deck put a cue in Preview, its Take is for that cue, whatever the key says. */
export const OWN_PICK_MS = 2000
const PAGES_MAX = 100
const BUTTONS_MAX = 128

export type DeckKind = 'cue' | 'folder' | 'figure' | 'control' | 'list' | 'verb' | 'newer'
export type Half = 'main' | 'minus'

export interface DeckButton {
	id: string
	kind: DeckKind
	name: string
	of?: string
	value?: string
	word?: string
	/** `#rrggbb` as a number. */
	color?: number
	look: string
	offer?: 'take' | 'out'
	/** A press puts it in Preview and nothing more: its cue's or folder's id. */
	picks?: string
	/** Where a press goes, once one press of the show goes to Preview. */
	goes?: 'air' | 'preview'
	/** It is what is in Preview. */
	preview?: true
	/** Take, Out or another verb, and the id of what it is about. */
	verb?: string
	about?: string
	refused?: string
	by: number
	/** Every press counts: a second one at once is no double tap. */
	counts?: true
}

export interface DeckPage {
	id: string
	name: string
	buttons: DeckButton[]
}

/** One `pages` message. */
export interface DeckMessage {
	pagesVer: number
	/** The version it changes; null where it starts the whole set anew. */
	base: number | null
	page: string
	claim: number
	order: string[]
	/** Which message of how many the change is in. */
	part: number
	parts: number
	pages: DeckPage[]
}

const KINDS: DeckKind[] = ['cue', 'folder', 'figure', 'control', 'list', 'verb']
/** What `panel_press` takes after `event:`, and in a target after `page:`. */
const PRESSABLE = /^\P{Cc}{1,96}$/u

function readButton(b: unknown): DeckButton | null {
	if (!isObject(b) || typeof b.id !== 'string' || !PRESSABLE.test(b.id)) return null
	const text = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
	const [of, value, word, refused] = [text(b.of), text(b.value), text(b.word), text(b.refused)]
	const [picks, verb, about] = [text(b.picks), text(b.verb), text(b.about)]
	return {
		id: b.id,
		kind: KINDS.includes(b.kind as DeckKind) ? (b.kind as DeckKind) : 'newer',
		name: text(b.name) ?? '',
		...(of ? { of } : {}),
		...(value ? { value } : {}),
		...(word ? { word } : {}),
		...(typeof b.color === 'string' && /^#[0-9a-f]{6}$/i.test(b.color)
			? { color: parseInt(b.color.slice(1), 16) }
			: {}),
		look: text(b.look) ?? 'off',
		...(b.offer === 'take' || b.offer === 'out' ? { offer: b.offer } : {}),
		...(picks ? { picks } : {}),
		...(b.goes === 'air' || b.goes === 'preview' ? { goes: b.goes } : {}),
		...(b.preview === true ? { preview: true as const } : {}),
		...(verb ? { verb } : {}),
		...(about ? { about } : {}),
		...(refused ? { refused } : {}),
		by: num(b.by) ?? 1,
		...(b.counts === true || b.kind === 'figure' ? { counts: true as const } : {}),
	}
}

/** Read a `pages` payload, or null when it is not one of the actions protocol this module speaks. */
export function readPages(p: unknown): DeckMessage | null {
	if (!isObject(p) || num(p.av) !== 2 || num(p.pagesVer) === null || typeof p.page !== 'string') return null
	const id = (v: unknown): v is string => typeof v === 'string' && PRESSABLE.test(v)
	const pages: DeckPage[] = []
	for (const at of Array.isArray(p.pages) ? p.pages.slice(0, PAGES_MAX) : []) {
		if (!isObject(at) || !id(at.id)) continue
		pages.push({
			id: at.id,
			name: typeof at.name === 'string' ? at.name : at.id,
			// A button that cannot be read keeps its place: the ones after it are not moved up.
			buttons: (Array.isArray(at.buttons) ? at.buttons.slice(0, BUTTONS_MAX) : []).map(
				(b) => readButton(b) ?? { id: '', kind: 'newer', name: '?', look: 'gone', by: 1, refused: UNREADABLE },
			),
		})
	}
	return {
		pagesVer: num(p.pagesVer)!,
		base: num(p.base),
		page: p.page,
		claim: num(p.claim) ?? 0,
		order: (Array.isArray(p.order) ? p.order : []).filter(id).slice(0, PAGES_MAX),
		part: num(p.part) ?? 0,
		parts: num(p.parts) ?? 1,
		pages,
	}
}

const UNREADABLE = 'Update the NoaCG module to press this button'
export const NO_PAGES = 'No dashboard pages from the operator page'
export const PAGE_GONE = 'That page was removed'
export const NO_BUTTON = 'No button is there on the page'
export const PRESSED_TWICE = 'Pressed twice at once: it went once'
export const JUST_CHANGED = 'Changed just now: look at the key and press again'

/** What a press of a key is, as somebody reads it: another text is another button. A list's row and what waits is what it sends. */
const readAs = (b: DeckButton | undefined) =>
	b
		? [
				b.id,
				b.kind,
				b.name,
				b.of,
				b.offer,
				b.picks,
				b.about,
				// A Take that was grey and goes now is another key; the others only say more or less.
				b.verb === 'take' ? !!b.refused : '',
				b.by,
				...(b.kind === 'list' ? [b.value, b.word] : []),
			].join('\n')
		: ''

/** What a key holds: its page (or the open one), its place counted from 1, and which half of a figure. */
export interface PageKey {
	page: string
	button: number
	half: Half
}

/** What stands at a key now, or why nothing does. */
export type KeyAt = { button: DeckButton; page: DeckPage } | { none: string }

export class Deck {
	#held: { pagesVer: number; claim: number; order: string[]; pages: Map<string, DeckPage> } | null = null
	/** A change in several messages, until all of them are here: it is taken in whole or not at all. */
	#arriving: { m: DeckMessage; got: Map<number, DeckPage[]> } | null = null
	/** When each place, `<page>\n<number>`, last became another button, and when another page was opened. */
	readonly #changed = new Map<string, number>()
	#turned = -Infinity
	#open: string | null = null
	/** What this deck put in Preview last, and when. */
	#picked = { target: '', at: -Infinity }
	#shape = ''

	get version(): number {
		return this.#held?.pagesVer ?? -1
	}
	get claim(): number {
		return this.#held?.claim ?? -1
	}
	/** Every page in order; null when the operator page said nothing of pages. */
	get pages(): DeckPage[] | null {
		const held = this.#held
		return held && held.order.flatMap((id) => held.pages.get(id) ?? [])
	}
	/** What the lists of choices and the ready keys are made of: another text, other ones. */
	get shape(): string {
		return this.#shape
	}
	get open(): DeckPage | null {
		return this.pages?.find((p) => p.id === this.#open) ?? null
	}

	/** Take a message in. False when one before it was lost: the page is asked for all of them. */
	take(m: DeckMessage, now: number): boolean {
		const held = this.#held
		if (held && (m.claim < held.claim || (m.claim === held.claim && m.base !== null && m.pagesVer < held.pagesVer)))
			return true
		if (m.base !== null && (!held || held.claim !== m.claim || m.base !== held.pagesVer)) return false
		let sent = m.pages
		if (m.parts > 1) {
			const a = this.#arriving
			const goesOn =
				a &&
				a.m.claim === m.claim &&
				a.m.pagesVer === m.pagesVer &&
				a.m.base === m.base &&
				a.m.parts === m.parts &&
				!a.got.has(m.part)
			const got = goesOn ? a.got : new Map<number, DeckPage[]>()
			got.set(m.part, m.pages)
			this.#arriving = { m, got }
			// Until the last one is here the version stays the old one, so a lost part is asked for at the next beat.
			if (got.size < m.parts) return true
			sent = [...got.values()].flat()
		}
		this.#arriving = null
		const was = this.pages
		const pages = new Map(m.base === null ? [] : held!.pages)
		for (const p of sent) pages.set(p.id, p)
		for (const id of pages.keys()) if (!m.order.includes(id)) pages.delete(id)
		this.#held = { pagesVer: m.pagesVer, claim: m.claim, order: m.order, pages }
		this.#note(was, now)
		return true
	}

	#note(was: DeckPage[] | null, now: number): void {
		const pages = this.pages!
		for (const p of pages) {
			const before = was?.find((x) => x.id === p.id)
			const places = Math.max(p.buttons.length, before?.buttons.length ?? 0)
			for (let i = 0; i < places; i++)
				if (
					readAs(p.buttons[i]) !== readAs(before?.buttons[i]) &&
					!this.#ownDoing(p.buttons[i], before?.buttons[i], now)
				)
					this.#changed.set(`${p.id}\n${i + 1}`, now)
		}
		for (const [place, at] of this.#changed) if (now - at > CHANGED_MS) this.#changed.delete(place)
		if (!pages.some((p) => p.id === this.#open)) {
			// The page in its place, or the last one; the first where none was open.
			const at = was?.findIndex((p) => p.id === this.#open) ?? -1
			const next = pages.length ? pages[Math.min(Math.max(at, 0), pages.length - 1)].id : this.#open
			if (next !== this.#open) this.#turned = now
			this.#open = next
		}
		this.#shape = JSON.stringify(pages.map((p) => [p.id, p.name, p.buttons.map((b) => [b.kind, b.name, b.by])]))
	}

	/** Take came to name the very cue that this deck put in Preview, and nothing else of it changed. */
	#ownDoing(b: DeckButton | undefined, was: DeckButton | undefined, now: number): boolean {
		if (b?.verb !== 'take' || !was || now - this.#picked.at >= OWN_PICK_MS || b.about !== this.#picked.target)
			return false
		const rest = { about: '', refused: '' }
		return was.about !== b.about && readAs({ ...b, ...rest }) === readAs({ ...was, ...rest })
	}
	/** This deck pressed a key that puts `target` in Preview, whatever comes of it; '' when nobody can say which. */
	picks(target: string, now: number): void {
		this.#picked = { target, at: now }
	}

	/** What a press of this Take is for: what this deck put in Preview just now, also when that never got there, else what the key says. */
	takes(b: DeckButton, now: number): string | undefined {
		return now - this.#picked.at < OWN_PICK_MS ? this.#picked.target : b.about
	}
	/** This key of Take does not say yet what a press of it is for. */
	behind(b: DeckButton, now: number): boolean {
		return b.verb === 'take' && this.takes(b, now) !== b.about
	}

	/** Open the page before or after; false at the end. */
	turn(by: -1 | 1, now: number): boolean {
		const pages = this.pages ?? []
		const next = pages[pages.findIndex((p) => p.id === this.#open) + by]
		if (!next || !this.open) return false
		this.#open = next.id
		this.#turned = now
		return true
	}
	/** Whether there is a page before or after the open one. */
	turns(by: -1 | 1): boolean {
		const pages = this.pages ?? []
		const at = pages.findIndex((p) => p.id === this.#open)
		return at >= 0 && !!pages[at + by]
	}

	at(key: PageKey): KeyAt {
		if (!this.#held) return { none: NO_PAGES }
		const page = key.page === OPEN_PAGE ? this.open : this.pages!.find((p) => p.id === key.page)
		if (!page) return { none: this.pages!.length ? PAGE_GONE : NO_PAGES }
		const button = page.buttons[key.button - 1]
		if (!button || (key.half === 'minus' && button.kind !== 'figure')) return { none: NO_BUTTON }
		return { button, page }
	}

	/** Whether the key became another button so lately that a finger on it was meant for the last one (K5). */
	justChanged(key: PageKey, at: { page: DeckPage }, now: number): boolean {
		const since = Math.max(
			this.#changed.get(`${at.page.id}\n${key.button}`) ?? -Infinity,
			key.page === OPEN_PAGE ? this.#turned : -Infinity,
		)
		return now - since < CHANGED_MS
	}
}

/** What a press of this key is on the wire. */
export function pressOf(
	key: PageKey,
	{ button, page }: { button: DeckButton; page: DeckPage },
	about?: string,
): { target: string; cap: string; args: Record<string, unknown> } {
	const figure = button.kind === 'figure'
	return {
		target: `page:${page.id}`,
		cap: `${figure ? 'step' : 'event'}:${button.id}`,
		args: figure ? { delta: key.half === 'minus' ? -1 : 1 } : button.verb === 'take' && about ? { about } : {},
	}
}

/** The row a press's outcome is kept by: each half of a figure shows its own. */
export const rowOf = (key: PageKey, at: { button: DeckButton; page: DeckPage }): string => {
	const { target, cap } = pressOf(key, at)
	return `${target}/${cap}${key.half === 'minus' ? ' -' : ''}`
}

/** The words on a key. */
export function keyText(key: PageKey, b: DeckButton): string {
	if (b.kind === 'figure')
		return key.half === 'minus' ? `${b.name}\\n-${b.by}` : [b.name, b.value, `+${b.by}`].filter(Boolean).join('\\n')
	return [
		b.name,
		b.kind === 'list' || b.kind === 'verb' ? b.value : undefined,
		b.kind === 'control' ? undefined : b.word,
		b.goes && (b.goes === 'preview' ? '→ PVW' : '→ AIR'),
	]
		.filter(Boolean)
		.join('\\n')
}
