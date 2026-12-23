import {
  createChangeObservation,
  type AccessContribution,
  type FrameOf,
  type LoginIdentity,
  type Principal,
} from '@omne-harness/access-cordis-contract'
import type { BrowserProtocol, BrowserTabView } from '@omne-harness/browser-protocol'
import type { TabInfo } from '@omne-harness/browser-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { parseInstant } from '@omne-harness/utc-instant'
import type {
  BrowserChanges,
  BrowserPeople,
  BrowserPrincipals,
  BrowserRemembered,
  BrowserSurroundings,
  KeptWrite,
  Knowing,
  Reach,
  SessionScope,
  SessionScopes,
} from './ports.ts'

export type BrowserContributionInput = Readonly<{
  principals: BrowserPrincipals
  scopes: () => SessionScopes | undefined
  people: () => BrowserPeople | undefined
  remembered: () => BrowserRemembered | undefined
  surroundings: () => BrowserSurroundings | undefined
  changes: () => BrowserChanges | undefined
}>

type Contribution = Omit<AccessContribution<BrowserProtocol>, 'protocol'>
type Given = Awaited<ReturnType<BrowserPeople['giveBack']>>

const DENIED = Object.freeze({ outcome: 'denied' as const })
const UNAVAILABLE = Object.freeze({ outcome: 'basis-unavailable' as const })
const UNKNOWN = Object.freeze({ outcome: 'unknown' as const })
const DONE = Object.freeze({ outcome: 'succeeded' as const, body: Object.freeze({}) })
const NOT_FOUND = Object.freeze({ outcome: 'not-found' as const, body: Object.freeze({}) })
const NOT_COMMITTED = Object.freeze({ outcome: 'not-committed' as const, body: Object.freeze({}) })
const INVALID = Object.freeze({ outcome: 'invalid' as const, body: Object.freeze({}) })
const CARD_WAITS = Object.freeze({
  outcome: 'conflict' as const,
  body: Object.freeze({ reason: 'card-waits' as const }),
})
const CHANGED: FrameOf<BrowserProtocol['observations']['observe-browser']> = Object.freeze({
  kind: 'changed',
})

function viewOf({ tab, url, title, hold }: TabInfo): BrowserTabView {
  return hold.holder === 'agent'
    ? { tab, url, title, holder: 'agent' }
    : { tab, url, title, holder: 'person', window: hold.window, why: hold.why }
}

const listed = (tabs: readonly BrowserTabView[]) =>
  ({ outcome: 'succeeded', body: { tabs: [...tabs] } }) as const

/** After a call that threw nobody knows whether it was done; a read answers that it could not be made. */
async function reached<T>(ask: () => Promise<Reach<T>>) {
  try {
    return await ask()
  } catch {
    return { kind: 'unknown' } as const
  }
}

/** What a commit answers when the holder did not: no browser there has no such tab. */
function unreached(reach: Readonly<{ kind: 'absent' | 'unavailable' | 'unknown' }>) {
  if (reach.kind === 'absent') return NOT_FOUND
  return reach.kind === 'unknown' ? UNKNOWN : UNAVAILABLE
}

function kept(write: KeptWrite) {
  if (write === 'done') return DONE
  if (write === 'not-found') return NOT_FOUND
  if (write === 'not-written') return NOT_COMMITTED
  if (write === 'invalid') return INVALID
  return write === 'denied' ? DENIED : UNKNOWN
}

function returned(value: Extract<Given, { kind: 'answered' }>['value']) {
  if (value === 'returned') return DONE
  return value === 'not-found' ? NOT_FOUND : CARD_WAITS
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
type Refusal = typeof DENIED | typeof UNAVAILABLE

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
    return remembered === undefined ? UNAVAILABLE : { remembered }
  }

  return {
    async 'list-remembered'(call, body) {
      const ready = await keeping(call.principal, body.tenant)
      if ('outcome' in ready) return ready
      const entries = await ready.remembered.list(body.tenant).catch(() => 'unavailable' as const)
      if (entries === 'unavailable') return UNAVAILABLE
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
      if (sites === 'unavailable') return UNAVAILABLE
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
      return reach.kind === 'unavailable' ? UNAVAILABLE : UNKNOWN
    },
  }
}

