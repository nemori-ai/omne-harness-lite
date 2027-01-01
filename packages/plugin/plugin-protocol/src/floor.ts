import type { Kept } from './loader.ts'

/** The floor of the application: what it remembers across its runs of what was being loaded, and whether it holds that back. `ready` always comes back: a host that has to learn which of its runs are gone does it there, and the loader of the client waits for it before `rise`; the one of the server does not ask for it. */
export type FloorPort = Readonly<{
  ready?: (tenant: string) => Promise<void>
  /** Called when loading for a tenant starts: what the last run wanted (one that came up may leave nothing), whether the floor holds all of it back now, and which of it the floor stopped one by one. */
  rise(tenant: string): Readonly<{
    want: readonly string[]
    held: boolean
    stopped?: readonly string[]
    reasons?: Readonly<Record<string, string>>
  }>
  /** Called before each load: from here until `settle`, a run that ends went down while it loaded. */
  want(tenant: string, key: string): void
  unwant(tenant: string, key: string): void
  settle(tenant: string): void
  stop?(tenant: string, key: string, reason: string): void
}>

export const NO_FLOOR: FloorPort = {
  rise: () => ({ want: [], held: false }),
  want: () => undefined,
  unwant: () => undefined,
  settle: () => undefined,
}

const FLOOR_KEY = /^plugin:(.+)@([^@]+)$/u
const FIBER = /^plugin:([a-z][a-z0-9-]{0,63})(?:~\d+)?$/u

/** The fiber of a plugin on a tree: one per plugin; a new version is the next generation of it. */
export const fiberOf = (name: string): string => `plugin:${name}`

/** The plugin a fiber or an instance of it is, or undefined for a fiber of anything else. */
export const pluginOfFiber = (fiber: string): string | undefined => FIBER.exec(fiber)?.[1]

export const floorKeyOf = (name: string, version: string): string => `plugin:${name}@${version}`

/** The plugins the floor holds back, each in the version it holds, from the keys the floor gives. */
export function heldOf(keys: readonly string[]): ReadonlyMap<string, string> {
  return new Map(
    keys.flatMap(key => {
      const match = FLOOR_KEY.exec(key)
      return match === null ? [] : [[match[1] ?? '', match[2] ?? ''] as const]
    }),
  )
}

export type FloorStanding = Readonly<{
  wanted: ReadonlySet<string>
  held: ReadonlySet<string>
  loading: boolean
}>

export function standingOf(states: ReadonlyMap<string, Kept>): FloorStanding {
  const wanted = new Set<string>()
  const held = new Set<string>()
  let loading = false
  for (const [name, state] of states) {
    if (state.kind === 'failed' || state.kind === 'waiting') continue
    wanted.add(floorKeyOf(name, state.version))
    if (state.kind === 'held') held.add(floorKeyOf(name, state.version))
    if (state.kind !== 'loading') continue
    loading = true
    if (state.over !== undefined) wanted.add(floorKeyOf(name, state.over))
  }
  return { wanted, held, loading }
}
