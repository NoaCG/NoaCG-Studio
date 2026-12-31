import { InstanceBase, InstanceStatus, type SomeCompanionConfigField } from '@companion-module/base'
import { DEFAULT_ADDRESS, GetConfigFields, type ModuleConfig, type ModuleSecrets } from './config.js'
import { UpdateVariableDefinitions, variableValues, type VariablesSchema } from './variables.js'
import { UpgradeScripts } from './upgrades.js'
import {
	UpdateActions,
	pageKey,
	pressGraphicKey,
	type ActionsSchema,
	type GraphicKeyOptions,
	type PageKeyOptions,
} from './actions.js'
import { UpdateFeedbacks, type FeedbacksSchema } from './feedbacks.js'
import { UpdatePresets } from './presets.js'
import { PanelClient, type PressOutcome, type Status } from './panel.js'
import { SupabaseRelay, discoverBackend, type Relay } from './relay.js'
import { MODULE_VERSION } from './version.js'
import { offerShape, type PanelVerb } from './protocol.js'

export type ModuleSchema = {
	config: ModuleConfig
	secrets: ModuleSecrets
	actions: ActionsSchema
	feedbacks: FeedbacksSchema
	variables: VariablesSchema
}

export { UpgradeScripts }

const COMPANION_STATUS: Record<Status, InstanceStatus> = {
	pairing: InstanceStatus.BadConfig,
	connecting: InstanceStatus.Connecting,
	ok: InstanceStatus.Ok,
	'no-page': InstanceStatus.UnknownWarning,
	revoked: InstanceStatus.AuthenticationFailure,
	offline: InstanceStatus.ConnectionFailure,
	outdated: InstanceStatus.UnknownError,
}

/** How often the clock, a blinking final key and a refused flash are redrawn. */
const TICK_MS = 250

export default class ModuleInstance extends InstanceBase<ModuleSchema> {
	config!: ModuleConfig
	secrets: ModuleSecrets = { key: '' }
	panel: PanelClient = new PanelClient({ relay: idleRelay() })
	#tick: ReturnType<typeof setInterval> | null = null
	#shownRows = -1
	#shownOffer = ''
	#shownDeck = ''
	#shownValues: VariablesSchema = {}
	/** What the running panel was started with, so saving the key after pairing does not restart it. */
	#running = ''

	constructor(internal: unknown) {
		super(internal)
	}

	async init(config: ModuleConfig, _isFirstInit: boolean, secrets: ModuleSecrets): Promise<void> {
		this.#defineAll()
		this.#tick = setInterval(() => this.#redraw(true), TICK_MS)
		await this.configUpdated(config, secrets)
	}

	async destroy(): Promise<void> {
		if (this.#tick) clearInterval(this.#tick)
		await this.#teardown()
	}

	async configUpdated(config: ModuleConfig, secrets: ModuleSecrets): Promise<void> {
		this.config = {
			code: config.code ?? '',
			name: config.name ?? 'Companion',
			address: config.address || DEFAULT_ADDRESS,
		}
		this.secrets = { key: secrets?.key ?? '' }
		const running = JSON.stringify([this.secrets.key, this.config.address, this.config.name])
		if (running === this.#running && !this.config.code.trim()) return
		this.#running = running
		await this.#teardown()
		if (!this.secrets.key && !this.config.code.trim()) {
			this.panel = new PanelClient({ relay: idleRelay(), onChange: () => this.#redraw(false) })
			await this.panel.start({ key: '', code: '', label: '' })
			return
		}
		const address = this.config.address
		this.panel = new PanelClient({
			// Found on every connect step until it works, and found again after repeated refusals of
			// its access key: a backend not reachable at start, or a rotated key, recovers by itself.
			connect: async () => new SupabaseRelay(await discoverBackend(address)),
			version: MODULE_VERSION,
			onChange: () => this.#redraw(false),
			onPaired: (key) => {
				this.config = { ...this.config, code: '' }
				this.secrets = { key }
				this.#running = JSON.stringify([key, this.config.address, this.config.name])
				this.saveConfig(this.config, this.secrets)
			},
			log: (level, message) => this.log(level, message),
		})
		await this.panel.start({ key: this.secrets.key, code: this.config.code, label: this.config.name })
	}

	async #teardown(): Promise<void> {
		await this.panel.stop()
	}

	getConfigFields(): SomeCompanionConfigField[] {
		return GetConfigFields()
	}

	/** An action's callback: press, and log what happened. */
	async press(verb: PanelVerb, row = ''): Promise<PressOutcome> {
		const outcome = await this.panel.press(verb, row)
		if (!outcome.ok) this.log('info', `${verb}${row ? ` ${row}` : ''}: ${outcome.sentence}`)
		return outcome
	}

	/** A graphic key's callback: its capability by id with the arguments its options carry. */
	async pressAction(o: Partial<GraphicKeyOptions>): Promise<PressOutcome> {
		const outcome = await pressGraphicKey(this.panel, o)
		if (!outcome.ok) this.log('info', `${o.cap} on ${o.graphic}: ${outcome.sentence}`)
		return outcome
	}

	/** A page key's callback: the button that stands at its place now. */
	async pressButton(o: Partial<PageKeyOptions>): Promise<PressOutcome> {
		const outcome = await this.panel.pressButton(pageKey(o))
		if (!outcome.ok) this.log('info', `Button ${o.button} of a dashboard page: ${outcome.sentence}`)
		return outcome
	}

	#defineAll(): void {
		UpdateActions(this)
		UpdateFeedbacks(this)
		UpdateVariableDefinitions(this)
		UpdatePresets(this)
	}

	/** Push what changed to Companion. The tick only redraws what time moves: the clock, blinks and flashes. */
	#redraw(tick: boolean): void {
		const rowsVer = this.panel.rows?.rowsVer ?? -1
		// The graphics and their controls, not what moves live, decide the choices and the presets.
		const offer = offerShape(this.panel.actions)
		const deck = this.panel.deckShape
		if (rowsVer !== this.#shownRows || offer !== this.#shownOffer || deck !== this.#shownDeck) {
			this.#shownDeck = deck
			this.#shownRows = rowsVer
			this.#shownOffer = offer
			this.#defineAll()
		}
		const values = variableValues(this.panel, Date.now())
		const changed: Partial<VariablesSchema> = {}
		for (const [k, val] of Object.entries(values)) if (this.#shownValues[k] !== val) changed[k] = val
		if (Object.keys(changed).length) this.setVariableValues(changed)
		this.#shownValues = values
		if (tick) {
			this.checkFeedbacks('clip_warning', 'clip_final', 'refused', 'action_outcome', 'page_button')
			return
		}
		this.updateStatus(COMPANION_STATUS[this.panel.status], this.panel.note)
		this.checkAllFeedbacks()
	}
}

/** The relay before a backend is known: everything refuses, nothing is reached. */
function idleRelay(): Relay {
	const fail = async () => Promise.reject(new Error('Not configured'))
	return {
		pairFinish: fail,
		hello: fail,
		press: fail,
		seen: fail,
		listen: () => () => {},
		close: async () => Promise.resolve(),
	}
}
