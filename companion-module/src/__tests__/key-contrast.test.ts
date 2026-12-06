// A GREYED KEY STAYS READABLE ON EVERY COLOUR IT CAN BE (issue #2157). A key greys when its page would
// not run it, and it can be lit red, green or amber at that moment: Take refused with the Bridge down
// while its cue is on air drew grey OUT on the on-air red, about 1.5:1. Every ready key is drawn here
// as Companion draws it (the preset's style, then every feedback that holds, in order, each over the
// last) in every state below, and wherever the key is greyed its words must read on its colour.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { CompanionPresetFeedback, CompanionSimplePresetDefinition } from '@companion-module/base'
import { DARK_AMBER, DIM, GREEN, ON_AIR_WORDS, RED, UpdateFeedbacks, type FeedbacksSchema } from '../feedbacks.js'
import { PanelClient } from '../panel.js'
import { buildPresets } from '../presets.js'
import { readActions, type PanelActions, type PanelState } from '../protocol.js'
import type ModuleInstance from '../main.js'
import { FakeClock, FakeRelay, offer, rows, settle, state } from './fakes.js'

/** WCAG 2's level for normal text: a key's words are small, read at a glance from arm's length. */
const READABLE = 4.5

type Style = { color?: number; bgcolor?: number }
type Feedback = CompanionPresetFeedback<FeedbacksSchema> & { style?: Style; isInverted?: boolean }
type Def = { callback: (e: { options: Record<string, unknown> }) => unknown }

const channel = (c: number) => {
	const s = c / 255
	return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}
const luminance = (rgb: number) =>
	0.2126 * channel((rgb >> 16) & 255) + 0.7152 * channel((rgb >> 8) & 255) + 0.0722 * channel(rgb & 255)
const contrast = (a: number, b: number): number => {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
	return (hi + 0.05) / (lo + 0.05)
}

/** The feedbacks that grey a key: its page would not run it. */
const greys = (f: Feedback) => (f.feedbackId === 'allowed' || f.feedbackId === 'action_allowed') && !!f.isInverted

/** A held One-by-one folder: none, part way with part of it up or not, and at its end with part up (#2156). */
const FOLDER_STEPS: PanelState['step'][] = [
	null,
	{ next: { cue: 'cue_b', label: 'Ben' }, started: true, up: true },
	{ next: { cue: 'cue_b', label: 'Ben' }, started: true, up: false },
	{ next: null, started: true, up: true },
]

/** The pages a deck can face: every Take word, a cue on air or not, selected or not, everything allowed
 *  or nothing (the Bridge down), and a pick on the graphic with its option on air, pressable or not. */
function* situations(): Generator<{ name: string; state: PanelState; pickAllowed: boolean; pickLive: boolean }> {
	for (const selected of [null, 'cue_a', 'cue_vt'])
		for (const space of ['take', 'take-off', 'preview', 'from-the-top', null] as const)
			for (const live of [[], ['cue_a'], ['cue_vt']])
				for (const refusing of [false, true])
					for (const step of FOLDER_STEPS)
						for (const [pickAllowed, pickLive] of [
							[true, true],
							[false, true],
							[false, false],
						])
							yield {
								name: JSON.stringify({ selected, space, live, refusing, step, pickAllowed, pickLive }),
								state: state({
									selected,
									space,
									live,
									allowed: Object.fromEntries(
										['take', 'out', 'next', 'update', 'retake', 'all-out', 'select-next', 'select-prev'].map((v) => [
											v,
											!refusing,
										]),
									),
									blocked: refusing ? ['cue_a', 'cue_b', 'cue_vt'] : [],
									step,
								}),
								pickAllowed,
								pickLive,
							}
}

