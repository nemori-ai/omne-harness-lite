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

/** What the loader of one tenant holds: how each stands, and what its members name. */
export type Loading = Readonly<{
  states: () => ReadonlyMap<string, SideState>
  membersOf: (name: string) => readonly Member[]
}>

export type Asleep = Readonly<{
  watch: (listener: () => void) => () => void
  /** Of those that put something on one of the keys of a point. The same answer until something in it changes. */
  on: (point: string, keys: readonly string[]) => readonly AsleepPlugin[]
}>

const PLUGIN = 'plugin'
const NONE: readonly AsleepPlugin[] = Object.freeze([])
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

/** What an entry of the assets names, once its page was read; undefined until then. */
const placesOf = ({ detail }: PluginEntry) =>
  detail?.kind === 'read'
    ? (detail.asset.effect?.places ?? [])
    : detail?.kind === 'reading'
      ? detail.shown?.effect?.places
      : undefined

/** The disabled ones are not among what a client is to load: they are asked of the assets, once someone wants to know. */
export class AsleepPlugins implements Asleep {
  readonly #governance: () => PluginGovernance | undefined
  readonly #listeners = new Set<() => void>()
  readonly #told = new Map<string, readonly AsleepPlugin[]>()
  #loading: Loading | null = null
  #tenant: string | null = null
  #view: PluginView | null = null
  #unwatch: () => void = () => undefined

  constructor(governance: () => PluginGovernance | undefined) {
    this.#governance = governance
  }

  /** One tenant is being shown, by this loader; null once nobody is. */
  follow(tenant: string | null, loading: Loading | null): void {
    this.#leave()
    this.#tenant = tenant
    this.#loading = loading
    this.changed()
  }

  /** What is to be loaded, or how it stands, may be another by now. */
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

  #read(point: string, keys: ReadonlySet<string>): readonly AsleepPlugin[] {
    const loading = this.#loading
    if (loading === null) return NONE
    const isThere = (place: Readonly<{ point: string; key: string }>): boolean =>
      place.point === point && keys.has(place.key)
    const states = loading.states()
    const kept = [...states].flatMap(([name, state]) => {
      const asleep = loading.membersOf(name).some(isThere) ? stands(name, state) : null
      return asleep === null ? [] : [asleep]
    })
    const disabled = this.#disabled()
      .filter(({ row }) => (states.get(row.name)?.kind ?? 'unwanted') === 'unwanted')
      .filter(entry => placesOf(entry)?.some(isThere) === true)
      .map(({ row: { name } }) => ({ name, kind: 'disabled' as const }))
    const all = [...kept, ...disabled]
    return all.length === 0 ? NONE : all.toSorted((one, other) => (one.name < other.name ? -1 : 1))
  }

  #disabled(): readonly PluginEntry[] {
    const view = this.#opened()
    const read = view?.getSnapshot()
    if (view === null || read?.kind !== 'read' || read.assets.kind !== 'read') return []
    const entries = read.assets.entries.filter(({ row }) => !row.enabled)
    const unread = entries.filter(({ detail }) => detail === null)
    if (unread.length > 0)
      queueMicrotask(() => {
        for (const { row } of unread) view.openAsset(row.name)
      })
    return entries
  }

  #opened(): PluginView | null {
    if (this.#view !== null || this.#tenant === null) return this.#view
    const view = this.#governance()?.open(this.#tenant, PLUGIN) ?? null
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
