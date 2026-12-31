import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec, type TenantId as LegalTenantId } from '@omne-harness/legal-identity'
import { notificationStandingKey } from '@omne-harness/notification-cordis-contract/cordis'
import { runtimeContextTenantBlocksKey } from '@omne-harness/runtime-context-cordis-contract/cordis'
import {
  STANDING_ITEMS_NEED,
  standingReadOf,
  type StandingBlockRead,
  type StandingItems,
} from '@omne-harness/notification'
import {
  PULL_TROUBLES_KEY,
  standingItemsSchema,
  tenantIdSchema,
  type StandingRead,
  type TenantId,
} from '@omne-harness/notification-contract'
import { saidElsewhere } from '../work-unit/elsewhere.ts'
import type {
  NeedBinding,
  StaticBlock,
  StaticContribution,
  StaticReaderRequest,
  StaticScopeHolder,
  SuppliedBlockDescriptor,
} from '@omne-harness/runtime-context-contract'

export const DELIVERY_BLOCKED_KEY = 'notification.delivery-blocked'

const descriptorOf = <K extends `${string}.${string}`>(key: K) =>
  Object.freeze({
    key,
    kind: 'supplied',
    schema: standingItemsSchema,
    consumers: ['coordinator'],
    required: true,
    disclosure: 'plain',
    carriesPrevious: false,
    volatility: 'per-read',
    recovery: 'reread',
  } satisfies SuppliedBlockDescriptor<K, unknown>)

function textOf(tenant: LegalTenantId): TenantId | null {
  const text = tenantCodec.encode(tenant)
  const parsed = text.ok ? tenantIdSchema.safeParse(text.value) : undefined
  return parsed?.success ? parsed.data : null
}

/** Notification publishes its standing items as a block; it does not know who reads it. A source of its own does the same. */
export function standingBlock(
  key: `${string}.${string}`,
  items: (tenant: TenantId) => Promise<StandingRead>,
): StaticBlock {
  return Object.freeze({
    declaration: descriptorOf(key),
    supply: async ({ tenant }) => {
      const text = textOf(tenant)
      const read: StandingRead = text === null ? { kind: 'unknown' } : await items(text)
      if (read.kind === 'ok') return { kind: 'value', value: read.items }
      return { kind: read.kind === 'unknown' ? 'unknown' : 'unavailable' }
    },
  })
}

export function standingItemsBinding(key: `${string}.${string}`): NeedBinding {
  return Object.freeze({
    need: Object.freeze({
      name: STANDING_ITEMS_NEED,
      shape: standingItemsSchema,
      consumer: 'coordinator',
      purpose: 'The standing items that are open now, for the reminders of Notification',
      // The registrations of a tenant-level scope are not required, so a need bound there is optional;
      // Notification itself reads anything but a value as not known.
      necessity: 'optional',
    }),
    key,
  })
}

/** What Notification contributes to the tenant-level scope: its own block, bound to its own need. */
export function standingContribution(
  blocked: (tenant: TenantId) => Promise<StandingRead>,
): StaticContribution {
  return Object.freeze({
    blocks: [standingBlock(DELIVERY_BLOCKED_KEY, blocked)],
    needs: [standingItemsBinding(DELIVERY_BLOCKED_KEY)],
  })
}

/** 信源断了 of the sources that pull, as a block of its own bound to the same need. */
export function pullTroublesContribution(
  troubles: (tenant: TenantId) => Promise<StandingRead>,
): StaticContribution {
  return Object.freeze({
    blocks: [standingBlock(PULL_TROUBLES_KEY, troubles)],
    needs: [standingItemsBinding(PULL_TROUBLES_KEY)],
  })
}

export type StandingReaderDeps<P> = Readonly<{
  scope(): Pick<StaticScopeHolder<P>, 'read'> | undefined
  principal(tenant: LegalTenantId): Promise<P | null>
}>

const REQUEST: StaticReaderRequest = {
  consumer: 'coordinator',
  blocks: [],
  needs: [STANDING_ITEMS_NEED],
}

export function createStandingItemsReader<P>(deps: StandingReaderDeps<P>): StandingItems {
  return Object.freeze({
    async read(text: TenantId): Promise<StandingRead> {
      const tenant = tenantCodec.parse(text)
      const scope = deps.scope()
      if (!tenant.ok || scope === undefined) return { kind: 'unknown' }
      const principal = await deps.principal(tenant.value)
      if (principal === null) return { kind: 'unknown' }
      const read = await scope.read(principal, tenant.value, REQUEST)
      if ('failure' in read) return { kind: read.failure.kind === 'denied' ? 'refused' : 'unknown' }
      const blocks: StandingBlockRead[] = read.ok.entries.map(entry =>
        entry.kind === 'value' ? { kind: 'value', value: entry.value } : { kind: entry.kind },
      )
      const bound = !read.ok.missing.needs.includes(STANDING_ITEMS_NEED)
      return standingReadOf({ kind: 'read', bound, blocks })
    },
  })
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * A publisher in this process said that its standing items of a tenant, or of every one (null), may have changed.
     *
     * @mode parallel
     */
    'harness-server/standing-changed'(tenant: string | null): void
  }
}

const heardStanding = (ctx: Context, tenant: string | null): void => {
  const { changed } = ctx[notificationStandingKey]
  if (tenant === null) return changed()
  const parsed = tenantIdSchema.safeParse(tenant)
  if (parsed.success) changed(parsed.data)
}

/** Items may stand by what one process alone knows, such as a source that broke off: it says so to the others, for a client may read them anywhere. */
export function standingElsewhere(ctx: Context): void {
  ctx.inject([notificationStandingKey], child => {
    const said = saidElsewhere<string | null>(child, {
      topic: 'notification.standing-changed',
      read: raw => (raw === null || typeof raw === 'string' ? raw : undefined),
      own: (own, say) => own.on('harness-server/standing-changed', say),
    })
    child.effect(() => said(tenant => heardStanding(child, tenant)), 'notification.standing-heard')
  })
}

type StandingTold = (tenant?: string) => void
/** `changed` is for what this process alone knows; `committed` for what a commit did: each process hears of that one itself. */
export type StandingWatch = (changed: StandingTold, committed: StandingTold) => () => void

export function publishStandingItems(
  ctx: Context,
  contribution: StaticContribution,
  watch: StandingWatch,
): void {
  ctx.inject([runtimeContextTenantBlocksKey, notificationStandingKey], child => {
    child[runtimeContextTenantBlocksKey].register(contribution)
    const told = (tenant?: string): void => {
      heardStanding(child, tenant ?? null)
      void child.parallel('harness-server/standing-changed', tenant ?? null).catch(() => undefined)
    }
    const committed = (tenant?: string): void => heardStanding(child, tenant ?? null)
    child.effect(() => watch(told, committed), 'notification.standing-watch')
  })
}
