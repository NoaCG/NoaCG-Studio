// THE PAGES OF THE DASHBOARD ON THE KEYS (docs/work-specs/dashboard-pages/deck-rules.md, protocol §11), over a fake relay: a key
// is a place on a page, it shows what stands there now, its press names that button by its id, and a key that
// just became another button is refused.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PanelClient } from '../panel.js'
import {
	CHANGED_MS,
	DOUBLE_TAP_MS,
	JUST_CHANGED,
	NO_BUTTON,
	NO_PAGES,
	OPEN_PAGE,
	OWN_PICK_MS,
	PAGE_GONE,
	type PageKey,
} from '../deck.js'
import type { ActionPress } from '../protocol.js'
import {
	AMBER,
	BLACK,
	DARK_AMBER,
	DIM,
	GREEN,
	GREY,
	GREYED,
	RED,
	WHITE,
	dimmed,
	pageButtonStyle,
} from '../feedbacks.js'
import { UpdateActions, pageKey } from '../actions.js'
import { buildPresets, pagePresets } from '../presets.js'
import { variableValues } from '../variables.js'
import type ModuleInstance from '../main.js'
import { FakeClock, FakeRelay, offer, rows, settle, state } from './fakes.js'

type Json = Record<string, unknown>
const cue = (id: string, over: Json = {}): Json => ({
	id,
	kind: 'cue',
	name: id.toUpperCase(),
	look: 'off',
	offer: 'take',
	...over,
})
const home = {
	id: 'home',
	kind: 'figure',
	name: 'FALCONS',
	of: 'Bug',
	value: '3',
	look: 'off',
	by: 2,
	color: '#1f4f8f',
}
const goal = { id: 'goal', kind: 'control', name: 'Goal', of: 'Bug', look: 'off' }
const MATCH = { id: 'match', name: 'Match', buttons: [cue('anna'), home, goal] }
const STUDIO = { id: 'studio', name: 'Studio', buttons: [cue('ben')] }
const whole = (pages: Json[] = [MATCH, STUDIO], ver = 3_000_001): Json => ({
	av: 2,
	pagesVer: ver,
	base: null,
	page: 'page0000page0000',
	claim: 3,
	order: pages.map((p) => p.id),
	pages,
})
const change = (page: Json, ver: number, base = ver - 1, order = ['match', 'studio']): Json => ({
	...whole([page], ver),
	base,
	order,
})
const at = (button: number, page = 'match', half: PageKey['half'] = 'main'): PageKey => ({ page, button, half })

async function deck(first: Json | null = whole()) {
	const relay = new FakeRelay()
	const clock = new FakeClock()
	const panel = new PanelClient({ relay, clock, instance: 'deck' })
	await panel.start({ key: 'ncpk_test', code: '', label: 'Desk' })
	await settle()
	relay.live!.onStatus('joined')
	await settle()
	relay.emit('state', state())
	relay.emit('rows', rows())
	relay.emit('actions', offer())
	if (first) relay.emit('pages', first)
	// The keys were there long enough to be read.
	await clock.advance(CHANGED_MS)
	const sent = () => relay.presses() as unknown as ActionPress[]
	const text = (key: PageKey) => pageButtonStyle(panel, key).text
	return { relay, clock, panel, sent, text }
}

test('a key presses the button at its place by its id, from the version it was drawn from', async () => {
	const { panel, sent, relay } = await deck()
	assert.equal((await panel.pressButton(at(1))).ok, true)
	const { id, ...press } = sent()[0]
	assert.match(id, /^deck:\d+$/)
	assert.deepEqual(press, {
		v: 2,
		verb: 'graphic-action',
		target: 'page:match',
		cap: 'event:anna',
		args: {},
		seen: 3_000_001,
		instance: '',
	})
	await panel.pressButton(at(2))
	await panel.pressButton(at(2, 'match', 'minus'))
	assert.deepEqual(
		sent()
			.slice(1)
			.map((p) => [p.cap, p.args]),
		[
			['step:home', { delta: 1 }],
			['step:home', { delta: -1 }],
		],
	)
	relay.emit('settled', { av: 2, id: sent()[2].id, panel: 'k1', outcome: 'accepted' })
	assert.equal(panel.lastPress, 'Done')
})

