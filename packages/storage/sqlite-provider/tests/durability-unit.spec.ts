import type { StorageScope } from '@omne-harness/sql-contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Durability, syncLogWith } from '../src/durability.ts'

const TENANT_A: StorageScope = { kind: 'tenant', tenant: 'a' }
const TENANT_B: StorageScope = { kind: 'tenant', tenant: 'b' }
const SYSTEM: StorageScope = { kind: 'system' }

type Held = { promise: Promise<void>; resolve(): void }

function held(): Held {
  let resolve = (): void => undefined
  const promise = new Promise<void>(done => (resolve = done))
  return { promise, resolve }
}

function ledger(answerWaitMs = 1000) {
  const synced: string[] = []
  const quarantined: string[] = []
  const state = { failing: false, hold: null as Held | null, lost: null as string | null }
  const settled: string[] = []
  const durability = new Durability({
    fileOf: domain => `/data/${domain}.sqlite`,
    answerWaitMs,
    quarantine: domain => void quarantined.push(domain),
    settle: domain => {
      settled.push(domain)
      return Promise.resolve(state.lost)
    },
    syncLog: async file => {
      synced.push(file)
      if (state.hold !== null) await state.hold.promise
      if (state.failing) throw new Error('EIO')
    },
  })
  const answered = (domain: string): void => durability.sent(domain, Promise.resolve())
  return { durability, synced, quarantined, state, answered, settled }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('the sync of a log', () => {
  const opened = () => {
    const calls: string[] = []
    const log = {
      datasync: async (): Promise<void> => void calls.push('datasync'),
      close: async (): Promise<void> => void calls.push('close'),
    }
    return { calls, log }
  }

  it('opens the log beside the database, syncs its data and closes it', async () => {
    const { calls, log } = opened()
    const paths: string[] = []
    const sync = syncLogWith(async path => {
      paths.push(path)
      return log
    })
    await sync('/data/t.sqlite')
    expect(paths).toEqual(['/data/t.sqlite-wal'])
    expect(calls).toEqual(['datasync', 'close'])
  })

  it('has nothing to sync when the log is not there', async () => {
    const sync = syncLogWith(() =>
      Promise.reject(Object.assign(new Error('gone'), { code: 'ENOENT' })),
    )
    await expect(sync('/data/t.sqlite')).resolves.toBeUndefined()
  })

  it('fails when the log cannot be opened for another reason, also one that is no object', async () => {
    const denied = Object.assign(new Error('denied'), { code: 'EACCES' })
    await expect(syncLogWith(() => Promise.reject(denied))('/data/t.sqlite')).rejects.toBe(denied)
    await expect(syncLogWith(() => Promise.reject(null))('/data/t.sqlite')).rejects.toBeNull()
  })

  it('fails when the sync fails, and still closes the log', async () => {
    const { calls, log } = opened()
    const broken = new Error('EIO')
    const sync = syncLogWith(async () => ({
      ...log,
      datasync: () => Promise.reject(broken),
    }))
    await expect(sync('/data/t.sqlite')).rejects.toBe(broken)
    expect(calls).toEqual(['close'])
  })
})

describe('the ledger of what is on disk', () => {
  it('syncs a domain whose scope it does not know yet for the sync of any tenant', async () => {
    const { durability, synced, answered } = ledger()
    answered('unknown')
    expect(await durability.sync('a')).toEqual({ kind: 'synced' })
    expect(synced).toEqual(['/data/unknown.sqlite'])
  })

  it('leaves the domain of another tenant and a system domain alone', async () => {
    const { durability, synced, answered } = ledger()
    durability.scoped('other', TENANT_B)
    durability.scoped('shared', SYSTEM)
    answered('other')
    answered('shared')
    expect(await durability.sync('a')).toEqual({ kind: 'synced' })
    expect(synced).toEqual([])
    expect(await durability.sync()).toEqual({ kind: 'synced' })
    expect(synced).toEqual(['/data/other.sqlite'])
  })

  it('does not wait for a write of another tenant that is not answered yet', async () => {
    const { durability, synced } = ledger()
    durability.scoped('other', TENANT_B)
    durability.sent('other', held().promise)
    expect(await durability.sync('a')).toEqual({ kind: 'synced' })
    expect(synced).toEqual([])
  })

  it('does not sync a domain that turns out to be of another tenant while it waited for an answer', async () => {
    const { durability, synced } = ledger()
    const answer = held()
    durability.sent('late', answer.promise)
    const asked = durability.sync('a')
    durability.scoped('late', TENANT_B)
    answer.resolve()
    expect(await asked).toEqual({ kind: 'synced' })
    expect(synced).toEqual([])
  })

  it('does not count a write as covered by a sync that began before the write was answered', async () => {
    const { durability, synced, answered } = ledger()
    durability.scoped('t', TENANT_A)
    answered('t')
    const first = durability.sync()
    const late = held()
    durability.sent('t', late.promise)
    expect(await first).toEqual({ kind: 'synced' })
    expect(synced).toHaveLength(1)
    late.resolve()
    expect(await durability.sync()).toEqual({ kind: 'synced' })
    expect(synced).toHaveLength(2)
  })

  it('names the reason a domain is broken, and none for a domain that is not or that it never saw', async () => {
    const { durability, state, answered, quarantined } = ledger()
    durability.scoped('t', TENANT_A)
    expect(durability.brokenOf('t')).toBeNull()
    expect(durability.brokenOf('never')).toBeNull()
    answered('t')
    state.failing = true
    expect(await durability.sync()).toEqual({ kind: 'unknown', diagnostic: 'sync_failed' })
    expect(durability.brokenOf('t')).toBe('sync_failed')
    expect(quarantined).toEqual(['t'])
    state.failing = false
    expect(await durability.sync()).toEqual({ kind: 'unknown', diagnostic: 'sync_failed' })
  })

  it('counts the domains it synced or failed to sync, in the order of their names', async () => {
    const { durability, state, answered } = ledger()
    for (const domain of ['c', 'a', 'b', 'idle']) durability.scoped(domain, TENANT_A)
    answered('c')
    await durability.sync()
    answered('a')
    answered('c')
    await durability.sync()
    answered('b')
    state.failing = true
    await durability.sync()
    expect(durability.counts()).toEqual([
      { domain: 'a', synced: 1, failed: 0 },
      { domain: 'b', synced: 0, failed: 1 },
      { domain: 'c', synced: 2, failed: 0 },
    ])
  })

  it('leaves no timer behind once the writes it waited for are answered', async () => {
    vi.useFakeTimers()
    const { durability } = ledger()
    durability.scoped('t', TENANT_A)
    const answer = held()
    durability.sent('t', answer.promise)
    const asked = durability.sync()
    await vi.advanceTimersByTimeAsync(1)
    expect(vi.getTimerCount()).toBe(1)
    answer.resolve()
    expect(await asked).toEqual({ kind: 'synced' })
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('the write set at the gate', () => {
  it('has the write set of the domain committed before the log is synced', async () => {
    const { durability, synced, settled, answered } = ledger()
    durability.scoped('t', TENANT_A)
    answered('t')
    expect(await durability.sync()).toEqual({ kind: 'synced' })
    expect(settled).toEqual(['t'])
    expect(synced).toEqual(['/data/t.sqlite'])
  })

  it('never answers synced again once a write set of the domain was lost, and does not sync its log', async () => {
    const { durability, synced, state, answered } = ledger()
    durability.scoped('t', TENANT_A)
    answered('t')
    state.lost = 'write_set_lost'
    expect(await durability.sync()).toEqual({ kind: 'unknown', diagnostic: 'write_set_lost' })
    expect(synced).toEqual([])
    state.lost = null
    answered('t')
    expect(await durability.sync()).toEqual({ kind: 'unknown', diagnostic: 'write_set_lost' })
    expect(durability.brokenOf('t')).toBe('write_set_lost')
  })

  it('takes the loss of a write set told from outside the gate', async () => {
    const { durability, answered } = ledger()
    durability.scoped('t', TENANT_A)
    durability.broke('t', 'write_set_lost')
    answered('t')
    expect(await durability.sync()).toEqual({ kind: 'unknown', diagnostic: 'write_set_lost' })
  })
})
