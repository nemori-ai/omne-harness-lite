import {
  createLoader,
  floorKeyOf,
  heldOf,
  standingOf,
  type Absent,
  type FloorPort,
  type Kept,
  type Loader,
  type Outcome,
  type Wanted,
} from '@omne-harness/plugin-protocol'

export type ServerSidePorts = Readonly<{
  floor: FloorPort
  /** Loads one plugin of one tenant: the outcome takes it back when it is loaded. */
  install(tenant: string, wanted: Wanted): Promise<Outcome>
  present?(tenant: string, lacks: readonly Absent[]): boolean
  gone?(tenant: string, points: readonly Absent[]): readonly Absent[]
}>

export type ServerSide = Readonly<{
  /** What one tenant is to load now. Each tenant is brought there on its own. */
  converge(tenant: string, wanted: readonly Wanted[]): void
  /** How each plugin of a tenant stands; undefined for a tenant nothing was ever asked of. */
  states(tenant: string): ReadonlyMap<string, Kept> | undefined
  tenants(): readonly string[]
  /** The registry changed: a waiting plugin whose lacks are all there is loaded again; a loaded one whose point is no longer declared (not unread) waits. */
  recheck(): void
  halt(tenant: string, name: string, version: string, reason: string): void
  watch(listener: (tenant: string) => void): () => void
  idle(): Promise<void>
  stop(): Promise<void>
}>

type Tenant = Readonly<{ loader: Loader; latest: Map<string, Wanted>; known: Set<string> }>

const reasonsOf = (reasons: Readonly<Record<string, string>> = {}): ReadonlyMap<string, string> =>
  new Map(
    [...heldOf(Object.keys(reasons))].map(([name, version]) => [
      name,
      reasons[floorKeyOf(name, version)] ?? '',
    ]),
  )

const pointsOf = (wanted: Wanted): readonly Absent[] =>
  [...new Set(wanted.members.map(member => member.point))].map(name => ({ kind: 'point', name }))

/** Brings the server to what every tenant is to load, by the same table and the same floor as a client. */
export function createServerSide(ports: ServerSidePorts): ServerSide {
  const { floor } = ports
  const tenants = new Map<string, Tenant>()
  const listeners = new Set<(tenant: string) => void>()
  let stopped = false

  /** Brings the floor to what the loader of one tenant holds now. */
  function settle(name: string, tenant: Tenant): void {
    const standing = standingOf(tenant.loader.states())
    for (const fiber of tenant.known) {
      if (standing.wanted.has(fiber)) continue
      tenant.known.delete(fiber)
      floor.unwant(name, fiber)
    }
    if (!standing.loading) floor.settle(name)
    for (const listener of listeners) listener(name)
  }

  function open(name: string): Tenant {
    const risen = floor.rise(name)
    const latest = new Map<string, Wanted>()
    const known = new Set(risen.want)
    const loader = createLoader({
      held: heldOf([...(risen.held ? risen.want : []), ...(risen.stopped ?? [])]),
      reasons: reasonsOf(risen.reasons),
      install(listed) {
        const wanted = latest.get(listed.name)
        if (wanted === undefined || wanted.version !== listed.version)
          return Promise.resolve({ kind: 'failed', reason: 'it is no longer listed' })
        const key = floorKeyOf(listed.name, listed.version)
        floor.want(name, key)
        known.add(key)
        return ports.install(name, wanted)
      },
    })
    const tenant = { loader, latest, known }
    loader.watch(() => settle(name, tenant))
    tenants.set(name, tenant)
    return tenant
  }

  return {
    converge(name, wanted) {
      if (stopped) return
      const tenant = tenants.get(name) ?? open(name)
      tenant.latest.clear()
      for (const each of wanted) tenant.latest.set(each.name, each)
      tenant.loader.converge(
        wanted.map(({ name: plugin, version, members }) => ({ name: plugin, version, members })),
      )
      settle(name, tenant)
    },
    states: name => tenants.get(name)?.loader.states(),
    tenants: () => [...tenants.keys()].sort(),
    recheck() {
      if (stopped) return
      for (const [name, tenant] of tenants)
        for (const [plugin, state] of tenant.loader.states()) {
          if (state.kind === 'waiting' && ports.present?.(name, state.lacks) === true)
            tenant.loader.appeared(plugin)
          const wanted = tenant.latest.get(plugin)
          if (state.kind !== 'loaded' || wanted?.version !== state.version) continue
          const gone = ports.gone?.(name, pointsOf(wanted)) ?? []
          if (gone.length > 0) tenant.loader.lost(plugin, gone)
        }
    },
    halt(name, plugin, version, reason) {
      if (stopped) return
      floor.stop?.(name, floorKeyOf(plugin, version), reason)
      tenants.get(name)?.loader.halt(plugin, version, reason)
    },
    watch(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    async idle() {
      await Promise.all(Array.from(tenants.values(), tenant => tenant.loader.idle()))
    },
    async stop() {
      stopped = true
      await Promise.all(
        Array.from(tenants, async ([name, tenant]) => {
          await tenant.loader.stop()
          floor.settle(name)
        }),
      )
    },
  }
}