test('the key follows the page: another button at its place is what it shows and presses', async () => {
	const { relay, clock, panel, sent, text } = await deck()
	relay.emit('pages', change({ ...MATCH, buttons: [goal, cue('anna'), home] }, 3_000_002))
	assert.equal(text(at(1)), 'Goal')
	assert.equal((await panel.pressButton(at(1))).sentence, JUST_CHANGED)
	assert.equal(sent().length, 0)
	await clock.advance(CHANGED_MS)
	await panel.pressButton(at(1))
	assert.deepEqual([sent()[0].cap, sent()[0].seen], ['event:goal', 3_000_002])
})

test('a second tap in the half second after Take became Out is refused; plus counts every press', async () => {
	const { relay, clock, panel, sent } = await deck()
	await panel.pressButton(at(1))
	relay.emit(
		'pages',
		change({ ...MATCH, buttons: [cue('anna', { look: 'air', word: 'On air', offer: 'out' }), home, goal] }, 3_000_002),
	)
	assert.equal((await panel.pressButton(at(1))).ok, false)
	assert.equal(sent().length, 1)
	for (let i = 0; i < 5; i++) {
		relay.emit(
			'pages',
			change({ ...MATCH, buttons: [cue('anna'), { ...home, value: String(4 + i) }, goal] }, 3_000_003 + i),
		)
		await panel.pressButton(at(2))
	}
	assert.equal(sent().length, 6, 'a new figure is the same button')
	await clock.advance(CHANGED_MS)
	assert.equal((await panel.pressButton(at(1))).ok, true)
})

test('an empty place, a page that was removed and a page of an older operator page say so and send nothing', async () => {
	const { relay, panel, sent } = await deck()
	const says = async (key: PageKey) => (await panel.pressButton(key)).sentence
	assert.equal(await says(at(9)), NO_BUTTON)
	assert.equal(await says(at(1, 'match', 'minus')), NO_BUTTON, 'a cue has no minus')
	assert.equal(await says(at(1, 'gone')), PAGE_GONE)
	relay.emit('pages', whole([], 3_000_002))
	assert.equal(await says(at(1)), NO_PAGES, 'the dashboard was turned off')
	assert.equal(sent().length, 0)
	const old = await deck(null)
	assert.equal((await old.panel.pressButton(at(1))).sentence, NO_PAGES)
	assert.equal(old.panel.deck, null)
	assert.deepEqual(pagePresets('noacg', old.panel.deck).groups, [])
})

test('what the page would not run is refused here with its own words', async () => {
	const { panel, sent } = await deck(whole([{ ...MATCH, buttons: [{ ...goal, refused: 'Bug is off air' }] }]))
	assert.equal((await panel.pressButton(at(1))).sentence, 'Bug is off air')
	assert.equal(sent().length, 0)
	assert.equal(pageButtonStyle(panel, at(1)).bgcolor, AMBER, 'it shows that it was refused')
})

test("the open page is this deck's own: it turns, stops at the ends, and its keys are new ones for half a second", async () => {
	const { relay, clock, panel, sent, text } = await deck()
	const open = at(1, OPEN_PAGE)
	assert.equal(text(open), 'ANNA')
	assert.equal(panel.turnPage(-1), false)
	assert.equal(panel.turnPage(1), true)
	assert.deepEqual([text(open), variableValues(panel, 0).deck_page], ['BEN', 'Studio'])
	assert.equal(panel.turnPage(1), false)
	assert.equal((await panel.pressButton(open)).sentence, JUST_CHANGED)
	await clock.advance(CHANGED_MS)
	await panel.pressButton(open)
	assert.deepEqual([sent()[0].target, sent()[0].cap], ['page:studio', 'event:ben'])
	relay.emit('pages', whole([MATCH], 3_000_002))
	assert.equal(text(open), 'ANNA', 'its page was removed: the one beside it')
	assert.equal((await panel.pressButton(open)).sentence, JUST_CHANGED)
})

