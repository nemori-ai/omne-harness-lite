import type { Member, SideState } from '@omne-harness/plugin-protocol'
import type { PluginEntry, PluginGovernance, PluginView } from './view/plugin-port.ts'

/** A plugin the tenant holds that puts something on a place, and why it is not there on this client now. */
export type AsleepPlugin = Readonly<{ name: string }> &
  (
    | Readonly<{ kind: 'loading' }>
    | Readonly<{ kind: 'disabled' }>
    /** `reason` is for people; null when what is known is not. */
    | Readonly<{ kind: 'failed'; reason: string | null }>
  )

export type Loading = Readonly<{
  states: () => ReadonlyMap<string, SideState>
  membersOf: (name: string) => readonly Member[]
  listing: () => AsleepRead['rest']
}>

/** `rest`: whether these are all, or some of what the tenant holds is still being read, or cannot be. */
export type AsleepRead = Readonly<{
  plugins: readonly AsleepPlugin[]
  rest: 'known' | 'reading' | 'unread'
}>

export type Asleep = Readonly<{
  watch: (listener: () => void) => () => void
  /** Of those that put something on one of the keys of a point. The same answer until something in it changes. */
  on: (point: string, keys: readonly string[]) => AsleepRead
}>

const PLUGIN = 'plugin'
const NONE: AsleepRead = Object.freeze({ plugins: [], rest: 'known' })
const READING = { entries: [], rest: 'reading' } as const
const UNREAD = { entries: [], rest: 'unread' } as const
const HAN = /\p{Script=Han}/u

function stands(name: string, state: SideState): AsleepPlugin | null {
  switch (state.kind) {
    case 'loading':
      return state.over === undefined ? { name, kind: 'loading' } : null
    case 'failed':
      return { name, kind: 'failed', reason: HAN.test(state.reason) ? state.reason : null }
    case 'waiting':
      return { name, kind: 'failed', reason: '它要的东西现在还没有，有了会自己装上' }
    case 'held':
      return { name, kind: 'failed', reason: '装它的时候应用倒下过，所以没有再装' }
    default:
      return null
  }
}

type Disabled = Readonly<{ entries: readonly PluginEntry[]; rest: AsleepRead['rest'] }>

/** One that was read without its effect is one the server could not tell of. */
const isUntold = ({ detail }: PluginEntry): boolean =>
  detail?.kind === 'failed' || (detail?.kind === 'read' && detail.asset.effect === undefined)

const together = (one: AsleepRead['rest'], other: AsleepRead['rest']): AsleepRead['rest'] =>
  (['unread', 'reading'] as const).find(rest => one === rest || other === rest) ?? 'known'

function restOf(entries: readonly PluginEntry[], isPartial: boolean): AsleepRead['rest'] {
  if (isPartial || entries.some(isUntold)) return 'unread'
  const isRead = (entry: PluginEntry): boolean =>
    entry.detail?.kind === 'absent' || placesOf(entry) !== undefined
  return entries.every(isRead) ? 'known' : 'reading'
}

const placesOf = ({ detail }: PluginEntry) =>
  detail?.kind === 'read'
    ? detail.asset.effect?.places
    : detail?.kind === 'reading'
      ? detail.shown?.effect?.places
      : undefined

export class AsleepPlugins implements Asleep {
  readonly #governance: (() => PluginGovernance | undefined) | null
  readonly #listeners = new Set<() => void>()
  readonly #told = new Map<string, AsleepRead>()
  #loading: Loading | null = null
  #tenant: string | null = null
  #view: PluginView | null = null
  #unwatch: () => void = () => undefined

  /** Null where plugins are not governed at all: then none is disabled. */
  constructor(governance: (() => PluginGovernance | undefined) | null) {
    this.#governance = governance
  }

  follow(tenant: string | null, loading: Loading | null): void {
    this.#leave()
    this.#tenant = tenant
    this.#loading = loading
    this.changed()
  }

  changed(isListed = false): void {
    if (isListed) this.#view?.read()
    for (const listener of Array.from(this.#listeners)) listener()
  }

  readonly watch = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => void this.#listeners.delete(listener)
  }

  readonly on: Asleep['on'] = (point, keys) => {
    const asked = JSON.stringify([point, keys])
    const now = this.#read(point, new Set(keys))
    const before = this.#told.get(asked)
    if (before !== undefined && JSON.stringify(before) === JSON.stringify(now)) return before
    this.#told.set(asked, now)
    return now
  }

  #read(point: string, keys: ReadonlySet<string>): AsleepRead {
    const loading = this.#loading
    if (loading === null) return NONE
    const isThere = (place: Readonly<{ point: string; key: string }>): boolean =>
      place.point === point && keys.has(place.key)
    const states = loading.states()
    const kept = [...states].flatMap(([name, state]) => {
      const asleep = loading.membersOf(name).some(isThere) ? stands(name, state) : null
      return asleep === null ? [] : [asleep]
    })
    const { entries, rest } = this.#disabled()
    const disabled = entries
      .filter(({ row }) => (states.get(row.name)?.kind ?? 'unwanted') === 'unwanted')
      .filter(entry => placesOf(entry)?.some(isThere) === true)
      .map(({ row: { name } }) => ({ name, kind: 'disabled' as const }))
    const plugins = [...kept, ...disabled].toSorted((one, other) =>
      one.name < other.name ? -1 : 1,
    )
    return { plugins, rest: together(loading.listing(), rest) }
  }

  #disabled(): Disabled {
    if (this.#governance === null) return { entries: [], rest: 'known' }
    const view = this.#opened()
    if (view === null) return UNREAD
    const read = view.getSnapshot()
    const listed = read.kind === 'read' ? read.assets : read
    if (listed.kind !== 'read') return listed.kind === 'reading' ? READING : UNREAD
    const entries = listed.entries.filter(({ row }) => !row.enabled)
    const unread = entries.filter(({ detail }) => detail === null)
    if (unread.length > 0)
      queueMicrotask(() => {
        for (const { row } of unread) view.openAsset(row.name)
      })
    return { entries, rest: restOf(entries, listed.partial) }
  }

  #opened(): PluginView | null {
    if (this.#view !== null || this.#tenant === null) return this.#view
    const view = this.#governance?.()?.open(this.#tenant, PLUGIN) ?? null
    if (view === null) return null
    this.#view = view
    this.#unwatch = view.subscribe(() => this.changed())
    queueMicrotask(() => {
      if (this.#view === view) view.read()
    })
    return view
  }

  #leave(): void {
    this.#unwatch()
    this.#unwatch = () => undefined
    this.#view?.close()
    this.#view = null
    this.#told.clear()
  }
}
