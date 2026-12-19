import {
  sessionDomainOf,
  slotDomainOf,
  type CombinationRegistrationV2,
  type OwnerDomainAccess,
  type SqlStorage,
  type TenantDomainLookupResult,
} from '@omne-harness/sql-contract'
import { UNIT_HELD_ELSEWHERE } from '@omne-harness/sqlite-provider'
import { storageCatalog } from '../storage/catalog.ts'
import {
  SESSION_DOMAIN_PARTICIPANTS,
  SLOT_DOMAIN_PARTICIPANTS,
  compositeManifestDigest,
} from './composite.ts'

export type OwnerDomainOptions = Readonly<{
  storage: SqlStorage
  combinationVersion: string
  isOpen: () => boolean
  /** Whether the tenant has a domain at all: an unknown tenant registers no owner domain. */
  standing?: (tenantText: string) => Promise<'held' | 'absent' | 'unknown'>
}>

function digestOf(participants: readonly string[]): string {
  const manifest = compositeManifestDigest(storageCatalog(), participants)
  if (manifest.kind === 'invalid')
    throw new Error(`owner domain combination is not registrable: ${manifest.diagnostic}`)
  return manifest.digest
}

/** Derives each owner's transaction domain and registers its combination once per domain, so a
 *  retried commit keeps the identity it was accepted under and pays for registration only once. */
export type OwnerDomains = OwnerDomainAccess &
  Readonly<{ sessionOf(domain: string): Readonly<{ tenant: string; session: string }> | undefined }>

export function createOwnerDomains(options: OwnerDomainOptions): OwnerDomains {
  const digests = {
    session: digestOf(SESSION_DOMAIN_PARTICIPANTS),
    slot: digestOf(SLOT_DOMAIN_PARTICIPANTS),
  }
  const known = new Map<string, Promise<TenantDomainLookupResult>>()
  const sessions = new Map<string, Readonly<{ tenant: string; session: string }>>()
  // A domain another process holds is that holder's to register: it has its name here, and is asked about again.
  const elsewhere = new Set<string>()

  const register = async (
    tenant: string,
    text: string,
    participants: readonly string[],
    digest: string,
  ): Promise<TenantDomainLookupResult> => {
    if (!options.isOpen()) return { kind: 'unavailable', diagnostic: 'owner domains are stopping' }
    const input: CombinationRegistrationV2 = {
      scope: { kind: 'tenant', tenant },
      transactionDomain: text,
      combinationVersion: options.combinationVersion,
      manifestDigest: digest,
      participants: [...participants],
    }
    let result = await options.storage.registerCombination(input)
    const ready = {
      kind: 'ready',
      domain: { scope: input.scope, transactionDomain: text },
    } as const
    if (result.kind === 'unknown' && result.diagnostic === UNIT_HELD_ELSEWHERE) {
      elsewhere.add(text)
      return ready
    }
    if (result.kind === 'unknown' && options.isOpen())
      result = await options.storage.registerCombination(input)
    switch (result.kind) {
      case 'registered':
        return ready
      case 'rejected_before_accept':
        return { kind: 'unavailable', diagnostic: `registration rejected: ${result.reason}` }
      case 'unknown':
        return { kind: 'unavailable', diagnostic: 'registration outcome unknown after one retry' }
    }
  }

  const ensure = (
    tenant: string,
    text: string,
    participants: readonly string[],
    digest: string,
  ): Promise<TenantDomainLookupResult> => {
    const cached = known.get(text)
    if (cached !== undefined) return cached
    const task = register(tenant, text, participants, digest)
    known.set(text, task)
    // A failed registration is not remembered: the next commit asks again.
    void task.then(result => {
      if (result.kind !== 'ready' || elsewhere.delete(text)) known.delete(text)
    })
    return task
  }

  return {
    session: async input => {
      const standing = await options.standing?.(input.tenant)
      if (standing === 'absent') return { kind: 'unregistered' }
      if (standing === 'unknown')
        return { kind: 'unavailable', diagnostic: 'the tenant directory cannot be read' }
      let text: string
      try {
        text = sessionDomainOf(input.tenant, input.session)
      } catch {
        return { kind: 'unavailable', diagnostic: 'a session domain needs an owner' }
      }
      sessions.set(text, { tenant: input.tenant, session: input.session })
      return ensure(input.tenant, text, SESSION_DOMAIN_PARTICIPANTS, digests.session)
    },
    sessionOf: domain => sessions.get(domain),
    slot: input => {
      let text: string
      try {
        text = slotDomainOf(input.tenant, input.slot)
      } catch {
        return Promise.resolve({ kind: 'unavailable', diagnostic: 'a slot domain needs an owner' })
      }
      return ensure(input.tenant, text, SLOT_DOMAIN_PARTICIPANTS, digests.slot)
    },
  }
}