test('a lost change asks for the whole set, by the next change and by the beat', async () => {
	const { relay, text } = await deck()
	const hellos = relay.count('hello')
	relay.emit('pages', change({ ...MATCH, buttons: [goal] }, 3_000_003))
	await settle()
	assert.equal(relay.count('hello'), hellos + 1)
	assert.equal(text(at(1)), 'ANNA', 'nothing is guessed from half a change')
	relay.emit('pages', whole([{ ...MATCH, buttons: [goal] }, STUDIO], 3_000_003))
	assert.equal(text(at(1)), 'Goal')
	const beat = { v: 1, page: 'page0000page0000', claim: 3, ver: 5, rowsVer: 1, actionsVer: 3_000_010 }
	relay.emit('beat', { ...beat, pagesVer: 3_000_003 })
	await settle()
	assert.equal(relay.count('hello'), hellos + 1, 'nothing was missed')
	relay.emit('beat', { ...beat, pagesVer: 3_000_004 })
	await settle()
	assert.equal(relay.count('hello'), hellos + 2)
})

test('a change in several messages is taken in whole: one that is lost leaves the keys and their version as they were', async () => {
	const { relay, clock, panel, sent, text } = await deck()
	panel.turnPage(1)
	await clock.advance(CHANGED_MS)
	const order = ['match', 'studio']
	const up = { ...STUDIO, buttons: [cue('ben', { look: 'air', offer: 'out' })] }
	const parts = (base: number | null, ver: number) =>
		[MATCH, up].map((p, part) => ({ ...whole([p], ver), base, order, part, parts: 2 }))
	const [one, two] = parts(3_000_001, 3_000_002)
	relay.emit('pages', one)
	await panel.pressButton(at(1, 'studio'))
	assert.equal(sent()[0].seen, 3_000_001, 'the key still shows Take, and its press says so')
	const hellos = relay.count('hello')
	const beat = { v: 1, page: 'page0000page0000', claim: 3, ver: 5, rowsVer: 1, actionsVer: 3_000_010 }
	relay.emit('beat', { ...beat, pagesVer: 3_000_002 })
	await settle()
	assert.equal(relay.count('hello'), hellos + 1, 'the beat finds the loss')
	// The whole set again, its first message twice: the open page stays open.
	const [first, second] = parts(null, 3_000_002)
	for (const m of [first, first, second]) relay.emit('pages', m)
	assert.equal(panel.deck!.version, 3_000_002)
	assert.equal(panel.deck!.open?.id, 'studio')
	assert.equal(pageButtonStyle(panel, at(1, 'studio')).bgcolor, DARK_AMBER, 'its press is still out')
	relay.emit('pages', { ...two, base: 3_000_002, pagesVer: 3_000_003 })
	assert.equal(panel.deck!.version, 3_000_002)
	assert.equal(text(at(1)), 'ANNA')
})

test('a double tap leaves the key saying what the first tap came to', async () => {
	const { relay, clock, panel, sent } = await deck()
	await panel.pressButton(at(1))
	relay.emit(
		'pages',
		change({ ...MATCH, buttons: [cue('anna', { look: 'air', offer: 'out' }), home, goal] }, 3_000_002),
	)
	await clock.advance(120)
	await panel.pressButton(at(1))
	relay.emit('settled', { av: 2, id: sent()[0].id, panel: 'k1', outcome: 'accepted' })
	assert.equal(pageButtonStyle(panel, at(1)).bgcolor, RED)
	await panel.pressButton(at(3))
	await clock.advance(120)
	await panel.pressButton(at(3))
	relay.emit('settled', { av: 2, id: sent()[1].id, panel: 'k1', outcome: 'refused', note: 'Sure?' })
	assert.equal(panel.lastPress, 'Sure?', 'a question is there to be read')
	assert.equal(sent().length, 2)
})

