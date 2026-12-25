import { expect, it } from 'vitest'
import type { FileChange, InstanceId, RelativePath } from '@omne-harness/workspace-contract'
import {
  createFileNews,
  type ChangeRecord,
  type ReadChanges,
  type StoredChanges,
} from '@omne-harness/workspace'
import { fakeAccess } from '@omne-harness/workspace/testing'
import { tenantCodec } from '@omne-harness/legal-identity'

const [A, B] = ['a', 'b'] as InstanceId[] as [InstanceId, InstanceId]
const CHANGE: FileChange = { files: ['x' as RelativePath], moved: [], by: null }
const nothingRecorded: ReadChanges = async () => ({
  kind: 'read',
  value: { changes: [], position: 0, latest: 0, forgotten: 0 },
})

const ALICE = fakeAccess(1).tenant
const alice = tenantCodec.encode(ALICE)
if (!alice.ok) throw new Error('fixture tenant')

/** A record of instance A that grows, answered a page at a time, and what one listener hears of it. */
function recording(page = 10) {
  const kept: ChangeRecord[] = []
  const state = { forgotten: 0, isReadable: true }
  const read: ReadChanges = async (_, after) => {
    const changes = kept
      .filter(({ position }) => position > (after ?? Infinity) && position > state.forgotten)
      .slice(0, page)
    const value: StoredChanges = {
      changes,
      position: changes.at(-1)?.position ?? kept.length,
      latest: kept.length,
      forgotten: state.forgotten,
    }
    return state.isReadable ? { kind: 'read', value } : { kind: 'unavailable' }
  }
  const news = createFileNews(read)
  const add = (path: string) => {
    const position = kept.length + 1
    kept.push({
      instance: A,
      position,
      tenant: alice.ok ? alice.value : '',
      id: `c${position}`,
      atMs: 1,
      expiresAtMs: 2,
      overwritten: null,
      leftover: null,
      by: { reference: 'r', name: 'agent' },
      files: [{ kind: 'removed', path: path as RelativePath, before: null }],
    })
  }
  const heard: (string | null)[] = []
  const listener = {
    changed: (change: FileChange | null) => void heard.push(change?.files.join() ?? null),
    closed: () => undefined,
  }
  const settled = () => new Promise(resolve => setTimeout(resolve, 5))
  return { news, add, heard, listener, settled, state }
}

it('tells of each recorded change once and in order, wherever it was recorded', async () => {
  const { news, add, heard, listener, settled } = recording(2)
  add('before anyone listened')
  news.subscribe(A, listener)
  await settled()
  expect(heard).toEqual([])
  for (const path of ['one', 'two', 'three']) add(path)
  news.recordedElsewhere()
  add('four')
  news.recorded(A)
  await settled()
  news.recordedElsewhere()
  news.recorded(B)
  await settled()
  expect(heard).toEqual(['one', 'two', 'three', 'four'])
})

it('says that something may have changed when it cannot tell what', async () => {
  const { news, add, heard, listener, settled, state } = recording()
  news.subscribe(A, listener)
  add('while it finds out where the record stands')
  news.recorded(A)
  await settled()
  expect(heard).toEqual([null, 'while it finds out where the record stands'])
  heard.length = 0
  state.isReadable = false
  add('unread')
  news.recorded(A)
  await settled()
  expect(heard).toEqual([null])
  state.isReadable = true
  add('forgotten')
  add('kept')
  state.forgotten = 3
  news.recordedElsewhere()
  await settled()
  expect(heard).toEqual([null, null, 'kept'])
})

it('names who did it with the tenant it was done for, and tells of both places of a move', async () => {
  const from = 'a' as RelativePath
  const path = 'b' as RelativePath
  const change: ChangeRecord = {
    instance: A,
    position: 1,
    tenant: alice.value,
    id: 'c',
    atMs: 1,
    expiresAtMs: 2,
    overwritten: null,
    leftover: null,
    by: { reference: 'r', name: 'agent' },
    files: [{ kind: 'moved', from, path }],
  }
  const news = createFileNews(async (_, after) => ({
    kind: 'read',
    value: {
      changes: after === 0 ? [change] : [],
      position: after === null ? 0 : 1,
      latest: after ?? 0,
      forgotten: 0,
    },
  }))
  const heard: unknown[] = []
  news.subscribe(A, { changed: told => void heard.push(told), closed: () => undefined })
  await new Promise(resolve => setTimeout(resolve, 5))
  news.recorded(A)
  await new Promise(resolve => setTimeout(resolve, 5))
  expect(heard).toEqual([
    {
      files: [from, path],
      moved: [{ from, to: path }],
      by: { tenant: ALICE, reference: 'r', name: 'agent' },
    },
  ])
})

it('tells each listener of the instance, with what is known of the change', () => {
  const news = createFileNews(nothingRecorded)
  const heard: unknown[] = []
  const listener = {
    changed: (change: FileChange | null) => void heard.push(change),
    closed: () => void heard.push('closed'),
  }
  const first = news.subscribe(A, listener)
  const second = news.subscribe(A, listener)
  news.tell({ instance: A, change: CHANGE })
  news.tell({ instance: B, change: null })
  expect(heard).toEqual([CHANGE, CHANGE])
  first()
  first()
  news.tell({ instance: A, change: null })
  expect(heard).toEqual([CHANGE, CHANGE, null])
  second()
  news.tell({ instance: A, change: null })
  expect(heard).toHaveLength(3)
})

it('goes on to the others when one listener fails or leaves while it is told', () => {
  const news = createFileNews(nothingRecorded)
  const heard: string[] = []
  const leave = news.subscribe(A, {
    changed() {
      leave()
      throw new Error('broken')
    },
    closed: () => void heard.push('never'),
  })
  news.subscribe(A, {
    changed: () => void heard.push('second'),
    closed: () => void heard.push('closed'),
  })
  news.tell({ instance: A, change: null })
  news.tell({ instance: A, change: null })
  expect(heard).toEqual(['second', 'second'])
  news.close()
  news.tell({ instance: A, change: null })
  expect(heard).toEqual(['second', 'second', 'closed'])
})
