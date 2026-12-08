// What one process knows of the tenant directory, over a keeper that is not a file: each answer and each stop.
import { describe, expect, it } from 'vitest'
import type { TenantDomain } from '@omne-harness/sql-contract'
import { entryOf, type DirectoryListing } from '../../../src/rows/session-storage/directory.ts'
import {
  DIRECTORY_UNREAD,
  openTenantDirectory,
  unheld,
  type Standing,
} from '../../../src/rows/session-storage/tenant-directory.ts'
import { monotonicClock } from '../../../src/shutdown.ts'

const text = (digit: string): string =>
  JSON.stringify({ organization: `org_${digit.repeat(26)}`, account: `acc_${digit.repeat(26)}` })
const A = text('1')
const B = text('2')
const away: DirectoryListing = { kind: 'unavailable', diagnostic: 'the keeper is away' }

function kept(initial: readonly string[] = []) {
  const tenants = [...initial]
  const calls: string[] = []
  const answers = {
    list: undefined as DirectoryListing | undefined,
    add: undefined as DirectoryListing | undefined,
    keeps: true,
  }
  const store = {
    list: async (): Promise<DirectoryListing> => {
      calls.push('list')
      return answers.list ?? { kind: 'listed', tenants: [...tenants] }
    },
    add: async (tenant: string): Promise<DirectoryListing> => {
      calls.push(`add ${tenant === A ? 'A' : 'B'}`)
      if (answers.add !== undefined) return answers.add
      if (answers.keeps) tenants.push(tenant)
      return { kind: 'listed', tenants: [...tenants] }
    },
  }
  return { store, calls, answers }
}

const registering = (
  outcome: () => Promise<{ kind: 'registered' } | { kind: 'unavailable'; diagnostic: string }>,
) => {
  const registered: TenantDomain[] = []
  return {
    registered,
    register: async (entry: TenantDomain) => {
      registered.push(entry)
      return outcome()
    },
  }
}
const ok = () => Promise.resolve({ kind: 'registered' } as const)
const stopping = { kind: 'unavailable', diagnostic: 'the session storage composite is stopping' }