test('a double tap goes once; a list that moved to another row is another button', async () => {
	const list = { id: 'list', kind: 'list', name: 'Regions', value: 'North', word: '1 to update', look: 'off' }
	const next = { id: 'next', kind: 'control', name: 'Next', look: 'off' }
	const page = (over: Json = {}) => ({ ...MATCH, buttons: [{ ...list, ...over }, next, { ...goal, counts: true }] })
	const { relay, clock, panel, sent } = await deck(whole([page(), STUDIO]))
	const press = async (n: number) => (await panel.pressButton(at(n))).ok
	for (const n of [1, 2]) {
		assert.equal(await press(n), true)
		assert.equal(await press(n), false)
		await clock.advance(400)
		assert.equal(await press(n), true)
	}
	assert.deepEqual([await press(3), await press(3)], [true, true], 'every one of these counts')
	assert.equal(sent().length, 6)
	await clock.advance(CHANGED_MS)
	relay.emit('pages', change(page({ value: 'South' }), 3_000_002))
	assert.equal(await press(1), false)
	await clock.advance(CHANGED_MS)
	assert.equal(await press(1), true)
})

test("another operator page takes over: its pages count, and an older one's do not", async () => {
	const { relay, panel, text } = await deck()
	relay.emit('state', state({ claim: 4 }))
	assert.equal(panel.deck, null, 'nothing is known of its pages yet')
	relay.emit('pages', { ...whole([{ ...MATCH, buttons: [goal] }], 4_000_001), claim: 4 })
	assert.equal(text(at(1)), 'Goal')
	relay.emit('pages', whole([MATCH], 3_000_009))
	assert.equal(text(at(1)), 'Goal')
})

test('red is on air only, and every state has its look', async () => {
	const looks: [Json, Json][] = [
		[cue('a'), { bgcolor: BLACK, color: WHITE }],
		[cue('a', { color: '#1f4f8f' }), { bgcolor: 0x1f4f8f, color: WHITE }],
		[cue('a', { look: 'air', offer: 'out', color: '#1f4f8f' }), { bgcolor: RED, color: WHITE }],
		[cue('a', { look: 'sending', offer: 'out' }), { bgcolor: DARK_AMBER, color: WHITE }],
		[cue('a', { look: 'last', offer: 'out' }), { bgcolor: DARK_AMBER, color: WHITE }],
		[
			{ ...goal, look: 'on' },
			{ bgcolor: GREEN, color: WHITE },
		],
		[
			{ ...goal, look: 'gone', refused: 'Gone' },
			{ bgcolor: DIM, color: GREY },
		],
		[cue('a', { refused: 'No' }), { bgcolor: BLACK, color: GREY }],
		[
			{ ...home, refused: 'No' },
			{ bgcolor: dimmed(0x1f4f8f), color: GREYED },
		],
	]
	for (const [button, style] of looks) {
		const { panel } = await deck(whole([{ ...MATCH, buttons: [button] }]))
		const { text: _text, ...shown } = pageButtonStyle(panel, at(1))
		assert.deepEqual(shown, style, JSON.stringify(button))
	}
	const { panel, text } = await deck(
		whole([{ ...MATCH, buttons: [cue('anna', { look: 'air', word: 'On air', offer: 'out' }), home, goal] }]),
	)
	assert.deepEqual(
		[text(at(1)), text(at(2)), text(at(2, 'match', 'minus')), text(at(3))],
		['ANNA\\nOn air', 'FALCONS\\n3\\n+2', 'FALCONS\\n-2', 'Goal'],
	)
	assert.deepEqual(pageButtonStyle(panel, at(9)), { text: '', color: GREY, bgcolor: BLACK })
})