export function createBrowserContribution(input: BrowserContributionInput): Contribution {
  async function acting(login: LoginIdentity, tenant: TenantId) {
    let issued: Awaited<ReturnType<BrowserPrincipals['actingFor']>>
    try {
      issued = await input.principals.actingFor(login, tenant)
    } catch {
      return UNAVAILABLE
    }
    if ('refused' in issued) return issued.refused === 'denied' ? DENIED : UNAVAILABLE
    return { principal: issued.ok }
  }

  /** Steps one to three: the login acts for the tenant, the principal is issued now, the browser is here. */
  async function prepare(login: LoginIdentity, tenant: TenantId) {
    const issued = await acting(login, tenant)
    if ('outcome' in issued) return issued
    const people = input.people()
    return people === undefined ? UNAVAILABLE : { principal: issued.principal, people }
  }

  async function cardWaits(principal: Principal, tenant: TenantId, token: string) {
    try {
      return (await input.surroundings()?.cardWaits(principal, tenant, token)) ?? 'unknown'
    } catch {
      return 'unknown' satisfies Knowing
    }
  }

  return {
    operations: {
      ...keptOperations(input, { acting, prepare }),
      async 'list-tabs'(call, body) {
        const ready = await prepare(call.principal, body.tenant)
        if ('outcome' in ready) return ready
        let scope: SessionScope | undefined
        try {
          scope = await input.scopes()?.scopeOf(ready.principal, body.tenant, body.session)
        } catch {
          return UNAVAILABLE
        }
        if (scope === undefined) return UNAVAILABLE
        if (scope.kind !== 'scope') {
          if (scope.kind === 'ended') return listed([])
          return scope.kind === 'denied' ? DENIED : UNAVAILABLE
        }
        const within = scope.scope
        const reach = await reached(() => ready.people.tabs(body.tenant, within))
        if (reach.kind === 'answered') return listed(reach.value.map(viewOf))
        return reach.kind === 'absent' ? listed([]) : UNAVAILABLE
      },
      async 'show-tab'(call, body) {
        const ready = await prepare(call.principal, body.tenant)
        if ('outcome' in ready) return ready
        const present = input.surroundings()?.present() ?? 'unknown'
        const reach = await reached(() => ready.people.show(body.tenant, body.tab, present))
        if (reach.kind !== 'answered') return unreached(reach)
        if (reach.value === 'shown') return DONE
        if (reach.value === 'not-found') return NOT_FOUND
        return { outcome: 'conflict', body: { reason: reach.value } }
      },
      async 'hide-tab'(call, body) {
        const ready = await prepare(call.principal, body.tenant)
        if ('outcome' in ready) return ready
        const reach = await reached(() => ready.people.hide(body.tenant, body.tab))
        if (reach.kind !== 'answered') return unreached(reach)
        return reach.value === 'hidden' ? DONE : NOT_FOUND
      },
      async 'return-tab'(call, body) {
        const ready = await prepare(call.principal, body.tenant)
        if ('outcome' in ready) return ready
        const { tenant, tab } = body
        const first = await reached(() => ready.people.giveBack(tenant, tab, null))
        if (first.kind !== 'answered') return unreached(first)
        if (typeof first.value !== 'object') return returned(first.value)
        const token = first.value.ask
        const waits = await cardWaits(ready.principal, tenant, token)
        const then = await reached(() => ready.people.giveBack(tenant, tab, { token, waits }))
        return then.kind === 'answered' ? returned(then.value) : unreached(then)
      },
      async 'read-tab-picture'(call, body) {
        const ready = await prepare(call.principal, body.tenant)
        if ('outcome' in ready) return ready
        const reach = await reached(() => ready.people.picture(body.tenant, body.tab))
        if (reach.kind === 'absent') return NOT_FOUND
        if (reach.kind !== 'answered') return UNAVAILABLE
        if (reach.value === 'not-found') return NOT_FOUND
        const { info, frame } = reach.value
        const at = parseInstant(frame.takenAt)
        if (!at.ok) return UNAVAILABLE
        const { bytes, width, height } = frame.image
        const picture = { bytes, width, height, takenAt: at.value }
        return { outcome: 'succeeded', body: { tab: viewOf(info), picture } }
      },
    },
    observations: {
      'observe-browser': createChangeObservation({
        async admits(login, open) {
          const issued = await input.principals.actingFor(login, open.tenant)
          if ('ok' in issued) return 'admitted'
          return issued.refused
        },
        subscribe: (open, listener) => input.changes()?.subscribe(open.tenant, listener),
        frame: CHANGED,
      }),
    },
  }
}
