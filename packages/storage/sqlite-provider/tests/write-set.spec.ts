// The write set of a tenant domain: operations are answered as they run, the set is committed at the gate.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CommitNotice, StorageReadings } from '@omne-harness/sql-contract'
import { noticesOf } from '../src/notices.ts'
import { gate, tick, until } from './gate.ts'
import { readRows } from './group-support.ts'
import {
  buildReadMaterials,
  closeProviders,
  readRequest,
  readyProvider,
  summary,
} from './read-support.ts'
import {
  TENANT_B,
  command,
  commitRequest,
  identity,
  leases,
  makeWorkspace,
  type Built,
  type Provider,
  type Workspace,
} from './support.ts'

const KEPT = { writeSetLingerMs: 60_000 }
// A write set stays open only for a domain that belongs to one owner.
const DOMAIN = 'session/tenant-a/one'
const commitOf = (built: Built, key: string) =>
  commitRequest(built, { identity: identity({ operationKey: key, transactionDomain: DOMAIN }) })

let workspace: Workspace
let built: Built

beforeEach(async () => {
  leases.admitted.length = 0
  workspace = await makeWorkspace()
  built = await buildReadMaterials(workspace, {})
})

afterEach(async () => {
  await closeProviders()
  await workspace.remove()
})

const notes = (): unknown[] =>
  readRows(workspace, 'select note from t_ledger order by id', DOMAIN).map(
    row => (row as { note: string }).note,
  )

const note = (key: string, facts: Readonly<Record<string, string>> = {}) =>
  commitRequest(built, {
    identity: identity({ operationKey: key, transactionDomain: DOMAIN }),
    commands: [command('ledger', { note: key, ...facts })],
  })

const counted = (provider: Provider): StorageReadings => provider.control.readings()

const commitsOf = (readings: StorageReadings) =>
  readings.commits
    .filter(item => item.domain === DOMAIN)
    .map(({ committed, operations }) => ({ committed, operations }))