test('a page that is running, failed or not known shows it on the key that was pressed, each half for itself', async () => {
	const { relay, panel, sent } = await deck()
	await panel.pressButton(at(2))
	assert.equal(pageButtonStyle(panel, at(2)).bgcolor, DARK_AMBER)
	assert.equal(pageButtonStyle(panel, at(2, 'match', 'minus')).bgcolor, 0x1f4f8f)
	relay.emit('settled', { av: 2, id: sent()[0].id, panel: 'k1', outcome: 'unknown' })
	assert.deepEqual(
		[pageButtonStyle(panel, at(2)).bgcolor, pageButtonStyle(panel, at(2)).text],
		[AMBER, 'FALCONS\\n3\\n+2\\n?'],
	)
	await panel.pressButton(at(2))
	relay.emit('settled', { av: 2, id: sent()[1].id, panel: 'k1', outcome: 'refused', note: 'BUG is off air' })
	assert.equal(pageButtonStyle(panel, at(2)).bgcolor, AMBER)
	assert.equal(panel.lastPress, 'BUG is off air')
	await panel.pressButton(at(1))
	relay.emit('settled', { av: 2, id: sent()[2].id, panel: 'k1', outcome: 'unknown' })
	relay.emit(
		'pages',
		change({ ...MATCH, buttons: [cue('anna', { look: 'air', offer: 'out' }), home, goal] }, 3_000_002),
	)
	assert.deepEqual(
		[pageButtonStyle(panel, at(1)).bgcolor, pageButtonStyle(panel, at(1)).text],
		[RED, 'ANNA\\n?'],
		'what is on air is red, whatever the press came to',
	)
})

test('ready keys: each page, a minus for a figure, and one set that turns', async () => {
	const { panel } = await deck()
	const { presets, groups } = pagePresets('noacg', panel.deck)
	assert.deepEqual(
		groups.map((g) => [g.name, g.ids.length]),
		[
			['The page open on this deck', 2 + 4],
			['Match', 4],
			['Studio', 1],
		],
	)
	const keys = groups[1].ids.map((id) => presets[id]!)
	assert.deepEqual(
		keys.map((k) => (k.steps[0].down as { options: Json }[])[0].options),
		[
			{ page: 'match', button: 1, half: 'main' },
			{ page: 'match', button: 2, half: 'main' },
			{ page: 'match', button: 2, half: 'minus' },
			{ page: 'match', button: 3, half: 'main' },
		],
	)
	const before = groups[1].ids[0]
	const { relay, panel: after } = await deck()
	relay.emit('pages', change({ ...MATCH, name: 'Game', buttons: [goal, home] }, 3_000_002))
	assert.equal(
		pagePresets('noacg', after.deck).groups[1].ids[0],
		before,
		'a place keeps its id when its button changes',
	)
	const all = buildPresets('noacg', [], null, panel.deck)
	for (const s of all.structure)
		for (const d of s.definitions)
			if (typeof d === 'object' && d.type === 'simple') for (const id of d.presets) assert.ok(all.presets[id])
})

test('the action presses through the module, and an option typed by hand is read safely', async () => {
	const { panel } = await deck()
	const pressed: unknown[] = []
	let actions: Record<string, { callback: (e: { options: Json }) => unknown }> = {}
	const self = {
		panel,
		setActionDefinitions: (d: typeof actions) => (actions = d),
		pressButton: async (o: Json) => pressed.push(pageKey(o)),
	}
	UpdateActions(self as unknown as ModuleInstance)
	await actions.page_button.callback({ options: { page: 'match', button: '2', half: 'minus' } })
	await actions.page_button.callback({ options: { page: 'match', button: 'x', half: '' } })
	assert.deepEqual(pressed, [at(2, 'match', 'minus'), at(0)])
	await actions.turn_page.callback({ options: { by: '1' } })
	assert.equal(panel.deck!.open!.id, 'studio')
})

