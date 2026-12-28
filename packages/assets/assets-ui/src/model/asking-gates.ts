import type { SettingView } from '@omne-harness/assets-protocol'
import type { SettingsDriver } from './settings-driver.ts'
import type { Row } from './settings-machine.ts'
import { waitsToReadAsPermission, willTakePick } from './setting-display.ts'

export type AskingGate = Readonly<{ key: string; title: string }>
export type LeaveGate = AskingGate & Readonly<{ purpose: string }>

export const ASK = 'ask'
const UNASKED = 'auto'
/** The pauses before a refused gate is sent again: the server takes a while to settle the gates of an enable. */
export const GATE_DELAYS_MS: readonly number[] = [1_000, 4_000, 15_000, 30_000]

const takesOnlyLeave = (view: SettingView): boolean =>
  view.kind === 'permission'
    ? !view.choices.some(choice => choice.value === ASK)
    : waitsToReadAsPermission(view) && willTakePick(view, UNASKED) && !willTakePick(view, ASK)

type Permission = Extract<SettingView, { kind: 'permission' }>

/** Whether nobody gave this leave: it stands at its default, or the tenant took it back. What the organization forbids no tenant can give. */
const notGiven = ({ effective }: Permission): boolean =>
  effective.kind === 'prohibited' ? effective.by === 'tenant' : isAt(effective, 'deny')

const isAt = (effective: Permission['effective'], value: string): boolean =>
  effective.kind === 'value' && effective.value === value

function takesUnasked(view: SettingView): boolean {
  if (view.kind !== 'permission' || view.editable.kind !== 'yes') return false
  if (!(takesOnlyLeave(view) ? notGiven(view) : isAt(view.effective, ASK))) return false
  const offered = view.choices.some(choice => choice.value === UNASKED)
  return offered && (view.bound === null || view.bound.includes(UNASKED))
}

/** Whether no one may set this gate not to ask: its choices hold no such one. */
export function alwaysAsks(view: SettingView): boolean {
  if (view.kind === 'permission')
    return (
      view.choices.some(choice => choice.value === ASK) &&
      !view.choices.some(choice => choice.value === UNASKED)
    )
  return waitsToReadAsPermission(view) && !willTakePick(view, UNASKED) && willTakePick(view, ASK)
}

function willStart(view: SettingView, from: string): boolean {
  if (!waitsToReadAsPermission(view) || view.kind !== 'ordinary') return false
  const value = view.effective.value.kind === 'set' ? view.effective.value.value : undefined
  const pick =
    value?.kind === 'object' ? value.entries.find(entry => entry.key === 'pick')?.value : undefined
  return pick?.kind === 'string' && pick.value === from
}
const willAsk = (view: SettingView): boolean => willStart(view, ASK)

const asks = (view: SettingView): boolean =>
  willAsk(view) ||
  (view.kind === 'permission' && view.effective.kind === 'value' && view.effective.value === ASK)

/** The gates of one asset that ask now, or will once the asset is enabled, and that the tenant may set not to. */
export const askingGates = (rows: readonly Row[]): readonly AskingGate[] =>
  rows
    .filter(({ view }) => !takesOnlyLeave(view) && !alwaysAsks(view))
    .filter(({ view }) => takesUnasked(view) || willAsk(view))
    .map(gateOf)

export const leaveGates = (rows: readonly Row[]): readonly LeaveGate[] =>
  rows
    .filter(({ view }) => takesOnlyLeave(view) && (takesUnasked(view) || willStart(view, 'deny')))
    .map(row => ({ ...gateOf(row), purpose: row.view.declaration.purpose }))

export const alwaysAskingGates = (rows: readonly Row[]): readonly AskingGate[] =>
  rows.filter(({ view }) => alwaysAsks(view) && asks(view)).map(gateOf)

const gateOf = ({ key, view }: Row): AskingGate => ({ key, title: view.declaration.title })

const busy = (row: Row): boolean =>
  row.read.kind === 'reading' || row.write.kind === 'submitting' || row.write.kind === 'unknown'

export type AssetStanding = 'enabled' | 'changing' | 'off'

type Allowed = {
  readonly left: Map<string, number>
  /** The read whose rows tell of the gates: rows read before an enable tell nothing of them after it. */
  readAfter: number | 'not-asked' | 'as-shown'
  /** The refused gate that waited its pause and is sent next, or that one waits. */
  rest: Readonly<{ over: string }> | 'none' | 'waiting'
}

type Driver = Pick<SettingsDriver, 'getState' | 'set' | 'refresh'>

/** Sets the gates a person allowed together, one after another: the rows of one asset share its revision. */
export class GateAllowance {
  readonly #driver: Driver
  readonly #standingOf: (asset: string) => AssetStanding
  readonly #delaysMs: readonly number[]
  readonly #allowed = new Map<string, Allowed>()
  readonly #timers = new Set<ReturnType<typeof setTimeout>>()

  constructor(
    driver: Driver,
    standingOf: (asset: string) => AssetStanding,
    delaysMs: readonly number[] = GATE_DELAYS_MS,
  ) {
    this.#driver = driver
    this.#standingOf = standingOf
    this.#delaysMs = delaysMs
  }

  allow(asset: string, keys: readonly string[]): void {
    this.#allowed.set(asset, {
      left: new Map(keys.map(key => [key, 0])),
      readAfter: this.#standingOf(asset) === 'enabled' ? 'as-shown' : 'not-asked',
      rest: 'none',
    })
    this.advance()
  }

  drop(asset: string): void {
    this.#allowed.delete(asset)
  }

  dispose(): void {
    for (const timer of this.#timers) clearTimeout(timer)
    this.#allowed.clear()
  }

  advance(): void {
    for (const [asset, allowed] of this.#allowed) {
      const standing = this.#standingOf(asset)
      if (standing === 'off') this.drop(asset)
      if (standing === 'enabled' && this.#readAfresh(allowed)) this.#setNext(asset, allowed)
    }
  }

  #readAfresh(allowed: Allowed): boolean {
    if (allowed.readAfter === 'not-asked') {
      allowed.readAfter = this.#driver.getState().issued
      this.#driver.refresh()
    }
    const { list, issued } = this.#driver.getState()
    if (list.kind !== 'read') return false
    if (allowed.readAfter === 'as-shown') return true
    return list.refresh === undefined && issued > allowed.readAfter
  }

  #setNext(asset: string, allowed: Allowed): void {
    const { list } = this.#driver.getState()
    if (list.kind !== 'read' || allowed.rest === 'waiting') return
    const { left, rest } = allowed
    const rows = list.rows.filter(row => left.has(row.key))
    if (rows.some(busy)) return
    for (const { key, view } of rows) {
      if (willAsk(view) || willStart(view, 'deny')) continue
      const sent = left.get(key) ?? 0
      const pause = sent === 0 ? 0 : this.#delaysMs[sent - 1]
      if (!takesUnasked(view) || pause === undefined) {
        left.delete(key)
        continue
      }
      if (sent > 0 && (rest === 'none' || rest.over !== key))
        return this.#pause(allowed, key, pause)
      allowed.rest = 'none'
      left.set(key, sent + 1)
      return this.#driver.set(key, UNASKED)
    }
    if (left.size === 0) this.drop(asset)
  }

  #pause(allowed: Allowed, key: string, ms: number): void {
    allowed.rest = 'waiting'
    const timer = setTimeout(() => {
      this.#timers.delete(timer)
      allowed.rest = { over: key }
      this.advance()
    }, ms)
    this.#timers.add(timer)
  }
}
