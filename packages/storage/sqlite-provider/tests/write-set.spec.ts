// The write set of a tenant domain: operations are answered as they run, the set is committed at the gate.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { StorageReadings } from '@omne-harness/sql-contract'
import { tick, until } from './gate.ts'
import { readRows } from './group-support.ts'
import {
  buildReadMaterials,
  closeProviders,
  commitOf,
  readRequest,
  readyProvider,
} from './read-support.ts'
import {
  DOMAIN,
  command,
  commitRequest,
  identity,
  makeWorkspace,
  type Built,
  type Provider,
  type Workspace,
} from './support.ts'

const KEPT = { writeSetLingerMs: 60_000 }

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

const notes = (): unknown[] =>
  readRows(workspace, 'select note from t_ledger order by id').map(
    row => (row as { note: string }).note,
  )

const note = (key: string, facts: Readonly<Record<string, string>> = {}) =>
  commitRequest(built, {
    identity: identity({ operationKey: key }),
    commands: [command('ledger', { note: key, ...facts })],
  })

const counted = (provider: Provider): StorageReadings => provider.control.readings()

const commitsOf = (readings: StorageReadings) =>
  readings.commits
    .filter(item => item.domain === DOMAIN)
    .map(({ committed, operations }) => ({ committed, operations }))

describe('a write set stays open until the gate', () => {
  it('answers a commit at once and shows it to another connection only after the gate', async () => {
    const provider = await readyProvider(workspace, built, KEPT)
    await provider.control.sync()
    const answered = await provider.storage.commit(note('a'))
    expect(answered.kind).toBe('committed')
    expect(notes()).toEqual([])
    expect((await provider.control.sync()).kind).toBe('synced')
    expect(notes()).toEqual(['a'])
  })

  it('commits the operations between two gates once', async () => {
    const provider = await readyProvider(workspace, built, KEPT)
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

  it('commits the set before a read of the domain, so the reader sees what was answered', async () => {
    const provider = await readyProvider(workspace, built, KEPT)
    await provider.storage.commit(commitOf(built, 'a'))
    await provider.storage.commit(commitOf(built, 'b'))
    const read = await provider.storage.read(readRequest('rows', { limit: 10 }))
    expect(read).toMatchObject({ kind: 'read', output: { count: 2 } })
    expect(notes()).toHaveLength(2)
  })

  it('commits the set before a query answers', async () => {
    const provider = await readyProvider(workspace, built, KEPT)
    const request = note('a')
    await provider.storage.commit(request)
    expect((await provider.storage.query(request.identity)).kind).toBe('committed')
    expect(notes()).toEqual(['a'])
  })

  it('recalls an operation that is still in the open set', async () => {
    const provider = await readyProvider(workspace, built, KEPT)
    const request = note('a')
    const first = await provider.storage.commit(request)
    const again = await provider.storage.commit(request)
    expect([first.kind, again.kind]).toEqual(['committed', 'committed'])
    expect(again.kind === 'committed' && again.recalled).toBe(true)
    await provider.control.sync()
    expect(notes()).toEqual(['a'])
  })

  it('takes a refused operation back and keeps the rest of the set', async () => {
    const provider = await readyProvider(workspace, built, KEPT)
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
    const provider = await readyProvider(workspace, built, { writeSetLingerMs: 20 })
    await provider.control.sync()
    await provider.storage.commit(note('a'))
    await until(() => notes().length === 1)
    expect(commitsOf(counted(provider))[0]?.operations).toBeGreaterThan(0)
  })

  it('commits the set when the provider closes', async () => {
    const provider = await readyProvider(workspace, built, KEPT)
    await provider.storage.commit(note('a'))
    await provider.control.close({ initiator: 'disposal' })
    expect(notes()).toEqual(['a'])
  })

  it('commits every group at once when no write set is kept', async () => {
    const provider = await readyProvider(workspace, built, { writeSetLingerMs: 0 })
    await provider.storage.commit(note('a'))
    await tick()
    expect(notes()).toEqual(['a'])
  })
})
