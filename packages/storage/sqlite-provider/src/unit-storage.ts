import {
  isOwnerDomain,
  type CommitOptions,
  type DomainPresence,
  type DomainRef,
  type HeldFile,
  type HoldAnswer,
  type LetGo,
  type LetUnitGo,
  type LockedFile,
  type ReadResult,
  type SqlStorage,
  type StorageControl,
  type StorageNotices,
} from '@omne-harness/sql-contract'
import { leaseKeyOf } from './leases.ts'
import { attachNotices, noticesOf } from './notices.ts'
import type { ServiceStorage } from './service.ts'

export type LocalUnits = Readonly<{
  storage: SqlStorage
  sync: StorageControl['sync']
  locked(domain: string): boolean
  open(domain: string): Promise<Readonly<{ kind: string; diagnostic?: string }>>
  release(domain: string): Promise<boolean>
  idle?(listener: (domain: string, scope: DomainRef['scope']) => void): void
  rest?(domain: string): Promise<boolean>
  fileOf(domain: string): LockedFile | undefined
  presence(domain: string): Promise<'present' | 'missing' | 'unknown'>
}>

export type UnitStorageInput = Readonly<{
  local: LocalUnits
  service: ServiceStorage
  peer(owner: string): Pick<SqlStorage, 'read'> | undefined
}>

export type UnitStorage = ServiceStorage &
  Readonly<{
    holdDomain(domain: DomainRef): Promise<HoldAnswer>
    heldDomain(domain: DomainRef): number | undefined
    present: DomainPresence
    heldFile: HeldFile
    letGo: LetUnitGo
    notices: StorageNotices
  }>

export const UNIT_HELD_ELSEWHERE = 'epoch_not_current'

const isUnit = (domain: DomainRef): boolean =>
  domain.scope.kind === 'tenant' && isOwnerDomain(domain.transactionDomain)

const keyOf = (domain: DomainRef): string => leaseKeyOf(domain.scope, domain.transactionDomain)

const notHeld = (requestKey: ReadResult['requestKey'], diagnostic: string): ReadResult =>
  ({ kind: 'unavailable', requestKey, reason: 'domain_unavailable', diagnostic }) as ReadResult

const withoutEpoch = (options: CommitOptions | undefined): CommitOptions | undefined => {
  if (options?.epoch === undefined) return options
  const { epoch: _epoch, ...rest } = options
  return rest
}

/** A session unit whose writer idled out: the writer leaves, and the lease with it once every holder says it may. */
function lettingGo(
  local: LocalUnits,
  service: ServiceStorage,
  mine: Set<string>,
): Readonly<{
  going(key: string): Promise<void> | undefined
  /** The part of going in which the unit leaves: before it, while its holders are asked, it is held as it was. */
  leaving(key: string): Promise<void> | undefined
  letGo: LetUnitGo
}> {
  const letting = new Map<string, Promise<void>>()
  const leaving = new Set<string>()
  const goers = new Set<LetGo>()
  const letGoOf = async (domain: DomainRef, key: string): Promise<void> => {
    for (const goer of goers)
      if (!(await goer.may(domain))) return void (await local.rest?.(domain.transactionDomain))
    leaving.add(key)
    if (!(await local.rest?.(domain.transactionDomain))) return
    if (local.locked(domain.transactionDomain) || service.holding(key) === undefined) return
    if (!(await service.release(key))) return
    mine.delete(key)
    for (const goer of goers) goer.gone(domain)
  }
  local.idle?.((transactionDomain, scope) => {
    const domain = { scope, transactionDomain }
    const key = keyOf(domain)
    if (goers.size === 0 || !transactionDomain.startsWith('session/') || !isUnit(domain))
      return void local.rest?.(transactionDomain)
    if (letting.has(key)) return
    const going = letGoOf(domain, key)
      .catch(() => undefined)
      .finally(() => (letting.delete(key), leaving.delete(key)))
    letting.set(key, going)
  })
  return {
    going: key => letting.get(key),
    leaving: key => (leaving.has(key) ? letting.get(key) : undefined),
    letGo: goer => {
      goers.add(goer)
      return () => void goers.delete(goer)
    },
  }
}

/** The storage of a process that holds units: an owner's domain is kept here under the exclusive lock, every other
 *  domain is the storage service's. A domain this process does not hold is read through its holder, never written. */