test('a payload that is not one, or that this module cannot read whole, breaks nothing', async () => {
	const { relay, panel, text } = await deck()
	for (const p of [null, 7, {}, { av: 3, pagesVer: 9 }, { av: 2, pagesVer: 'x', page: 'p' }]) relay.emit('pages', p)
	assert.equal(text(at(1)), 'ANNA')
	relay.emit(
		'pages',
		change(
			{ ...MATCH, buttons: [{ kind: 'cue' }, { id: 'new', kind: 'hologram', name: 'Later', look: 'spinning' }, goal] },
			3_000_002,
		),
	)
	assert.deepEqual(
		[text(at(1)), text(at(2)), text(at(3))],
		['?', 'Later', 'Goal'],
		'the ones after it keep their places',
	)
	assert.match((await panel.pressButton(at(1))).sentence, /Changed just now|Update the NoaCG module/)
})

const pick = (id: string, over: Json = {}): Json => ({
	id,
	kind: 'cue',
	name: id.toUpperCase(),
	look: 'off',
	picks: `cue-${id}`,
	...over,
})
const take = (about: string | null, over: Json = {}): Json => ({
	id: 'take',
	kind: 'verb',
	verb: 'take',
	name: 'Take',
	look: 'off',
	...(about ? { about: `cue-${about}`, value: about.toUpperCase() } : { refused: 'Nothing in preview.' }),
	...over,
})
const first = (...buttons: Json[]): Json => ({ id: 'match', name: 'Match', buttons })

test('a page where a press goes to Preview: the cue is green, and Take is the lightest key and says what it takes', async () => {
	const { panel } = await deck(
		whole([
			first(pick('anna', { preview: true }), pick('ben', { look: 'air' }), take('anna'), take(null, { id: 'grey' })),
		]),
	)
	assert.deepEqual(
		[1, 2, 3, 4].map((n) => pageButtonStyle(panel, at(n)).bgcolor),
		[GREEN, RED, WHITE, BLACK],
	)
	assert.deepEqual(pageButtonStyle(panel, at(3)), { text: 'Take\\nANNA', color: BLACK, bgcolor: WHITE })
})

test('each cue says where its press goes, and one that goes straight to air leaves Take about what is in Preview', async () => {
	const score = cue('score', { goes: 'air' })
	const { panel, sent } = await deck(
		whole([first(pick('anna', { preview: true, word: 'In preview', goes: 'preview' }), score, take('anna'))]),
	)
	assert.deepEqual(
		[1, 2].map((n) => pageButtonStyle(panel, at(n)).text),
		['ANNA\\nIn preview\\n→ PVW', 'SCORE\\n→ AIR'],
	)
	assert.equal((await panel.pressButton(at(2))).ok, true)
	assert.equal((await panel.pressButton(at(3))).ok, true)
	assert.deepEqual(sent()[1].args, { about: 'cue-anna' })
})

test('a cue and Take right after it both go, before the key says so and just after', async () => {
	const { relay, clock, panel, sent } = await deck(whole([first(pick('anna'), pick('ben'), take(null))]))
	assert.equal((await panel.pressButton(at(3))).ok, false, 'nothing is in Preview')
	assert.equal((await panel.pressButton(at(1))).ok, true)
	assert.equal((await panel.pressButton(at(3))).ok, true)
	assert.deepEqual(
		sent().map((p) => p.cap),
		['event:anna', 'event:take'],
	)
	// Its own pick is drawn: Take is no new button.
	await clock.advance(CHANGED_MS)
	await panel.pressButton(at(2))
	relay.emit(
		'pages',
		change(first(pick('anna'), pick('ben', { preview: true }), take('ben')), 3_000_002, 3_000_001, ['match']),
	)
	assert.equal((await panel.pressButton(at(3))).ok, true)
	// Somebody else moved it: that is one.
	relay.emit(
		'pages',
		change(first(pick('anna', { preview: true }), pick('ben'), take('anna')), 3_000_003, 3_000_002, ['match']),
	)
	await clock.advance(CHANGED_MS - 1)
	assert.equal((await panel.pressButton(at(3))).sentence, JUST_CHANGED)
	await clock.advance(1)
	assert.equal((await panel.pressButton(at(3))).ok, true)
})

