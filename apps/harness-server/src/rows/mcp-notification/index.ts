import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { isMillis, type Millis } from '@omne-harness/mcp-contract'
import {
  EventConsumerService,
  mcpActionDiscoveryKey,
  mcpAdoptionViewKey,
  mcpEndpointStatusKey,
  mcpEventConsumerKey,
  mcpEventSubscriptionsKey,
} from '@omne-harness/mcp-cordis-contract/cordis'
import {
  standingItemsSchema,
  tenantIdSchema,
  type StandingItem,
} from '@omne-harness/notification-contract'
import {
  notificationChangesKey,
  notificationDemandKey,
  notificationSendingKey,
  notificationSourcesKey,
} from '@omne-harness/notification-cordis-contract/cordis'
import type { StaticBlock, SuppliedBlockDescriptor } from '@omne-harness/runtime-context-contract'
import { runtimeContextTenantBlocksKey } from '@omne-harness/runtime-context-cordis-contract/cordis'
import type { TenantDomains } from '@omne-harness/sql-contract'
import { tenantDomainsKey } from '@omne-harness/sql-contract/cordis'
import { z } from 'zod'
import { MCP_NOTIFICATION_PRINCIPAL_KEY } from '../../entry/mcp-notification-principal.ts'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../../entry/tenant-domain-scanner.ts'
import { instantTextOf } from '../../entry/time.ts'
import { defineRow } from '../../row.ts'
import { McpEventTroublesService, mcpEventTroublesKey } from '../mcp/member-look.ts'
import { principalKey } from '../mcp/principal-key.ts'
import { sendAsSource } from '../notification/source-send.ts'
import { publishStandingItems, standingItemsBinding } from '../notification/standing.ts'
import { openRegisteredTenants } from '../registered-tenants.ts'
import { localityKey, type Locality } from '../../locality/index.ts'
import {
  createMcpNotificationAdapter,
  type AdapterPorts,
  type McpNotificationAdapter,
} from './adapter.ts'
import { MCP_EVENT_TROUBLES_KEY } from './sources.ts'
import { HEEDED } from '../work-unit/heeded.ts'

const OWNER = 'mcp-notification'

/** How long a subscription may wait for its endpoint to connect before it is said to be waiting. */
export const mcpNotificationConfig = z.strictObject({
  connectBoundMs: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).refine(isMillis),
})

const descriptor = Object.freeze({
  key: MCP_EVENT_TROUBLES_KEY,
  kind: 'supplied',
  schema: standingItemsSchema,
  consumers: ['coordinator'],
  required: true,
  disclosure: 'plain',
  carriesPrevious: false,
  volatility: 'per-read',
  recovery: 'reread',
} satisfies SuppliedBlockDescriptor<typeof MCP_EVENT_TROUBLES_KEY, readonly StandingItem[]>)

const textOf = (tenant: TenantId): string | null => {
  const text = tenantCodec.encode(tenant)
  return text.ok ? text.value : null
}

function troublesBlock(adapter: () => McpNotificationAdapter | undefined): StaticBlock {
  return Object.freeze({
    declaration: descriptor,
    supply: async ({ tenant }) => {
      const text = textOf(tenant as TenantId)
      const made = adapter()
      if (text === null || made === undefined) return { kind: 'unknown' } as const
      if (made.troubles(text) === null) await made.look(text, 'start')
      const value = made.troubles(text)
      return value === null ? ({ kind: 'unknown' } as const) : ({ kind: 'value', value } as const)
    },
  })
}

/** MCP as the adapter asks it: every call as the adapter's own principal for the tenant named, read at each call. */
function portsOf(
  ctx: Context,
  principal: unknown,
  connectBound: Millis,
  owns: AdapterPorts['owns'],
  troubled: AdapterPorts['troubled'],
): AdapterPorts {
  const access = (tenant: string) => {
    const parsed = tenantCodec.parse(tenant)
    return parsed.ok ? { principal, tenant: parsed.value } : undefined
  }
  const timers = new Set<ReturnType<typeof setTimeout>>()
  ctx.effect(() => () => {
    for (const timer of timers) clearTimeout(timer)
  })
  return {
    owns,
    async endpoints(tenant) {
      const as = access(tenant)
      const adopted = as && (await ctx.get(mcpAdoptionViewKey, false)?.endpoints(as, null))
      return adopted !== undefined && 'ok' in adopted ? adopted.ok.map(each => each.ref) : 'unknown'
    },
    async eventTypes(tenant, ref) {
      const as = access(tenant)
      const read = as && (await ctx.get(mcpActionDiscoveryKey, false)?.eventTypes(as, ref))
      if (read === undefined) return 'unknown'
      if ('failure' in read) return read.failure.kind === 'unknown' ? 'unknown' : 'none'
      return read.ok.kind === 'acquired' ? read.ok.types : 'none'
    },
    async subscriptions(tenant, ref) {
      const as = access(tenant)
      const read = as && (await ctx.get(mcpEventSubscriptionsKey, false)?.list(as, ref))
      return read !== undefined && 'ok' in read ? read.ok : 'unknown'
    },
    async subscribe(tenant, ref, name, args) {
      const as = access(tenant)
      const subscriber = principalKey(principal)
      const request = { name, arguments: args, subscriber, connectBound }
      const made =
        as && (await ctx.get(mcpEventSubscriptionsKey, false)?.subscribe(as, ref, request))
      if (made !== undefined && 'ok' in made) return made.ok
      const why = made === undefined ? 'MCP is away' : made.failure.kind
      ctx.logger(OWNER).warn(`tenant ${tenant}: ${ref.name} ${name} was not subscribed to: ${why}`)
      return 'failed'
    },
    async unsubscribe(tenant, ref, name, args) {
      const as = access(tenant)
      const request = { name, arguments: args, subscriber: principalKey(principal) }
      if (as !== undefined)
        await ctx.get(mcpEventSubscriptionsKey, false)?.unsubscribe(as, ref, request)
    },
    async demand(tenant, source, types) {
      const id = tenantIdSchema.safeParse(tenant)
      const demand = ctx.get(notificationDemandKey, false)
      return id.success && demand !== undefined
        ? demand.wanted(id.data, source, types)
        : 'unavailable'
    },
    place(tenant, declaration) {
      const sources = ctx.get(notificationSourcesKey, false)
      if (sources === undefined) throw new Error('the sources of Notification are away')
      return sources.registerFor(tenantIdSchema.parse(tenant), declaration)
    },
    send: event => sendAsSource(ctx.get(notificationSendingKey, false), event),
    tenantText: ref => textOf(ref.tenant),
    troubled,
    now: () => instantTextOf(ctx, OWNER),
    at(moment, run) {
      const wait = Math.max(0, Date.parse(moment) - Date.parse(instantTextOf(ctx, OWNER)))
      const timer = setTimeout(
        () => {
          timers.delete(timer)
          run()
        },
        Math.min(wait, 2 ** 31 - 1),
      )
      timers.add(timer)
      return () => {
        timers.delete(timer)
        clearTimeout(timer)
      }
    },
    warn: line => ctx.logger(OWNER).warn(line),
  }
}