export function unitStorage(input: UnitStorageInput): UnitStorage {
  const { local, service } = input
  const claiming = new Map<string, Promise<HoldAnswer>>()
  /** The units this process took and never let go, whatever became of its connection to the service since. */
  const mine = new Set<string>()
  const letting = lettingGo(local, service, mine)

  const claim = async (domain: DomainRef): Promise<HoldAnswer> => {
    const key = keyOf(domain)
    const lease = await service.hold(key)
    if (lease.kind === 'held') mine.delete(key)
    if (lease.kind !== 'opened') return lease
    const opened = await local.open(domain.transactionDomain)
    if (opened.kind === 'ready' || opened.kind === 'absent') {
      mine.add(key)
      return lease
    }
    // Only a unit this claim took goes back; one this process already had stays its own.
    if (!mine.has(key)) await service.release(key).catch(() => false)
    return { kind: 'unavailable', diagnostic: opened.diagnostic ?? `unit_${opened.kind}` }
  }

  const holdDomain = (domain: DomainRef): Promise<HoldAnswer> => {
    if (!isUnit(domain)) return service.hold(keyOf(domain))
    const key = keyOf(domain)
    const going = letting.going(key)
    if (going !== undefined) return going.then(() => holdDomain(domain))
    if (local.locked(domain.transactionDomain)) {
      const epoch = service.holding(key)
      if (epoch !== undefined) return Promise.resolve({ kind: 'opened', epoch })
    }
    const running = claiming.get(key)
    if (running !== undefined) return running
    const asked = claim(domain).finally(() => claiming.delete(key))
    claiming.set(key, asked)
    return asked
  }

  const heldDomain = (domain: DomainRef): number | undefined => {
    const epoch = service.holding(keyOf(domain))
    if (!isUnit(domain) || epoch === undefined) return epoch
    return local.locked(domain.transactionDomain) ? epoch : undefined
  }

  const heldFile: HeldFile = domain => local.fileOf(domain.transactionDomain)

  const refusal = (held: Exclude<HoldAnswer, { kind: 'opened' }>): string =>
    held.kind === 'held' ? UNIT_HELD_ELSEWHERE : held.diagnostic

  const storage: SqlStorage = {
    database: service.database,
    registerCombination: async registration => {
      const domain = {
        scope: registration.scope,
        transactionDomain: registration.transactionDomain,
      }
      const unknown = (diagnostic: string) =>
        ({
          kind: 'unknown',
          key: {
            scope: registration.scope,
            transactionDomain: registration.transactionDomain,
            combinationVersion: registration.combinationVersion,
          },
          diagnostic,
        }) as const
      if (!isUnit(domain)) {
        const lost = await restsOnDisk(registration.scope)
        return lost === null ? service.registerCombination(registration) : unknown(lost)
      }
      const held = await holdDomain(domain)
      if (held.kind !== 'opened') return unknown(refusal(held))
      return local.storage.registerCombination(registration)
    },
    commit: async (request, options) => {
      const { scope, transactionDomain } = request.identity
      if (!isUnit({ scope, transactionDomain })) {
        const lost = await restsOnDisk(scope)
        if (lost !== null) return { kind: 'unknown', identity: request.identity, diagnostic: lost }
        return service.commit(request, options)
      }
      const held = await holdDomain({ scope, transactionDomain })
      if (held.kind !== 'opened')
        return { kind: 'unknown', identity: request.identity, diagnostic: refusal(held) }
      return local.storage.commit(request, withoutEpoch(options))
    },
    query: async identity => {
      const domain = { scope: identity.scope, transactionDomain: identity.transactionDomain }
      if (!isUnit(domain)) return service.query(identity)
      const held = await holdDomain(domain)
      if (held.kind !== 'opened') return { kind: 'unknown', identity, diagnostic: refusal(held) }
      return local.storage.query(identity)
    },
    read: async (request, options) => {
      if (!isUnit(request.domain)) return service.read(request, options)
      const key = keyOf(request.domain)
      // A read claims nothing: the unit this process holds is read here, another's through its holder.
      await letting.leaving(key)
      await claiming.get(key)
      if (local.locked(request.domain.transactionDomain))
        return local.storage.read(request, options)
      if (mine.has(key)) {
        const held = await holdDomain(request.domain)
        if (held.kind === 'opened') return local.storage.read(request, options)
      }
      const owner = await service.ownerOf(key)
      if (owner === undefined) return notHeld(request.requestKey, 'storage_service_gone')
      if (owner === null || !owner.live) return notHeld(request.requestKey, 'unit_not_held')
      const holder = input.peer(owner.owner)
      if (holder === undefined) return notHeld(request.requestKey, 'unit_held_elsewhere')
      return holder.read(request, options)
    },
  }

  const notices: StorageNotices = {
    subscribe(onNotice) {
      const mine = noticesOf(local.storage)?.subscribe(onNotice)
      const shared = noticesOf(service)?.subscribe(onNotice)
      return () => {
        mine?.()
        shared?.()
      }
    },
  }

  // What the service keeps is on disk when it answers; only this process's own domains wait for the gate.
  const sync: ServiceStorage['sync'] = scope => local.sync(scope)

  /** A write to a system domain may rest on any unit of this process: those are on disk before it leaves. */
  const restsOnDisk = async (scope: DomainRef['scope']): Promise<string | null> => {
    if (scope.kind !== 'system') return null
    const gate = await local.sync()
    return gate.kind === 'synced' ? null : gate.diagnostic
  }

  const unit: UnitStorage = Object.freeze({
    ...storage,
    sync,
    ask: service.ask,
    open: service.open,
    release: async (key: string) => service.release(key),
    hold: service.hold,
    stand: service.stand,
    position: service.position,
    holding: service.holding,
    ownerOf: service.ownerOf,
    leftBy: service.leftBy,
    close: service.close,
    holdDomain,
    heldDomain,
    heldFile,
    letGo: letting.letGo,
    present: (domain: DomainRef) => local.presence(domain.transactionDomain),
    notices,
  })
  attachNotices(unit, notices)
  return unit
}
