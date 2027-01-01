import { boot, crash, settle, sweep, unwant, want, type Floor } from '@omne-harness/dynamis'
import { ALONE, type PageLife } from './page-life.ts'

export const FLOOR_KEY = 'omne.floor'
/** The page went down this many times in a row with something wanted: the floor holds it back. */
export const FLOOR_LIMIT = 2
/** How long the page must stay up after everything wanted has an outcome before that counts. */
export const SETTLE_AFTER_MS = 2000

type FloorStore = Pick<Storage, 'getItem' | 'setItem'>

/** The floor as whoever loads onto the page asks it; the names are whatever that one calls what it loads. `ready` learns which pages are gone; without it, `rise` takes every other page for one that is. */
export type PageFloor = Readonly<{
  ready(tenant: string): Promise<void>
  rise(tenant: string): Readonly<{ want: readonly string[]; held: boolean }>
  want(tenant: string, name: string): void
  unwant(tenant: string, name: string): void
  settle(tenant: string): void
  /** Calls the listener each time it is told that everything wanted has an outcome. */
  outcomes(listener: () => void): () => void
}>
type Later = (run: () => void) => () => void

/** Runs after the wait, and only if the page has drawn by then what it shipped with. */
export function whenDrawn(drawn: () => boolean): Later {
  return run => {
    const timer = setTimeout(() => {
      if (drawn()) run()
    }, SETTLE_AFTER_MS)
    return () => clearTimeout(timer)
  }
}

type Kept = Readonly<{ want: readonly string[]; strikes: number; loading: readonly string[] }>

const NOTHING: Kept = { want: [], strikes: 0, loading: [] }

const names = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(each => typeof each === 'string')

function read(text: string | null): Kept | undefined {
  try {
    const kept = JSON.parse(text ?? 'null') as Partial<Kept> | null
    if (kept === null || typeof kept !== 'object') return undefined
    const { want: wanted, strikes, loading } = kept
    if (!Number.isInteger(strikes) || !names(wanted) || !names(loading)) return undefined
    return { want: wanted, strikes: strikes ?? 0, loading }
  } catch {
    return undefined
  }
}

type Risen = {
  floor: Floor
  readonly held: boolean
  others: readonly string[]
  loading: boolean
  kept: boolean
  settling: (() => void) | undefined
}

/** The floor of the page, one for each tenant. The page is marked as loading from the first load of a run until the run settled; what is wanted and the times it went down are shared by the pages, what is live is its own. */
export function storedFloor(
  store: () => FloorStore,
  later: Later = whenDrawn(() => true),
  life: PageLife = ALONE,
): PageFloor {
  const risen = new Map<string, Risen>()
  const gone = new Map<string, readonly string[]>()
  const told = new Set<() => void>()
  const kept = (tenant: string): Kept | undefined => {
    try {
      return read(store().getItem(`${FLOOR_KEY}:${tenant}`))
    } catch {
      return undefined
    }
  }
  const keep = (tenant: string, now: Risen): void => {
    const { want: wanted, strikes } = now.floor
    const loading = now.loading ? [...now.others, life.page] : now.others
    try {
      store().setItem(
        `${FLOOR_KEY}:${tenant}`,
        JSON.stringify({ want: wanted, strikes, loading } satisfies Kept),
      )
      now.kept = true
    } catch {
      now.kept = false
    }
  }
  const catchUp = (tenant: string, now: Risen): void => {
    const shared = now.kept ? kept(tenant) : undefined
    if (shared === undefined) return
    const live = now.floor.live.filter(each => shared.want.includes(each))
    now.floor = { up: true, want: shared.want, live, strikes: shared.strikes }
    now.others = shared.loading.filter(each => each !== life.page)
  }
  const rise = (tenant: string): Risen => {
    const { want: wanted, strikes, loading } = kept(tenant) ?? NOTHING
    const others = loading.filter(each => gone.get(tenant)?.includes(each) === false)
    const before = { up: others.length < loading.length, want: wanted, live: [], strikes }
    const swept = sweep(boot(crash(before).floor).floor, FLOOR_LIMIT)
    const held = swept.kind === 'stayed' && swept.why === 'held'
    const now: Risen = {
      floor: swept.floor,
      held,
      others,
      loading: false,
      kept: true,
      settling: undefined,
    }
    keep(tenant, now)
    return now
  }
  const move = (tenant: string, loading: boolean, step: (floor: Floor) => Floor): void => {
    const now = risen.get(tenant)
    if (now === undefined) return
    now.settling?.()
    now.settling = undefined
    catchUp(tenant, now)
    now.floor = step(now.floor)
    now.loading ||= loading
    keep(tenant, now)
  }
  return {
    async ready(tenant) {
      if (!risen.has(tenant)) gone.set(tenant, await life.gone(kept(tenant)?.loading ?? []))
    },
    rise(tenant) {
      const now = risen.get(tenant) ?? rise(tenant)
      risen.set(tenant, now)
      return { want: now.floor.want, held: now.held }
    },
    want: (tenant, fiber) => move(tenant, true, floor => want(floor, fiber).floor),
    unwant: (tenant, fiber) => move(tenant, false, floor => unwant(floor, fiber).floor),
    outcomes(listener) {
      told.add(listener)
      return () => void told.delete(listener)
    },
    settle(tenant) {
      const now = risen.get(tenant)
      if (now === undefined) return
      for (const listener of told) listener()
      if (now.settling !== undefined) return
      now.settling = later(() => {
        now.settling = undefined
        now.loading = false
        catchUp(tenant, now)
        now.floor = settle(now.floor).floor
        keep(tenant, now)
      })
    },
  }
}
