// A writer that nobody used for a while leaves: its thread and its lock are given back, and the next use opens it again.
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { domainFileOf } from '../src/domain-file.ts'
import type { OwnerDomains } from '../src/provider.ts'
import { advance, chance, until } from './gate.ts'
import {
  buildReadMaterials,
  closeProviders,
  readRequest,
  readyProvider,
  summary,
} from './read-support.ts'
import {
  command,
  commitRequest,
  identity,
  makeWorkspace,
  type Built,
  type Workspace,
} from './support.ts'

const IDLE_MS = 200
const HELD = { exclusiveOwnerDomains: true, writerIdleMs: IDLE_MS }
const OWNED = 'session/tenant-a/one'

let workspace: Workspace
let built: Built

beforeEach(async () => {
  workspace = await makeWorkspace()
  built = await buildReadMaterials(workspace, {})
})

afterEach(async () => {
  await closeProviders()
  await workspace.remove()
})

function lockedToOthers(domain: string): boolean {
  const other = new DatabaseSync(domainFileOf(workspace.storageRoot, domain), {
    timeout: 0,
    readOnly: true,
  })
  try {
    other.prepare('select count(*) from sqlite_master').get()
    return false
  } catch (error) {
    if (((error as { errcode?: number }).errcode ?? 0) % 256 === 5) return true
    throw error
  } finally {
    other.close()
  }
}

const note = (key: string, domain: string) =>
  commitRequest(built, {
    identity: identity({ operationKey: key, transactionDomain: domain }),
    commands: [command('ledger', { note: key })],
  })

const ownedOf = (provider: object): OwnerDomains => (provider as { owned: OwnerDomains }).owned
const rows = (domain: string) => readRequest('rows', { limit: 5 }, domain)

