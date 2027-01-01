// The domain of one owner, opened under the exclusive lock: nothing else reads or writes its file.
import { statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { domainFileOf } from '../src/domain-file.ts'
import type { OwnerDomains } from '../src/provider.ts'
import { chance, gate } from './gate.ts'
import { buildReadMaterials, closeProviders, readRequest, readyProvider } from './read-support.ts'
import {
  command,
  commitRequest,
  identity,
  kindOf,
  makeWorkspace,
  registration,
  type Built,
  type Workspace,
} from './support.ts'

const HELD = { writeSetLingerMs: 60_000, exclusiveOwnerDomains: true }
const OWNED = 'session/tenant-a/one'
const SHARED = 'tenant/tenant-a'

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

/** What another connection to the file of the domain sees: its tables, or that the file is locked. */
function probe(domain: string): 'open' | 'locked' {
  const other = new DatabaseSync(domainFileOf(workspace.storageRoot, domain), {
    timeout: 0,
    readOnly: true,
  })
  try {
    other.prepare('select count(*) from sqlite_master').get()
    return 'open'
  } catch (error) {
    if (((error as { errcode?: number }).errcode ?? 0) % 256 === 5) return 'locked'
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

describe('the domain of one owner under the exclusive lock', () => {
  it('is locked to every other connection while its writer is open', async () => {
    await readyProvider(workspace, built, HELD, 0, OWNED)
    expect(probe(OWNED)).toBe('locked')
  })

  it('stays open to other connections when the assembly did not ask for the lock', async () => {
    await readyProvider(workspace, built, { writeSetLingerMs: 60_000 }, 0, OWNED)
    expect(probe(OWNED)).toBe('open')
  })

  it('leaves a domain that others read open to them', async () => {
    await readyProvider(workspace, built, HELD, 0, SHARED)
    expect(probe(SHARED)).toBe('open')
  })

  it('names the file its lock is on, and no file for a domain it opened without the lock', async () => {
    const held = await readyProvider(workspace, built, HELD, 0, OWNED)
    const stats = statSync(domainFileOf(workspace.storageRoot, OWNED))
    const owned = (held as typeof held & { owned: OwnerDomains }).owned
    expect(owned.fileOf(OWNED)).toEqual({ dev: Number(stats.dev), ino: Number(stats.ino) })
    expect(await owned.release(OWNED)).toBe(true)
    expect(owned.fileOf(OWNED)).toBeUndefined()
    expect((await held.storage.commit(note('again', OWNED))).kind).toBe('committed')
    expect(owned.fileOf(OWNED)).toEqual({ dev: Number(stats.dev), ino: Number(stats.ino) })
    await closeProviders()
    const open = await readyProvider(workspace, built, { writeSetLingerMs: 60_000 }, 0, OWNED)
    expect((await open.storage.commit(note('a', OWNED))).kind).toBe('committed')
    expect((open as typeof open & { owned: OwnerDomains }).owned.fileOf(OWNED)).toBeUndefined()
  })

  it('answers its commits and reads through the one connection that holds the lock', async () => {
    const provider = await readyProvider(workspace, built, HELD, 0, OWNED)
    expect((await provider.storage.commit(note('a', OWNED))).kind).toBe('committed')
    expect((await provider.control.sync()).kind).toBe('synced')
    const read = await provider.storage.read(readRequest('rows', { limit: 5 }, OWNED))
    expect(read.kind).toBe('read')
    expect(probe(OWNED)).toBe('locked')
  })

  it('opens its connection again for a read after it was closed, and holds the lock again', async () => {
    const provider = await readyProvider(workspace, built, HELD, 0, OWNED)
    const { owned } = provider as typeof provider & { owned: OwnerDomains }
    expect(await owned.release(OWNED)).toBe(true)
    expect(owned.locked(OWNED)).toBe(false)
    expect(probe(OWNED)).toBe('open')
    const read = await provider.storage.read(readRequest('rows', { limit: 5 }, OWNED))
    expect(read.kind).toBe('read')
    expect(owned.locked(OWNED)).toBe(true)
    expect(probe(OWNED)).toBe('locked')
  })

  it('gives a domain back only when nothing is using it, and has nothing to give back for one it does not have open', async () => {
    const provider = await readyProvider(workspace, built, HELD, 0, OWNED)
    const { owned } = provider as typeof provider & { owned: OwnerDomains }
    expect(await owned.release('session/tenant-a/never-opened')).toBe(true)
    const held = gate(workspace.root)
    const reading = provider.storage.read(readRequest('held', { gate: held.path }, OWNED))
    await held.entered()
    expect(await owned.release(OWNED)).toBe(false)
    expect(owned.locked(OWNED)).toBe(true)
    held.open()
    expect((await reading).kind).toBe('read')
    expect(await owned.release(OWNED)).toBe(true)
    expect(await owned.release(OWNED)).toBe(true)
    expect(probe(OWNED)).toBe('open')
  })

  it('is not given back while a registration of it still waits for its turn', async () => {
    const one = { ...HELD, controlQueuePerDomain: 1, controlQueueGlobal: 1 }
    const provider = await readyProvider(workspace, built, one, 0, OWNED)
    const { owned } = provider as typeof provider & { owned: OwnerDomains }
    const registered = async (transactionDomain: string) =>
      kindOf(await provider.storage.registerCombination(registration(built, { transactionDomain })))
    expect(await registered(SHARED)).toBe('registered')
    const at = gate(workspace.root)
    const slow = commitRequest(built, {
      identity: identity({ operationKey: 'slow', transactionDomain: SHARED }),
      commands: [command('ledger', { mode: 'hold', gate: at.path, note: 'slow' })],
    })
    const writing = provider.storage.commit(slow)
    await at.entered()
    const before = registered(SHARED)
    await chance()
    const waiting = registered(OWNED)
    await chance()
    expect(await owned.release(OWNED)).toBe(false)
    at.open()
    expect((await writing).kind).toBe('committed')
    expect(await Promise.all([before, waiting])).toEqual(['registered', 'registered'])
    expect(await owned.release(OWNED)).toBe(true)
  })

  it('lets the lock go when the provider closes', async () => {
    await readyProvider(workspace, built, HELD, 0, OWNED)
    await closeProviders()
    expect(probe(OWNED)).toBe('open')
  })
})
