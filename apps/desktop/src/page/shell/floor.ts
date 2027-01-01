import { boot, settle, sweep, unwant, want, type Floor } from '@omne-harness/dynamis'
import { floorMarks, timesDown, type MarkStore } from './floor-marks.ts'
import { alone, type PageLife } from './page-life.ts'

/** The page went down this many times in a row with something wanted: the floor holds it back. */
export const FLOOR_LIMIT = 2
/** How long the page must stay up after everything wanted has an outcome before that counts. */
export const SETTLE_AFTER_MS = 2000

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

type Risen = {
  floor: Floor
  seen: readonly string[]
  loading: boolean
  settling: (() => void) | undefined
}

/** The floor of the page, one for each tenant. The page is marked as loading from the first load of a run until the run settled; how often it went down is read from the marks of pages that are gone, and a run that settled takes away the ones it saw. */
export function storedFloor(
  store: () => MarkStore,
  later: Later = whenDrawn(() => true),
  life: PageLife = alone(),
): PageFloor {
  const marks = floorMarks(store)
  const risen = new Map<string, Risen>()
  const gone = new Map<string, readonly string[]>()
  const told = new Set<() => void>()
  const rise = (tenant: string): Risen => {
    const known = gone.get(tenant)
    const down = new Map(
      [...marks.read(tenant)].filter(([page]) => known === undefined || known.includes(page)),
    )
    const before = { up: false, live: [], ...timesDown(down) }
    return {
      floor: sweep(boot(before).floor, FLOOR_LIMIT).floor,
      seen: [...down.keys()],
      loading: false,
      settling: undefined,
    }
  }
  const move = (tenant: string, loading: boolean, step: (floor: Floor) => Floor): void => {
    const now = risen.get(tenant)
    if (now === undefined) return
    now.settling?.()
    now.settling = undefined
    now.floor = step(now.floor)
    now.loading ||= loading
    if (now.loading) marks.write(tenant, life.page, { want: now.floor.want, after: now.seen })
  }
  const settled = (tenant: string, now: Risen): void => {
    now.settling = undefined
    now.loading = false
    now.floor = settle(now.floor).floor
    marks.remove(tenant, [life.page])
    if (now.floor.strikes > 0) return
    marks.remove(tenant, now.seen)
    now.seen = []
  }
  return {
    async ready(tenant) {
      if (!risen.has(tenant)) gone.set(tenant, await life.gone([...marks.read(tenant).keys()]))
    },
    rise(tenant) {
      const now = risen.get(tenant) ?? rise(tenant)
      risen.set(tenant, now)
      const { want: wanted, live } = now.floor
      const swept = sweep(now.floor, FLOOR_LIMIT)
      const held = swept.kind === 'stayed' && swept.why === 'held'
      return { want: held ? wanted.filter(each => !live.includes(each)) : wanted, held }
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
      now.settling ??= later(() => settled(tenant, now))
    },
  }
}
