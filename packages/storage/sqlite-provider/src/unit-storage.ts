import {
  type CommitOptions,
  type DomainPresence,
  type DomainRef,
  type HeldFile,
  type HoldAnswer,
  type LetUnitGo,
  type ReadResult,
  type SqlStorage,
  type StorageNotices,
} from '@omne-harness/sql-contract'
import { attachNotices, noticesOf } from './notices.ts'
import type { ServiceStorage } from './service.ts'
import { isUnit, keyOf, unitClaims, type LeaveNow, type LocalUnits } from './unit-claims.ts'

export type { LocalUnits }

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
    leaveNow: LeaveNow
    notices: StorageNotices
  }>

export const UNIT_HELD_ELSEWHERE = 'epoch_not_current'
export const UNIT_NOT_HELD = 'unit_not_held'
const NOBODY = { kind: 'unavailable', diagnostic: UNIT_NOT_HELD } as const

const notHeld = (requestKey: ReadResult['requestKey'], diagnostic: string): ReadResult =>
  ({ kind: 'unavailable', requestKey, reason: 'domain_unavailable', diagnostic }) as ReadResult

const withoutEpoch = (options: CommitOptions | undefined): CommitOptions | undefined => {
  if (options?.epoch === undefined) return options
  const { epoch: _epoch, ...rest } = options
  return rest
}

/** The storage of a process that holds units: an owner's domain is kept here under the exclusive lock, every other
 *  domain is the storage service's. A domain this process does not hold is read through its holder, never written. */
export function unitStorage(input: UnitStorageInput): UnitStorage {
  const { local, service } = input
  const claims = unitClaims(local, service)

  const heldDomain = (domain: DomainRef): number | undefined => {
    const epoch = service.holding(keyOf(domain))
    if (!isUnit(domain) || epoch === undefined) return epoch
    return local.locked(domain.transactionDomain) ? epoch : undefined
  }

  const heldFile: HeldFile = domain => local.fileOf(domain.transactionDomain)

  const refusal = (held: Exclude<HoldAnswer, { kind: 'opened' }>): string =>
    held.kind === 'held' ? UNIT_HELD_ELSEWHERE : held.diagnostic

  /** Only a unit that was written is opened: a hold on a name never written would claim it for nothing. */
  const openAtRest = async (domain: DomainRef): Promise<HoldAnswer | typeof NOBODY> =>
    (await local.presence(domain.transactionDomain)) === 'present' ? claims.hold(domain) : NOBODY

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
      const held = await claims.hold(domain)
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
      const held = await claims.hold({ scope, transactionDomain })
      if (held.kind !== 'opened')
        return { kind: 'unknown', identity: request.identity, diagnostic: refusal(held) }
      return local.storage.commit(request, withoutEpoch(options))
    },
    query: async identity => {
      const domain = { scope: identity.scope, transactionDomain: identity.transactionDomain }
      if (!isUnit(domain)) return service.query(identity)
      const held = await claims.hold(domain)
      if (held.kind !== 'opened') return { kind: 'unknown', identity, diagnostic: refusal(held) }
      return local.storage.query(identity)
    },
    read: async (request, options) => {
      if (!isUnit(request.domain)) return service.read(request, options)
      if (await claims.readsHere(request.domain)) return local.storage.read(request, options)
      const owner = await service.ownerOf(keyOf(request.domain))
      if (owner === undefined) return notHeld(request.requestKey, 'storage_service_gone')
      const at =
        owner?.live === true
          ? ({ kind: 'held', owner: owner.owner } as const)
          : options?.opensAtRest === true
            ? await openAtRest(request.domain)
            : NOBODY
      if (at.kind === 'opened') return local.storage.read(request, options)
      if (at.kind === 'unavailable') return notHeld(request.requestKey, at.diagnostic)
      const holder = input.peer(at.owner)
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
    holdDomain: claims.hold,
    heldDomain,
    heldFile,
    letGo: claims.letGo,
    leaveNow: claims.leaveNow,
    present: (domain: DomainRef) => local.presence(domain.transactionDomain),
    notices,
  })
  attachNotices(unit, notices)
  return unit
}