/** The endpoints of MCP that offer events as sources of notification, and the consumer of the events MCP keeps.
 * It asks a peer for a kind of event only while a recipient subscribes to it, and only in the process that holds the tenant. */
export const mcpNotificationRow = defineRow({
  row: 'mcp-notification',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [mcpEventConsumerKey, mcpEventTroublesKey],
    injects: [MCP_NOTIFICATION_PRINCIPAL_KEY, TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'composition' },
  Config: mcpNotificationConfig,
  async body(ctx: Context, config: unknown) {
    const { connectBoundMs } = mcpNotificationConfig.parse(config)
    const principal = ctx.get(MCP_NOTIFICATION_PRINCIPAL_KEY) as unknown
    let adapter: McpNotificationAdapter | undefined
    let owning: AdapterPorts['owns'] | undefined
    let started = false
    const warn = (line: string): void => ctx.logger(OWNER).warn(line)
    const later = (): Promise<'not-now'> => Promise.resolve('not-now')
    ctx.plugin(
      class extends EventConsumerService {
        readonly deliver: EventConsumerService['deliver'] = (ref, events) =>
          adapter?.consumer.deliver(ref, events) ?? later()
        readonly report: EventConsumerService['report'] = (ref, notice) =>
          adapter?.consumer.report(ref, notice) ?? later()
        override async receives(tenant: TenantId): Promise<boolean> {
          const text = textOf(tenant)
          return text !== null && (await owning?.(text)) !== false
        }
      },
    )
    let troubled: ((tenant: string) => void) | undefined
    const all = async (child: Context, cause: 'start' | 'elsewhere'): Promise<void> => {
      const directory = child.get(tenantDomainsKey, false) as TenantDomains<unknown> | undefined
      if (directory === undefined) return warn('the tenant listing is not there')
      await openRegisteredTenants('mcp sources', {
        listing: () =>
          directory.enumerate({ principal: child.get(TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY) }),
        open: tenant => adapter?.look(tenant, cause),
        warn,
      })
    }
    ctx.inject(
      [
        notificationSourcesKey,
        notificationDemandKey,
        notificationChangesKey,
        runtimeContextTenantBlocksKey,
        mcpEndpointStatusKey,
        localityKey,
      ],
      child => {
        const locality = child.get(localityKey) as Locality
        const job = locality.job('mcp-events', (tenant, reason) => {
          if (reason === 'gained') void adapter?.look(tenant, 'elsewhere')
          else if (reason === 'resubscribed') void all(child, 'elsewhere')
        })
        const owns = (tenant: string) => job.owns(tenant)
        const made = createMcpNotificationAdapter(
          portsOf(child, principal, connectBoundMs as Millis, owns, tenant => troubled?.(tenant)),
          principalKey(principal),
        )
        adapter = made
        owning = owns
        const signal = locality.signal('mcp-notification.noticed', {
          participants: HEEDED.ENDPOINT_EVENTS,
        })
        const unnotice = signal.subscribe(tenant => void made.look(tenant, 'elsewhere'))
        new McpEventTroublesService(child, tenant => made.troubles(tenant))
        const troubles = {
          blocks: [troublesBlock(() => adapter)],
          needs: [standingItemsBinding(MCP_EVENT_TROUBLES_KEY)],
        }
        publishStandingItems(child, troubles, changed => {
          troubled = changed
          return () => void (troubled = undefined)
        })
        const offMcp = child[mcpEndpointStatusKey].subscribe({
          changed(tenant, about) {
            const text = textOf(tenant)
            if (text !== null) void made.look(text, about === 'endpoints' ? 'endpoint' : 'quiet')
          },
          closed() {},
        })
        const offNotification = child[notificationChangesKey].subscribe({
          changed(change) {
            if (change.kind === 'inbox') void made.look(change.tenant, 'quiet')
          },
          closed() {},
        })
        child.effect(() => () => {
          offMcp()
          offNotification()
          unnotice()
          signal.withdraw()
          job.withdraw()
          made.stop()
          if (adapter === made) adapter = undefined
          if (owning === owns) owning = undefined
        })
        if (started) void all(child, 'start')
      },
    )
    return {
      async start() {
        started = true
        await all(ctx, 'start')
      },
      stop: async () => ({ kind: 'settled' as const }),
    }
  },
})