test('Take that turned grey for the cue this deck picked is refused with its words', async () => {
	const { relay, panel, sent } = await deck(whole([first(pick('anna'), take(null))]))
	await panel.pressButton(at(1))
	relay.emit(
		'pages',
		change(
			first(pick('anna', { preview: true }), take('anna', { refused: 'ANNA is up already.' })),
			3_000_002,
			3_000_001,
			['match'],
		),
	)
	assert.equal((await panel.pressButton(at(2))).sentence, 'ANNA is up already.')
	assert.equal(sent().length, 1)
})

test('Take says what it is for: what this deck pressed last, also when that never got to Preview', async () => {
	const { clock, panel, sent } = await deck(whole([first(pick('anna', { preview: true }), pick('ben'), take('anna'))]))
	await panel.pressButton(at(3))
	await clock.advance(DOUBLE_TAP_MS)
	// The page refused it, it is late, or somebody put Anna back: the key says Anna all along.
	await panel.pressButton(at(2))
	await panel.pressButton(at(3))
	await clock.advance(OWN_PICK_MS)
	await panel.pressButton(at(3))
	assert.deepEqual(
		sent().map((p) => [p.cap, p.args]),
		[
			['event:take', { about: 'cue-anna' }],
			['event:ben', {}],
			['event:take', { about: 'cue-ben' }],
			['event:take', { about: 'cue-anna' }],
		],
	)
})

test('Out that names another cue is another key, also just after a pick, and so is a Take that was grey', async () => {
	const { relay, clock, panel, sent } = await deck(
		whole([
			first(
				pick('anna'),
				take('ben', { id: 'out', verb: 'out', name: 'Out' }),
				take('anna', { refused: 'ANNA is up already.' }),
			),
		]),
	)
	await panel.pressButton(at(1))
	relay.emit(
		'pages',
		change(
			first(pick('anna'), take('anna', { id: 'out', verb: 'out', name: 'Out' }), take('anna')),
			3_000_002,
			3_000_001,
			['match'],
		),
	)
	assert.equal((await panel.pressButton(at(2))).sentence, JUST_CHANGED)
	assert.equal((await panel.pressButton(at(3))).sentence, JUST_CHANGED)
	assert.equal(sent().length, 1)
	await clock.advance(CHANGED_MS)
	assert.equal((await panel.pressButton(at(3))).ok, true)
})

test('a cue key that the module refuses is still what Take is for, and one that is gone leaves Take for nothing', async () => {
	const start = first(pick('anna', { preview: true }), pick('ben'), take('anna'))
	const cases: [string, Json, string | undefined][] = [
		['renamed just now', first(pick('anna'), pick('ben', { name: 'BENJAMIN' }), take('anna')), 'cue-ben'],
		['refused', first(pick('anna'), pick('ben', { refused: 'This cue was deleted' }), take('anna')), 'cue-ben'],
		[
			'another button now',
			first(pick('anna'), { id: 'x', kind: 'control', name: 'Goal', look: 'off' }, take('anna')),
			undefined,
		],
		['gone', first(pick('anna'), take('anna')), undefined],
	]
	for (const [what, then, about] of cases) {
		const { relay, clock, panel, sent } = await deck(whole([start]))
		relay.emit('pages', change(then, 3_000_002, 3_000_001, ['match']))
		// Not the wait of a key that changed: what is asked here is what Take is for.
		if (what === 'refused') await clock.advance(CHANGED_MS)
		assert.equal((await panel.pressButton(what === 'gone' ? at(9) : at(2))).ok, false, what)
		if (what === 'gone') await clock.advance(CHANGED_MS)
		await panel.pressButton(what === 'gone' ? at(2) : at(3))
		assert.deepEqual(
			sent().map((p) => [p.cap, p.args]),
			[['event:take', about ? { about } : {}]],
			what,
		)
	}
})
