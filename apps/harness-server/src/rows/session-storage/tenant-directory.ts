import type {
  TenantDomain,
  TenantDomainAccess,
  TenantDomainLookup,
  TenantDomainResolution,
} from '@omne-harness/sql-contract'
import { monotonicClock } from '../../shutdown.ts'
import type { StopResult } from '../../types.ts'
import {
  entryOf,
  keepTenantDirectory,
  type DirectoryListing,
  type DirectoryStore,
} from './directory.ts'

export type RegisterOutcome =
  | Readonly<{ kind: 'registered' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export type DirectoryOptions = Readonly<{
  register(entry: TenantDomain): Promise<RegisterOutcome>
  /** Told after a registration succeeded; what it throws does not undo the registration. */
  registered?(tenantText: string): void
}> &
  (Readonly<{ file: string }> | Readonly<{ store: DirectoryStore }>)

/** `unknown`: the keeper of the directory could not be asked, so the tenant is neither held nor absent. */
export type Standing = 'held' | 'absent' | 'unknown'

export const DIRECTORY_UNREAD = 'the tenant directory cannot be read'

export type TenantDirectory = Readonly<{
  access: TenantDomainAccess
  lookup: TenantDomainLookup
  standing(tenantText: string): Promise<Standing>
  ensureRegistered(tenantText: string): Promise<TenantDomainResolution>
  close(deadlineMonotonicMs: number): Promise<StopResult>
}>

/** What a lookup answers for a tenant whose directory is not held here; nothing when it is held. */
export async function unheld(
  directory: Pick<TenantDirectory, 'standing'>,
  tenant: string,
): Promise<
  Exclude<Awaited<ReturnType<TenantDomainLookup['lookup']>>, { kind: 'ready' }> | undefined
> {
  const standing = await directory.standing(tenant)
  if (standing === 'held') return undefined
  return standing === 'absent'
    ? { kind: 'unregistered' }
    : { kind: 'unavailable', diagnostic: DIRECTORY_UNREAD }
}

const unavailable = (diagnostic: string): TenantDomainResolution => ({
  kind: 'unavailable',
  diagnostic,
})

type Found =
  | Readonly<{ kind: 'held'; entry: TenantDomain }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'unknown'; diagnostic: string }>

/** What this process knows of the directory: tenants it has seen stay known, a miss asks the keeper. */
export function openTenantDirectory(options: DirectoryOptions): TenantDirectory {
  const store = 'store' in options ? options.store : keepTenantDirectory(options.file)
  const entries = new Map<string, TenantDomain>()
  const confirmed = new Set<string>()
  const inFlight = new Map<string, Promise<TenantDomainResolution>>()
  let closing = false

  const merge = (listing: DirectoryListing): DirectoryListing => {
    if (listing.kind === 'unavailable') return listing
    try {
      for (const tenantText of listing.tenants)
        if (!entries.has(tenantText)) entries.set(tenantText, entryOf(tenantText))
    } catch {
      return { kind: 'unavailable', diagnostic: 'the tenant directory lists what is not a tenant' }
    }
    return listing
  }

  async function find(tenantText: string): Promise<Found> {
    const seen = entries.get(tenantText)
    if (seen !== undefined) return { kind: 'held', entry: seen }
    const listing = merge(await store.list())
    if (listing.kind === 'unavailable') return { kind: 'unknown', diagnostic: listing.diagnostic }
    const entry = entries.get(tenantText)
    return entry === undefined ? { kind: 'absent' } : { kind: 'held', entry }
  }

  async function registerOne(tenantText: string): Promise<TenantDomainResolution> {
    if (closing) return unavailable('the session storage composite is stopping')
    let entry: TenantDomain
    try {
      entry = entryOf(tenantText)
    } catch {
      return unavailable('not a tenant that legal-identity minted')
    }
    const registered = await options.register(entry)
    if (registered.kind === 'unavailable') return unavailable(registered.diagnostic)
    if (closing) return unavailable('the session storage composite is stopping')
    const listing = merge(await store.add(tenantText))
    if (listing.kind === 'unavailable') return unavailable(listing.diagnostic)
    const listed = entries.get(tenantText)
    if (listed === undefined) return unavailable('the tenant directory did not list the tenant')
    if (closing) return unavailable('the session storage composite is stopping')
    confirmed.add(tenantText)
    try {
      options.registered?.(tenantText)
    } catch {
      // The tenant is registered whatever the listener did with the news.
    }
    return { kind: 'ready', entry: listed }
  }

  return {
    access: {
      resolve: async input => {
        const found = await find(input.tenant)
        if (found.kind === 'held') return { kind: 'ready', entry: found.entry }
        return unavailable(
          found.kind === 'absent' ? 'tenant is not registered in the directory' : found.diagnostic,
        )
      },
      snapshot: async () => {
        const listing = merge(await store.list())
        if (listing.kind === 'unavailable') return listing
        return {
          kind: 'ready',
          value: { revision: String(entries.size), entries: [...entries.values()] },
        }
      },
    },
    lookup: {
      lookup: async input => {
        const found = await find(input.tenant)
        if (found.kind === 'held') return { kind: 'ready', domain: found.entry.domain }
        return found.kind === 'absent'
          ? { kind: 'unregistered' }
          : { kind: 'unavailable', diagnostic: found.diagnostic }
      },
    },
    standing: async tenantText => (await find(tenantText)).kind,
    ensureRegistered: tenantText => {
      if (closing) return Promise.resolve(unavailable('the session storage composite is stopping'))
      const known = entries.get(tenantText)
      if (known !== undefined && confirmed.has(tenantText))
        return Promise.resolve({ kind: 'ready', entry: known })
      const running = inFlight.get(tenantText)
      if (running !== undefined) return running
      const task = registerOne(tenantText).finally(() => inFlight.delete(tenantText))
      inFlight.set(tenantText, task)
      return task
    },
    close: async deadlineMonotonicMs => {
      closing = true
      if (inFlight.size === 0) return { kind: 'settled' }
      const pending = [...inFlight.values()]
      const timer = monotonicClock.after(deadlineMonotonicMs - monotonicClock.now())
      const raced = await Promise.race([
        Promise.allSettled(pending).then(() => 'done' as const),
        timer.promise.then(() => 'deadline' as const),
      ])
      timer.cancel()
      return raced === 'done'
        ? { kind: 'settled' }
        : {
            kind: 'incomplete',
            detail: `${String(pending.length)} tenant registration(s) still in flight`,
          }
    },
  }
}
