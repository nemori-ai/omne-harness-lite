import {
  isOwnerDomain,
  type DomainRef,
  type HoldAnswer,
  type LetGo,
  type LetUnitGo,
  type LockedFile,
  type SqlStorage,
  type StorageControl,
} from '@omne-harness/sql-contract'
import { leaseKeyOf } from './leases.ts'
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

export const isUnit = (domain: DomainRef): boolean =>
  domain.scope.kind === 'tenant' && isOwnerDomain(domain.transactionDomain)

export const keyOf = (domain: DomainRef): string =>
  leaseKeyOf(domain.scope, domain.transactionDomain)

type LeaveReason = 'idle' | 'asked'

/** Asks the unit to leave without waiting for it to idle out; it stays while it has work. Says whether it is gone. */
export type LeaveNow = (domain: DomainRef) => Promise<boolean>

export type UnitClaims = Readonly<{
  hold(domain: DomainRef): Promise<HoldAnswer>
  /** Whether the unit is read in this process; asking claims nothing. */
  readsHere(domain: DomainRef): Promise<boolean>
  letGo: LetUnitGo
  leaveNow: LeaveNow
}>

/** Which units are this process's: from the claim that took one until the process lets it go, whatever becomes of
 *  its writer or of its connection to the service in between. */
export function unitClaims(local: LocalUnits, service: ServiceStorage): UnitClaims {
  const mine = new Set<string>()
  const claiming = new Map<string, Promise<HoldAnswer>>()
  const letting = new Map<string, { leaving: boolean; done: Promise<void> }>()
  const goers = new Set<LetGo>()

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
    if (!mine.has(key)) await service.release(key).catch(() => false)
    return { kind: 'unavailable', diagnostic: opened.diagnostic ?? `unit_${opened.kind}` }
  }

  const hold = (domain: DomainRef): Promise<HoldAnswer> => {
    if (!isUnit(domain)) return service.hold(keyOf(domain))
    const key = keyOf(domain)
    const going = letting.get(key)
    if (going !== undefined) return going.done.then(() => hold(domain))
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

  const readsHere = async (domain: DomainRef): Promise<boolean> => {
    const key = keyOf(domain)
    // While its holders are only asked whether it may go, the unit is held as it was, and they read it to answer.
    const going = letting.get(key)
    if (going?.leaving === true) await going.done
    else if (going !== undefined && mine.has(key) && !local.locked(domain.transactionDomain))
      return (await local.open(domain.transactionDomain)).kind === 'ready'
    await claiming.get(key)
    if (local.locked(domain.transactionDomain)) return true
    return mine.has(key) && (await hold(domain)).kind === 'opened'
  }

  const mayGo = async (domain: DomainRef, why: LeaveReason): Promise<boolean> => {
    for (const goer of goers) {
      if (why === 'idle' && goer.staysWhenIdle?.(domain) === true) return false
      if (!(await goer.may(domain))) return false
    }
    return true
  }

  const depart = async (domain: DomainRef, why: LeaveReason, leave: () => void): Promise<void> => {
    const { transactionDomain } = domain
    const key = keyOf(domain)
    const may = await mayGo(domain, why)
    if (may) leave()
    // Only an idle writer rests although the unit stays; one that was asked is left as it is.
    else if (why === 'asked') return
    const rested = await local.rest?.(transactionDomain)
    if (!may || rested !== true || local.locked(transactionDomain)) return
    if (service.holding(key) === undefined || !(await service.release(key))) return
    mine.delete(key)
    for (const goer of goers) goer.gone(domain)
  }

  const answered = (domain: DomainRef): boolean =>
    goers.size > 0 && domain.transactionDomain.startsWith('session/') && isUnit(domain)

  const start = (domain: DomainRef, why: LeaveReason): Promise<void> => {
    const key = keyOf(domain)
    const running = letting.get(key)
    if (running !== undefined) return running.done
    const going = { leaving: false, done: Promise.resolve() }
    letting.set(key, going)
    going.done = depart(domain, why, () => (going.leaving = true))
      .catch(() => undefined)
      .finally(() => letting.delete(key))
    return going.done
  }

  local.idle?.((transactionDomain, scope) => {
    const domain = { scope, transactionDomain }
    void (answered(domain) ? start(domain, 'idle') : local.rest?.(transactionDomain))
  })

  const leaveNow: LeaveNow = async domain => {
    const key = keyOf(domain)
    await claiming.get(key)
    await letting.get(key)?.done
    if (!mine.has(key)) return true
    if (!answered(domain)) return false
    await start(domain, 'asked')
    return !mine.has(key)
  }

  return {
    hold,
    readsHere,
    leaveNow,
    letGo: goer => {
      goers.add(goer)
      return () => void goers.delete(goer)
    },
  }
}
