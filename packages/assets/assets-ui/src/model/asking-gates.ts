import type { SettingView } from '@omne-harness/assets-protocol'
import type { SettingsDriver } from './settings-driver.ts'
import type { Row } from './settings-machine.ts'
import { waitsToReadAsPermission } from './setting-display.ts'

/** A gate of an asset that asks the person before each call, by the key of its row. */
export type AskingGate = Readonly<{ key: string; title: string }>

const ASK = 'ask'
const UNASKED = 'auto'
/** A write can meet a change made elsewhere, such as the adoption that follows an enable, and is sent again. */
const ATTEMPTS = 3

function takesUnasked(view: SettingView): boolean {
  if (view.kind !== 'permission' || view.editable.kind !== 'yes') return false
  if (view.effective.kind !== 'value' || view.effective.value !== ASK) return false
  const offered = view.choices.some(choice => choice.value === UNASKED)
  return offered && (view.bound === null || view.bound.includes(UNASKED))
}

function willAsk(view: SettingView): boolean {
  if (!waitsToReadAsPermission(view) || view.kind !== 'ordinary') return false
  const value = view.effective.value.kind === 'set' ? view.effective.value.value : undefined
  const pick =
    value?.kind === 'object' ? value.entries.find(entry => entry.key === 'pick')?.value : undefined
  return pick?.kind === 'string' && pick.value === ASK
}

/** The gates of one asset that ask now, or will once the asset is enabled, and that the tenant may set not to. */
export const askingGates = (rows: readonly Row[]): readonly AskingGate[] =>
  rows
    .filter(({ view }) => takesUnasked(view) || willAsk(view))
    .map(({ key, view }) => ({ key, title: view.declaration.title }))

const busy = (row: Row): boolean =>
  row.read.kind === 'reading' || row.write.kind === 'submitting' || row.write.kind === 'unknown'

/** Sets the gates a person allowed together, one after another: the rows of one asset share its revision. */
export class GateAllowance {
  readonly #driver: Pick<SettingsDriver, 'getState' | 'set'>
  readonly #left = new Map<string, Map<string, number>>()

  constructor(driver: Pick<SettingsDriver, 'getState' | 'set'>) {
    this.#driver = driver
  }

  allow(asset: string, keys: readonly string[]): void {
    this.#left.set(asset, new Map(keys.map(key => [key, ATTEMPTS])))
    this.advance()
  }

  /** What was allowed goes with the enable it was allowed for. */
  drop(asset: string): void {
    this.#left.delete(asset)
  }

  advance(): void {
    const { list } = this.#driver.getState()
    if (list.kind !== 'read') return
    for (const [asset, left] of this.#left) {
      const rows = list.rows.filter(row => left.has(row.key))
      if (rows.some(busy)) continue
      const next = rows.find(row => !willAsk(row.view) && this.#takes(row, left))
      if (next !== undefined) this.#driver.set(next.key, UNASKED)
      if (left.size === 0) this.#left.delete(asset)
    }
  }

  #takes({ key, view }: Row, left: Map<string, number>): boolean {
    const attempts = left.get(key) ?? 0
    if (attempts === 0 || !takesUnasked(view)) {
      left.delete(key)
      return false
    }
    left.set(key, attempts - 1)
    return true
  }
}