describe('a writer that was not used for the idle time', () => {
  it('leaves at the idle time and gives its lock back; the next use opens it again with what was written', async () => {
    const provider = await readyProvider(workspace, built, HELD, 0, OWNED)
    const owned = ownedOf(provider)
    expect((await provider.storage.commit(note('a', OWNED))).kind).toBe('committed')
    expect(owned.opens(OWNED)).toBe(1)
    advance(IDLE_MS - 1)
    await chance()
    expect(owned.locked(OWNED)).toBe(true)
    advance(1)
    await until(() => !owned.locked(OWNED))
    await until(() => !lockedToOthers(OWNED))

    expect((await provider.storage.commit(note('b', OWNED))).kind).toBe('committed')
    expect(owned.opens(OWNED)).toBe(2)
    expect(lockedToOthers(OWNED)).toBe(true)
    expect(await provider.storage.read(rows(OWNED))).toMatchObject({
      kind: 'read',
      output: { count: 2 },
    })
  })

  it('tells a listener instead of leaving, with the scope of the domain, and leaves when told to rest', async () => {
    const provider = await readyProvider(workspace, built, HELD, 0, OWNED)
    const owned = ownedOf(provider)
    const told: string[] = []
    owned.idle((domain, scope) => told.push(`${domain} ${scope.kind}`))
    expect((await provider.storage.commit(note('a', OWNED))).kind).toBe('committed')
    advance(IDLE_MS)
    await until(() => told.length === 1)
    await chance()
    expect([told, owned.locked(OWNED)]).toEqual([[`${OWNED} tenant`], true])
    expect(await owned.rest(OWNED)).toBe(true)
    expect(owned.locked(OWNED)).toBe(false)
  })

  it('answers a read as unavailable while another process holds the file, and reads again once it let go', async () => {
    const provider = await readyProvider(workspace, built, { ...HELD, lockWaitMs: 100 }, 0, OWNED)
    const owned = ownedOf(provider)
    expect((await provider.storage.commit(note('a', OWNED))).kind).toBe('committed')
    advance(IDLE_MS)
    await until(() => !owned.locked(OWNED))
    await until(() => !lockedToOthers(OWNED))
    const other = new DatabaseSync(domainFileOf(workspace.storageRoot, OWNED))
    other.exec('pragma locking_mode = EXCLUSIVE')
    other.prepare('select count(*) from sqlite_master').get()
    try {
      expect(summary(await provider.storage.read(rows(OWNED)))).toBe(
        'unavailable/domain_unavailable',
      )
    } finally {
      other.close()
    }
    expect(await provider.storage.read(rows(OWNED))).toMatchObject({
      kind: 'read',
      output: { count: 1 },
    })
  })

  it('stays while commits keep coming, each sooner than the idle time', async () => {
    const provider = await readyProvider(workspace, built, HELD, 0, OWNED)
    const owned = ownedOf(provider)
    for (let index = 0; index < 6; index += 1) {
      expect((await provider.storage.commit(note(`n-${String(index)}`, OWNED))).kind).toBe(
        'committed',
      )
      advance(IDLE_MS - 1)
      await chance()
    }
    expect(owned.opens(OWNED)).toBe(1)
    expect(owned.locked(OWNED)).toBe(true)
  })

  it('stays while reads keep coming through it, and cuts none of them', async () => {
    const provider = await readyProvider(workspace, built, HELD, 0, OWNED)
    const owned = ownedOf(provider)
    const kinds: string[] = []
    for (let index = 0; index < 6; index += 1) {
      kinds.push((await provider.storage.read(rows(OWNED))).kind)
      advance(IDLE_MS - 1)
      await chance()
    }
    expect(kinds).toEqual(Array.from({ length: 6 }, () => 'read'))
    expect(owned.opens(OWNED)).toBe(1)
  })

  it('stays, whatever the time, in a provider that was given no idle time', async () => {
    const provider = await readyProvider(
      workspace,
      built,
      { exclusiveOwnerDomains: true },
      0,
      OWNED,
    )
    const owned = ownedOf(provider)
    expect((await provider.storage.commit(note('a', OWNED))).kind).toBe('committed')
    advance(IDLE_MS * 1000)
    await chance()
    expect(owned.locked(OWNED)).toBe(true)
    expect(owned.opens(OWNED)).toBe(1)
  })

  it('does not leave while its write set is open, and leaves once the set was committed', async () => {
    const provider = await readyProvider(
      workspace,
      built,
      { ...HELD, writeSetLingerMs: 600_000 },
      0,
      OWNED,
    )
    const owned = ownedOf(provider)
    expect((await provider.storage.commit(note('kept', OWNED))).kind).toBe('committed')
    for (let turn = 0; turn < 4; turn += 1) {
      advance(IDLE_MS)
      await chance()
    }
    expect(owned.locked(OWNED)).toBe(true)
    expect(owned.opens(OWNED)).toBe(1)
    expect((await provider.control.sync()).kind).toBe('synced')
    advance(IDLE_MS)
    await until(() => !owned.locked(OWNED))
    expect(await provider.storage.read(rows(OWNED))).toMatchObject({
      kind: 'read',
      output: { count: 1 },
    })
    expect(owned.opens(OWNED)).toBe(2)
  })

  it('leaves at the idle time when it was opened and then never used', async () => {
    const provider = await readyProvider(workspace, built, HELD, 0, OWNED)
    const owned = ownedOf(provider)
    advance(IDLE_MS)
    await until(() => !owned.locked(OWNED))
    expect((await owned.open(OWNED)).kind).toBe('ready')
    expect(owned.opens(OWNED)).toBe(2)
    advance(IDLE_MS - 1)
    await chance()
    expect(owned.locked(OWNED)).toBe(true)
    advance(1)
    await until(() => !owned.locked(OWNED))
  })

  it('stays, whatever the time, on a domain that several owners share', async () => {
    const SHARED = 'tenant/tenant-a'
    const provider = await readyProvider(workspace, built, HELD, 0, SHARED)
    const owned = ownedOf(provider)
    expect((await provider.storage.commit(note('a', SHARED))).kind).toBe('committed')
    advance(IDLE_MS * 1000)
    await chance()
    expect(owned.opens(SHARED)).toBe(1)
    expect((await provider.storage.commit(note('b', SHARED))).kind).toBe('committed')
    expect(owned.opens(SHARED)).toBe(1)
  })

  it('leaves at the idle time on the domain of one owner that is not opened under the lock', async () => {
    const provider = await readyProvider(workspace, built, { writerIdleMs: IDLE_MS }, 0, OWNED)
    const owned = ownedOf(provider)
    expect((await provider.storage.commit(note('a', OWNED))).kind).toBe('committed')
    advance(IDLE_MS)
    await chance()
    expect((await provider.storage.commit(note('b', OWNED))).kind).toBe('committed')
    expect(owned.opens(OWNED)).toBe(2)
  })

  it('refuses an idle time that is not a whole number of milliseconds, zero or more', async () => {
    for (const writerIdleMs of [-1, 1.5, '30'])
      await expect(
        readyProvider(workspace, built, { writerIdleMs } as never, 0, OWNED),
      ).rejects.toThrow('writerIdleMs')
  })
})
