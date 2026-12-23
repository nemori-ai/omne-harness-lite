import {
  createChangeObservation,
  type AccessContribution,
  type EndOf,
  type FrameOf,
  type FrameSource,
  type LoginIdentity,
  type Principal,
} from '@omne-harness/access-cordis-contract'
import type { BrowserProtocol } from '@omne-harness/browser-protocol'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  BASIS_UNAVAILABLE,
  DENIED,
  DONE,
  INVALID,
  NOT_COMMITTED,
  NOT_FOUND,
  UNKNOWN,
  reached,
} from './outcomes.ts'
import type {
  AgentNotices,
  BrowserPeople,
  BrowserPrincipals,
  BrowserRemembered,
  BrowserSettings,
  BrowserSights,
  HandoffCards,
  KeptWrite,
  SessionScopes,
} from './ports.ts'
import { handOperations, tabOperations } from './tabs.ts'
import { sightFrame } from './views.ts'

export type BrowserContributionInput = Readonly<{
  principals: BrowserPrincipals
  scopes: () => SessionScopes | undefined
  people: () => BrowserPeople | undefined
  settings: () => BrowserSettings | undefined
  notices: () => AgentNotices | undefined
  cards: () => HandoffCards | undefined
  remembered: () => BrowserRemembered | undefined
  sights: () => BrowserSights | undefined
}>

type Contribution = Omit<AccessContribution<BrowserProtocol>, 'protocol'>
type Watched = BrowserProtocol['observations']['observe-tab']

const CHANGED: FrameOf<BrowserProtocol['observations']['observe-browser']> = Object.freeze({
  kind: 'changed',
})

function kept(write: KeptWrite) {
  if (write === 'done') return DONE
  if (write === 'not-found') return NOT_FOUND
  if (write === 'not-written') return NOT_COMMITTED
  if (write === 'invalid') return INVALID
  return write === 'denied' ? DENIED : UNKNOWN
}

type Steps = Readonly<{
  acting: (
    login: LoginIdentity,
    tenant: TenantId,
  ) => Promise<Readonly<{ principal: Principal }> | Refusal>
  prepare: (
    login: LoginIdentity,
    tenant: TenantId,
  ) => Promise<Readonly<{ principal: Principal; people: BrowserPeople }> | Refusal>
}>
type Refusal = typeof DENIED | typeof BASIS_UNAVAILABLE

async function write(ask: () => Promise<KeptWrite>) {
  try {
    return kept(await ask())
  } catch {
    return UNKNOWN
  }
}

/** What the browser remembers for the tenant, and the login state the tenant's sessions share. */
function keptOperations(
  input: BrowserContributionInput,
  { acting, prepare }: Steps,
): Pick<
  Contribution['operations'],
  'list-remembered' | 'list-sites' | 'replace-remembered' | 'delete-remembered' | 'clear-identity'
> {
  async function keeping(login: LoginIdentity, tenant: TenantId) {
    const issued = await acting(login, tenant)
    if ('outcome' in issued) return issued
    const remembered = input.remembered()
    return remembered === undefined ? BASIS_UNAVAILABLE : { remembered }
  }

  return {
    async 'list-remembered'(call, body) {
      const ready = await keeping(call.principal, body.tenant)
      if ('outcome' in ready) return ready
      const entries = await ready.remembered.list(body.tenant).catch(() => 'unavailable' as const)
      if (entries === 'unavailable') return BASIS_UNAVAILABLE
      return {
        outcome: 'succeeded',
        body: {
          entries: entries.map(({ site, name, rememberedAt }) =>
            rememberedAt === null ? { site, name } : { site, name, rememberedAt },
          ),
        },
      }
    },
    async 'list-sites'(call, body) {
      const ready = await keeping(call.principal, body.tenant)
      if ('outcome' in ready) return ready
      const sites = await ready.remembered.sites(body.tenant).catch(() => 'unavailable' as const)
      if (sites === 'unavailable') return BASIS_UNAVAILABLE
      return {
        outcome: 'succeeded',
        body: {
          sites: sites.map(({ site, how, usedAt }) =>
            usedAt === null ? { site, how } : { site, how, usedAt },
          ),
        },
      }
    },
    async 'replace-remembered'(call, body) {
      const ready = await keeping(call.principal, body.tenant)
      if ('outcome' in ready) return ready
      return write(() => ready.remembered.replace(body.tenant, body.site, body.name, body.value))
    },
    async 'delete-remembered'(call, body) {
      const ready = await keeping(call.principal, body.tenant)
      if ('outcome' in ready) return ready
      return write(() => ready.remembered.remove(body.tenant, body.site, body.name))
    },
    async 'clear-identity'(call, body) {
      const ready = await prepare(call.principal, body.tenant)
      if ('outcome' in ready) return ready
      const reach = await reached(() => ready.people.clearIdentity(body.tenant))
      if (reach.kind === 'answered' && reach.value === 'cleared') return DONE
      return reach.kind === 'unavailable' ? BASIS_UNAVAILABLE : UNKNOWN
    },
  }
}

export function createBrowserContribution(input: BrowserContributionInput): Contribution {
  async function acting(login: LoginIdentity, tenant: TenantId) {
    let issued: Awaited<ReturnType<BrowserPrincipals['actingFor']>>
    try {
      issued = await input.principals.actingFor(login, tenant)
    } catch {
      return BASIS_UNAVAILABLE
    }
    if ('refused' in issued) return issued.refused === 'denied' ? DENIED : BASIS_UNAVAILABLE
    return { principal: issued.ok }
  }

  /** Steps one to three: the login acts for the tenant, the principal is issued now, the browser is here. */
  async function prepare(login: LoginIdentity, tenant: TenantId) {
    const issued = await acting(login, tenant)
    if ('outcome' in issued) return issued
    const people = input.people()
    return people === undefined ? BASIS_UNAVAILABLE : { principal: issued.principal, people }
  }

  const watched: FrameSource<Watched> = async (context, { tenant, tab, ...room }) => {
    const issued = await acting(context.principal, tenant)
    if ('outcome' in issued) return issued
    const sights = input.sights()
    if (sights === undefined || context.signal.aborted) return BASIS_UNAVAILABLE
    const seen = sights.watch(tenant, tab, room, context.signal)
    async function* frames(): AsyncGenerator<FrameOf<Watched>, EndOf<Watched>> {
      if (seen === undefined) return 'closed'
      try {
        for (;;) {
          const next = await seen.next()
          if (next.done === true) return next.value
          yield sightFrame(next.value)
        }
      } finally {
        await seen.return('closed')
      }
    }
    // A page is not on the disk, and one who is slow is better shown it as it is now.
    return { outcome: 'succeeded', frames: frames(), paced: true, restsOnNothing: () => true }
  }

  return {
    operations: {
      ...keptOperations(input, { acting, prepare }),
      ...tabOperations({ ...input, prepare }),
      ...handOperations({ prepare }),
    },
    observations: {
      'observe-tab': watched,
      'observe-browser': createChangeObservation({
        async admits(login, open) {
          const issued = await input.principals.actingFor(login, open.tenant)
          if ('ok' in issued) return 'admitted'
          return issued.refused
        },
        subscribe: (open, listener) => input.sights()?.subscribe(open.tenant, listener),
        frame: CHANGED,
      }),
    },
  }
}