describe('a write set stays open until the gate', () => {
  it('answers a commit at once and shows it to another connection only after the gate', async () => {
    const provider = await readyProvider(workspace, built, KEPT, 0, DOMAIN)
    await provider.control.sync()
    const answered = await provider.storage.commit(note('a'))
    expect(answered.kind).toBe('committed')
    expect(notes()).toEqual([])
    expect((await provider.control.sync()).kind).toBe('synced')
    expect(notes()).toEqual(['a'])
  })

  it('tells which participants wrote when it answers, and names nobody for one it had answered before', async () => {
    const provider = await readyProvider(workspace, built, KEPT, 0, DOMAIN)
    const seen: CommitNotice[] = []
    noticesOf(provider.storage)?.subscribe(notice => seen.push(notice))
    await provider.storage.commit(commitOf(built, 'a'))
    await provider.storage.commit(commitOf(built, 'a'))
    expect(seen).toMatchObject([{ writers: ['ledger'] }, {}])
    expect(seen[1]).not.toHaveProperty('writers')
  })

  it('commits the operations between two gates once', async () => {
    const provider = await readyProvider(workspace, built, KEPT, 0, DOMAIN)
    await provider.control.sync()
    const before = commitsOf(counted(provider))[0] ?? { committed: 0, operations: 0 }
    for (const key of ['a', 'b', 'c']) await provider.storage.commit(note(key))
    await provider.control.sync()
    const after = commitsOf(counted(provider))[0]
    expect(after).toEqual({
      committed: before.committed + 1,
      operations: (before.operations ?? 0) + 3,
    })
    const ledger = counted(provider).participants.find(item => item.participant === 'ledger')
    expect(ledger?.committed).toBe(before.committed + 1)
    expect(notes()).toEqual(['a', 'b', 'c'])
  })

  it('answers a read of the domain from the write connection: the reader sees what was answered and the set stays open', async () => {
    const provider = await readyProvider(workspace, built, KEPT, 0, DOMAIN)
    await provider.control.sync()
    const before = commitsOf(counted(provider))[0]?.committed ?? 0
    await provider.storage.commit(commitOf(built, 'a'))
    await provider.storage.commit(commitOf(built, 'b'))
    const read = await provider.storage.read(readRequest('rows', { limit: 10 }, DOMAIN))
    expect(read).toMatchObject({ kind: 'read', output: { count: 2 } })
    expect(notes()).toEqual([])
    expect(commitsOf(counted(provider))[0]?.committed).toBe(before)
    await provider.storage.commit(commitOf(built, 'c'))
    expect(await provider.storage.read(readRequest('rows', { limit: 10 }, DOMAIN))).toMatchObject({
      kind: 'read',
      output: { count: 3 },
    })
    await provider.control.sync()
    expect(notes()).toHaveLength(3)
    expect(commitsOf(counted(provider))[0]?.committed).toBe(before + 1)
  })

  it('tells a read whether all it sees is committed: not while the set is open, again once it passed the gate', async () => {
    const provider = await readyProvider(workspace, built, KEPT, 0, DOMAIN)
    await provider.control.sync()
    let turn = 0
    // The same read at the same version is answered from memory, so each turn asks its own.
    const seen = async () => {
      const read = await provider.storage.read(
        readRequest('committed', { turn: (turn += 1) }, DOMAIN),
      )
      return read.kind === 'read' ? read.output : read
    }
    expect(await seen()).toEqual({ committed: true })
    await provider.storage.commit(commitOf(built, 'a'))
    expect(await seen()).toEqual({ committed: false })
    await provider.control.sync()
    expect(await seen()).toEqual({ committed: true })
  })

  it('keeps reading the domain of one owner through its writer once the set is committed: no reader is started for it', async () => {
    const provider = await readyProvider(
      workspace,
      built,
      { ...KEPT, statementReadings: true },
      0,
      DOMAIN,
    )
    await provider.storage.commit(commitOf(built, 'a'))
    await provider.storage.read(readRequest('rows', { limit: 10 }, DOMAIN))
    await provider.control.sync()
    expect(await provider.storage.read(readRequest('rows', { limit: 9 }, DOMAIN))).toMatchObject({
      kind: 'read',
      output: { count: 1 },
    })
    await provider.control.close({ initiator: 'disposal' })
    expect(leases.admitted.filter(name => name.includes('/reader/'))).toHaveLength(0)
  })

  it('keeps the write set and its connection when a read through it fails or writes', async () => {
    const provider = await readyProvider(workspace, built, KEPT, 0, DOMAIN)
    await provider.control.sync()
    await provider.storage.commit(commitOf(built, 'a'))
    const kinds = []
    for (const handler of ['writer', 'fail', 'foreign', 'bigout'])
      kinds.push(summary(await provider.storage.read(readRequest(handler, { n: 5000 }, DOMAIN))))
    expect(kinds).toEqual([
      'unavailable/read_failed',
      'unavailable/read_failed',
      'unavailable/read_failed',
      'unavailable/read_limit',
    ])
    await provider.storage.commit(commitOf(built, 'b'))
    await provider.control.sync()
    expect(notes()).toHaveLength(2)
  })

  it('counts a read through the write connection as a read', async () => {
    const provider = await readyProvider(workspace, built, KEPT, 0, DOMAIN)
    await provider.storage.commit(commitOf(built, 'a'))
    await provider.storage.read(readRequest('rows', { limit: 10 }, DOMAIN))
    expect(counted(provider).reads).toEqual([
      { domain: DOMAIN, handler: 'rows', read: 1, unavailable: 0, cancelled: 0 },
    ])
  })

  it('commits the set before a query answers', async () => {
    const provider = await readyProvider(workspace, built, KEPT, 0, DOMAIN)
    const request = note('a')
    await provider.storage.commit(request)
    expect((await provider.storage.query(request.identity)).kind).toBe('committed')
    expect(notes()).toEqual(['a'])
  })

  it('recalls an operation that is still in the open set', async () => {
    const provider = await readyProvider(workspace, built, KEPT, 0, DOMAIN)
    const request = note('a')
    const first = await provider.storage.commit(request)
    const again = await provider.storage.commit(request)
    expect([first.kind, again.kind]).toEqual(['committed', 'committed'])
    expect(again.kind === 'committed' && again.recalled).toBe(true)
    await provider.control.sync()
    expect(notes()).toEqual(['a'])
  })

  it('takes a refused operation back and keeps the rest of the set', async () => {
    const provider = await readyProvider(workspace, built, KEPT, 0, DOMAIN)
    await provider.control.sync()
    const refused = note('b', { mode: 'conflict' })
    const kinds = [
      (await provider.storage.commit(note('a'))).kind,
      (await provider.storage.commit(refused)).kind,
      (await provider.storage.commit(note('c'))).kind,
    ]
    expect(kinds).toEqual(['committed', 'rolled_back', 'committed'])
    expect(notes()).toEqual([])
    await provider.control.sync()
    expect(notes()).toEqual(['a', 'c'])
    expect((await provider.storage.query(refused.identity)).kind).toBe('rolled_back')
  })

  it('commits a set that has been open as long as it may, with no gate asked', async () => {
    const provider = await readyProvider(workspace, built, { writeSetLingerMs: 20 }, 0, DOMAIN)
    await provider.control.sync()
    await provider.storage.commit(note('a'))
    await until(() => notes().length === 1)
    expect(commitsOf(counted(provider))[0]?.operations).toBeGreaterThan(0)
  })

  it('commits the set when the provider closes', async () => {
    const provider = await readyProvider(workspace, built, KEPT, 0, DOMAIN)
    await provider.storage.commit(note('a'))
    await provider.control.close({ initiator: 'disposal' })
    expect(notes()).toEqual(['a'])
  })

  it('answers a gate that meets the close of the provider as synced: the leaving writer committed the set first', async () => {
    const provider = await readyProvider(workspace, built, KEPT, 0, DOMAIN)
    await provider.storage.commit(note('a'))
    const synced = provider.control.sync()
    const closed = provider.control.close({ initiator: 'assembly' })
    expect(await synced).toEqual({ kind: 'synced' })
    expect(await closed).toEqual({ kind: 'closed' })
    expect(notes()).toEqual(['a'])
  })

  it('says the set was lost when the leaving writer went without a word of it', async () => {
    const provider = await readyProvider(workspace, built, KEPT, 0, DOMAIN)
    await provider.storage.commit(note('a'))
    const dying = gate(workspace.root)
    const crashed = provider.storage.read(readRequest('heldcrash', { gate: dying.path }, DOMAIN))
    await dying.entered()
    const synced = provider.control.sync()
    const closed = provider.control.close({ initiator: 'assembly' })
    closed.catch(() => undefined)
    await tick()
    dying.open()
    expect(summary(await crashed)).toMatch(/^unavailable\//)
    expect(await synced).toEqual({ kind: 'unknown', diagnostic: 'write_set_lost' })
    await expect(closed).rejects.toThrow('write_set_lost')
    expect(notes()).toEqual([])
  })

  it('commits every group at once when no write set is kept', async () => {
    const provider = await readyProvider(workspace, built, { writeSetLingerMs: 0 }, 0, DOMAIN)
    await provider.storage.commit(note('a'))
    await tick()
    expect(notes()).toEqual(['a'])
  })
})

describe('reads of a domain that keeps a write set are kept between its writes', () => {
  const rows = () => readRequest('rows', { limit: 10 }, DOMAIN)
  const readsOf = (provider: Provider) =>
    counted(provider).reads.find(item => item.handler === 'rows')

  it('answers the same read again without a read of the store until a commit writes what it read', async () => {
    const provider = await readyProvider(workspace, built, KEPT, 0, DOMAIN)
    await provider.storage.commit(commitOf(built, 'a'))
    const first = await provider.storage.read(rows())
    const again = await provider.storage.read(rows())
    expect([first, again]).toMatchObject([
      { kind: 'read', output: { count: 1 } },
      { kind: 'read', output: { count: 1 } },
    ])
    expect(again).not.toHaveProperty('kept')
    expect(readsOf(provider)).toMatchObject({ read: 1, kept: 1 })
    await provider.storage.commit(commitOf(built, 'b'))
    expect(await provider.storage.read(rows())).toMatchObject({ output: { count: 2 } })
    expect(readsOf(provider)).toMatchObject({ read: 2, kept: 1 })
  })

  it('keeps the answer over a gate and over a commit that is recalled', async () => {
    const provider = await readyProvider(workspace, built, KEPT, 0, DOMAIN)
    await provider.storage.commit(commitOf(built, 'a'))
    await provider.storage.read(rows())
    await provider.control.sync()
    await provider.storage.commit(commitOf(built, 'a'))
    expect(await provider.storage.read(rows())).toMatchObject({ output: { count: 1 } })
    expect(readsOf(provider)).toMatchObject({ read: 1, kept: 1 })
  })

  it('does not answer another scope from what it keeps', async () => {
    const provider = await readyProvider(workspace, built, KEPT, 0, DOMAIN)
    await provider.storage.commit(commitOf(built, 'a'))
    await provider.storage.read(rows())
    const other = { ...rows(), domain: { scope: TENANT_B, transactionDomain: DOMAIN } }
    expect(summary(await provider.storage.read(other))).toBe('unavailable/domain_unavailable')
  })

  it('reads the store every time where no write set is kept', async () => {
    const provider = await readyProvider(workspace, built, { writeSetLingerMs: 0 }, 0, DOMAIN)
    await provider.storage.commit(commitOf(built, 'a'))
    await provider.storage.read(rows())
    await provider.storage.read(rows())
    expect(readsOf(provider)).toEqual({
      domain: DOMAIN,
      handler: 'rows',
      read: 2,
      unavailable: 0,
      cancelled: 0,
    })
  })
})