describe('the tenant directory as one process knows it', () => {
  it('registers a tenant once, lists it with the keeper, and answers it from then on without asking', async () => {
    const { store, calls } = kept()
    const { registered, register } = registering(ok)
    const directory = openTenantDirectory({ store, register })
    const [first, second] = await Promise.all([
      directory.ensureRegistered(A),
      directory.ensureRegistered(A),
    ])
    expect(first).toEqual({ kind: 'ready', entry: entryOf(A) })
    expect(second).toEqual(first)
    expect(await directory.ensureRegistered(A)).toEqual(first)
    expect(registered).toEqual([entryOf(A)])
    expect(calls).toEqual(['add A'])
    expect(await directory.standing(A)).toBe('held')
    expect(await directory.lookup.lookup({ tenant: A })).toEqual({
      kind: 'ready',
      domain: entryOf(A).domain,
    })
    expect(calls).toEqual(['add A'])
  })

  it('says a tenant the keeper does not list is absent, and one it cannot ask about is unknown', async () => {
    const { store, answers } = kept([B])
    const directory = openTenantDirectory({ store, register: registering(ok).register })
    expect(await directory.standing(A)).toBe('absent')
    expect(await directory.lookup.lookup({ tenant: A })).toEqual({ kind: 'unregistered' })
    expect(await directory.access.resolve({ tenant: A } as never)).toEqual({
      kind: 'unavailable',
      diagnostic: 'tenant is not registered in the directory',
    })
    expect(await directory.standing(B)).toBe('held')
    answers.list = away
    expect(await directory.standing(A)).toBe('unknown')
    expect(await directory.lookup.lookup({ tenant: A })).toEqual(away)
    expect(await directory.access.resolve({ tenant: A } as never)).toEqual(away)
    expect(await directory.access.snapshot()).toEqual(away)
    expect(await directory.standing(B)).toBe('held')
  })

  it('gives every tenant it has seen in a snapshot, and refuses a listing that names what is no tenant', async () => {
    const { store, answers } = kept([A, B])
    const directory = openTenantDirectory({ store, register: registering(ok).register })
    expect(await directory.access.snapshot()).toEqual({
      kind: 'ready',
      value: { revision: '2', entries: [entryOf(A), entryOf(B)] },
    })
    answers.list = { kind: 'listed', tenants: ['not a tenant'] }
    expect(await directory.access.snapshot()).toEqual({
      kind: 'unavailable',
      diagnostic: 'the tenant directory lists what is not a tenant',
    })
  })

  it('registers nothing for what is no tenant, and lists nothing the storage did not register', async () => {
    const { store, calls } = kept()
    const refusing = registering(() =>
      Promise.resolve({ kind: 'unavailable', diagnostic: 'no room' }),
    )
    const directory = openTenantDirectory({ store, register: refusing.register })
    expect(await directory.ensureRegistered('not a tenant')).toEqual({
      kind: 'unavailable',
      diagnostic: 'not a tenant that legal-identity minted',
    })
    expect(refusing.registered).toEqual([])
    expect(await directory.ensureRegistered(A)).toEqual({
      kind: 'unavailable',
      diagnostic: 'no room',
    })
    expect(calls).toEqual([])
  })

  it('does not call a tenant registered when the keeper could not list it, and tries again when asked again', async () => {
    const { store, answers } = kept()
    const { registered, register } = registering(ok)
    const directory = openTenantDirectory({ store, register })
    answers.add = away
    expect(await directory.ensureRegistered(A)).toEqual(away)
    answers.add = undefined
    answers.keeps = false
    expect(await directory.ensureRegistered(A)).toEqual({
      kind: 'unavailable',
      diagnostic: 'the tenant directory did not list the tenant',
    })
    answers.keeps = true
    expect(await directory.ensureRegistered(A)).toEqual({ kind: 'ready', entry: entryOf(A) })
    expect(registered).toHaveLength(3)
  })

  it('stops at once when nothing is under way, and registers nothing after it stopped', async () => {
    const { registered, register } = registering(ok)
    const directory = openTenantDirectory({ store: kept().store, register })
    expect(await directory.close(monotonicClock.now() + 1000)).toEqual({ kind: 'settled' })
    expect(await directory.ensureRegistered(A)).toEqual(stopping)
    expect(registered).toEqual([])
  })

  it('waits for a registration under way when it stops, and does not call it registered', async () => {
    let finish: () => void = () => undefined
    const slow = registering(
      () => new Promise(resolve => (finish = () => resolve({ kind: 'registered' }))),
    )
    const { store, calls } = kept()
    const directory = openTenantDirectory({ store, register: slow.register })
    const pending = directory.ensureRegistered(A)
    const closed = directory.close(monotonicClock.now() + 5000)
    finish()
    expect(await closed).toEqual({ kind: 'settled' })
    expect(await pending).toEqual(stopping)
    expect(calls).toEqual([])
  })

  it('says how many registrations are still under way when the deadline comes first', async () => {
    const never = registering(() => new Promise(() => undefined))
    const directory = openTenantDirectory({ store: kept().store, register: never.register })
    void directory.ensureRegistered(A)
    void directory.ensureRegistered(B)
    expect(await directory.close(monotonicClock.now() + 30)).toEqual({
      kind: 'incomplete',
      detail: '2 tenant registration(s) still in flight',
    })
  })
})

describe('what a lookup answers before it looks, by the standing of the tenant', () => {
  const standing = (answer: Standing, asked: string[] = []) => ({
    standing: (tenant: string): Promise<Standing> => {
      asked.push(tenant)
      return Promise.resolve(answer)
    },
  })

  it('answers nothing for a tenant held here, so the lookup goes on', async () => {
    const asked: string[] = []
    expect(await unheld(standing('held', asked), A)).toBeUndefined()
    expect(asked).toEqual([A])
  })

  it('says a tenant nobody registered is unregistered', async () => {
    expect(await unheld(standing('absent'), A)).toEqual({ kind: 'unregistered' })
  })

  it('says the directory cannot be read when it does not know', async () => {
    expect(await unheld(standing('unknown'), A)).toEqual({
      kind: 'unavailable',
      diagnostic: DIRECTORY_UNREAD,
    })
  })
})
