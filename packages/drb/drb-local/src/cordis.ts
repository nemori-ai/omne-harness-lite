import type { Context } from '@deepseek-ai/cordis'
import type {
  DrbPorts,
  DrbServices,
  KindLookup,
  ResourceKinds,
  TenantId,
} from '@omne-harness/drb-contract'
import {
  DrbChangesService,
  DrbPortsService,
  DrbResourcesService,
  DrbService,
  resourcesOn,
  type DrbChangeListener,
  type ScopeOf,
} from '@omne-harness/drb-cordis-contract/cordis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { SqlStorage } from '@omne-harness/sql-contract'
import { storageKey } from '@omne-harness/sql-contract/cordis'
import { createDrbLocalApplication, type DrbLocalOptions } from './application.ts'

/** What the assembly gives: everything but the storage, the kinds and the ports, which are injected. `scopeOf`: the scope a tenant reads the point in. `at`: what the assembly puts before the services of this process; absent, they are its own. */
export type DrbLocalConfiguration = Omit<DrbLocalOptions, 'sql' | 'kinds' | 'ports'> &
  Readonly<{
    sql: Omit<DrbLocalOptions['sql'], 'storage'>
    scopeOf: ScopeOf
    at?: (local: DrbServices, ctx: Context) => DrbServices
  }>

class LocalResources extends DrbResourcesService {
  private readonly kinds: ResourceKinds
  constructor(ctx: Context, kinds: ResourceKinds) {
    super(ctx)
    this.kinds = kinds
  }
  lookup(name: string, tenant: TenantId): KindLookup {
    return this.kinds.lookup(name, tenant)
  }
  list(tenant: TenantId): ReturnType<ResourceKinds['list']> {
    return this.kinds.list(tenant)
  }
}

const NO_PORTS: DrbPorts = {
  consumers: undefined,
  subscriptions: undefined,
  handoffs: undefined,
  schedules: undefined,
  programCalls: undefined,
}

/** Where the plugin finds the ports service it started, to read the ports as they are now. */
type PortsSink = { current?: () => DrbPorts }

class LocalPorts extends DrbPortsService {
  private readonly held = new Map<keyof DrbPorts, { port: unknown }[]>()
  constructor(ctx: Context, sink: PortsSink) {
    super(ctx)
    sink.current = () => this.current()
  }
  protected hold<K extends keyof DrbPorts>(name: K, port: NonNullable<DrbPorts[K]>): () => void {
    const holding = { port }
    const stack = this.held.get(name) ?? []
    this.held.set(name, [...stack, holding])
    return () => {
      const now = this.held.get(name) ?? []
      this.held.set(
        name,
        now.filter(each => each !== holding),
      )
    }
  }
  current(): DrbPorts {
    const answer: Record<string, unknown> = { ...NO_PORTS }
    for (const [name, stack] of this.held) answer[name] = stack.at(-1)?.port
    return answer as DrbPorts
  }
}

class LocalDrb extends DrbService {
  readonly manage: DrbServices['manage']
  readonly use: DrbServices['use']
  readonly operate: DrbServices['operate']
  readonly close: DrbServices['close']
  readonly attached: DrbServices['attached']
  readonly selection: DrbServices['selection']
  readonly outbox: DrbServices['outbox']
  constructor(ctx: Context, services: DrbServices) {
    super(ctx)
    this.manage = services.manage
    this.use = services.use
    this.operate = services.operate
    this.close = services.close
    this.attached = services.attached
    this.selection = services.selection
    this.outbox = services.outbox
  }
}

class LocalChanges extends DrbChangesService {
  readonly subscribe: (listener: DrbChangeListener) => () => void
  constructor(ctx: Context, subscribe: (listener: DrbChangeListener) => () => void) {
    super(ctx)
    this.subscribe = subscribe
  }
}

export function createDrbLocalPlugin() {
  return {
    name: 'drb-local',
    inject: [storageKey, dynamisKey],
    async apply(ctx: Context, config: DrbLocalConfiguration) {
      const tree = ctx.get(dynamisKey) as DynamisService
      const { scopeOf, sql, at, ...rest } = config
      const kinds = resourcesOn(tree, scopeOf)
      const ports: PortsSink = {}
      const points = [ctx.plugin(LocalResources, kinds), ctx.plugin(LocalPorts, ports)]
      await Promise.all(points.map(fiber => fiber.await()))
      const application = createDrbLocalApplication({
        ...rest,
        sql: { ...sql, storage: ctx.get(storageKey) as SqlStorage },
        kinds,
        ports: () => ports.current?.() ?? NO_PORTS,
      })
      try {
        const bound = [
          ctx.plugin(LocalDrb, at?.(application.services, ctx) ?? application.services),
          ctx.plugin(LocalChanges, application.subscribe),
        ]
        ctx.effect(() => () => application.close(), 'drb-local-drain')
        await Promise.all(bound.map(fiber => fiber.await()))
      } catch (error) {
        try {
          await application.close()
        } catch (cleanup) {
          throw new AggregateError([error, cleanup], 'DRB binding and cleanup failed')
        }
        throw error
      }
    },
  }
}