async function deck() {
	const relay = new FakeRelay()
	const panel = new PanelClient({ relay, clock: new FakeClock(), instance: 'x' })
	await panel.start({ key: 'k', code: '', label: '' })
	await settle()
	relay.live!.onStatus('joined')
	await settle()
	const self = {
		panel,
		label: 'noacg',
		feedbacks: {} as Record<string, Def>,
		setFeedbackDefinitions(d: Record<string, Def>) {
			this.feedbacks = d
		},
	}
	let ver = 10
	const show = (s: PanelState, pickAllowed: boolean, pickLive: boolean) => {
		ver++
		const o = offer({ actionsVer: 3_000_000 + ver })
		for (const g of o.graphics)
			if (g.graphic === 'Quiz') {
				g.live = pickLive ? 'cue_q1' : null
				for (const c of g.caps as { allowed: boolean }[]) c.allowed = pickAllowed
			}
		relay.emit('state', { ...s, ver })
		relay.emit('rows', rows())
		relay.emit('actions', o)
		UpdateFeedbacks(self as unknown as ModuleInstance)
	}
	const holds = (f: Feedback) =>
		!!self.feedbacks[String(f.feedbackId)].callback({ options: f.options }) !== !!f.isInverted
	return { show, holds }
}

test('every greyed key reads at 4.5:1 or better on whatever colour it is lit at the moment', async () => {
	const { presets } = buildPresets('noacg', rows().rows, readActions(offer()) as PanelActions)
	const keys = Object.entries(presets)
		.map(([id, p]) => [id, p as CompanionSimplePresetDefinition<never>] as const)
		.filter(([, p]) => (p.feedbacks as Feedback[]).some(greys))
	assert.ok(keys.length > 20, `${keys.length} keys can grey`)
	const { show, holds } = await deck()
	const failures = new Set<string>()
	// The colours a greyed key was lit in, to show the states reached them all.
	const litWhileGreyed = new Set<number>()
	for (const s of situations()) {
		show(s.state, s.pickAllowed, s.pickLive)
		for (const [id, preset] of keys) {
			const feedbacks = preset.feedbacks as Feedback[]
			const holding = feedbacks.filter(holds)
			if (!holding.some(greys)) continue
			const drawn: Style = { ...(preset.style as Style) }
			for (const f of holding) Object.assign(drawn, f.style)
			// The connection's own dark look (no page, offline, a control its graphic lost) is not a greyed key.
			if (drawn.bgcolor === DIM) continue
			for (const f of holding)
				if (f.style?.bgcolor !== undefined && feedbacks.indexOf(f) < feedbacks.findIndex(greys))
					litWhileGreyed.add(f.style.bgcolor)
			const ratio = contrast(drawn.color ?? 0xffffff, drawn.bgcolor ?? 0)
			if (ratio < READABLE)
				failures.add(`${id}: ${holding.map((f) => f.feedbackId).join(' + ')} → ${ratio.toFixed(2)}:1`)
		}
	}
	assert.deepEqual(
		[...litWhileGreyed].sort((a, b) => a - b),
		[GREEN, DARK_AMBER, RED].sort((a, b) => a - b),
		'the states light a greyed key red, green and dark amber',
	)
	assert.deepEqual([...failures], [])
})

test('the Take key reads at 4.5:1 or better in every state, a One-by-one folder part way included (#2156)', async () => {
	const take = buildPresets('noacg', rows().rows).presets['take'] as CompanionSimplePresetDefinition<never>
	const { show, holds } = await deck()
	const failures = new Set<string>()
	const words = new Set<number>()
	for (const s of situations()) {
		show(s.state, s.pickAllowed, s.pickLive)
		const drawn: Style = { ...(take.style as Style) }
		for (const f of (take.feedbacks as Feedback[]).filter(holds)) Object.assign(drawn, f.style)
		if (drawn.bgcolor === DIM) continue
		words.add(drawn.color ?? 0xffffff)
		const ratio = contrast(drawn.color ?? 0xffffff, drawn.bgcolor ?? 0)
		if (ratio < READABLE) failures.add(`${s.name} → ${ratio.toFixed(2)}:1`)
	}
	assert.ok(words.has(ON_AIR_WORDS), 'a state draws the on-air words')
	assert.deepEqual([...failures], [])
})
