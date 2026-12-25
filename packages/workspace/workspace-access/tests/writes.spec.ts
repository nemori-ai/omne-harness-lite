import { createHash } from 'node:crypto'
import type { FileChange } from '@omne-harness/workspace-contract'
import { describe, expect, it } from 'vitest'
import { OTHER, TENANT, tenantOf, world } from './fixtures/world.ts'

const INSTANCE = 'wsi_00000000000000000000000001'
const AT = { workspace: 'wsp_00000000000000000000000001', instance: INSTANCE }
const CART = { ...AT, path: 'src/cart.ts' }
const sha = (value: string) => `sha256:${createHash('sha256').update(value).digest('hex')}`
const base64 = (value: string) => Buffer.from(value).toString('base64')
const whole = (value: string) => ({ kind: 'whole', bytes: base64(value) })
const PUT = { kind: 'put', content: whole('new'), over: sha('old') }

let names = 0
const operation = (atMs = 1) => ({ id: `w-${++names}`, atMs })
const part = (index: number, value: string) => ({
  of: 'content',
  index,
  version: sha(value),
  bytes: base64(value),
})

async function shop() {
  const w = world()
  w.things.put('/shop', {})
  await w.call('register', { operation: 'op-1', address: '/shop' })
  return w
}

describe('writing a file', () => {
  it.each([
    [PUT, { kind: 'put', over: sha('old') }],
    [
      { ...PUT, over: null },
      { kind: 'put', over: 'absent' },
    ],
    [{ kind: 'make-directory' }, { kind: 'make-directory' }],
    [
      { kind: 'move', to: 'b.ts', seen: { kind: 'directory', modifiedMs: 7 } },
      { kind: 'move', to: 'b.ts', seen: { kind: 'directory', modifiedMs: 7 } },
    ],
    [
      { kind: 'remove', seen: { kind: 'file', version: sha('old') } },
      { kind: 'remove', seen: { kind: 'file', version: sha('old') } },
    ],
  ])('hands on %j', async (write, asked) => {
    const w = await shop()
    await w.call('write-file', { ...CART, operation: operation(), write })
    const place = {
      tenant: tenantOf(TENANT),
      root: '/shop',
      rootIdentity: '1:1',
      path: 'src/cart.ts',
    }
    expect(w.read.asked.filter(([name]) => name === 'write')).toMatchObject([
      ['write', place, asked],
    ])
  })

  it.each([
    [
      { kind: 'written', version: sha('new'), overwritten: 'aside', leftover: 'left' },
      {
        outcome: 'succeeded',
        body: { version: sha('new'), overwritten: 'aside', leftover: 'left' },
      },
    ],
    [
      { kind: 'conflict', path: 'src/cart.ts', present: null, overwritten: 'aside' },
      { outcome: 'conflict', body: { path: 'src/cart.ts', present: null, overwritten: 'aside' } },
    ],
    [
      { kind: 'full', room: { what: 'overwritten', freesAtMs: 7 } },
      { outcome: 'limited', body: { what: 'overwritten', freesAtMs: 7 } },
    ],
    [
      { kind: 'full', room: { what: 'too-large-to-keep', mostBytes: 7 } },
      { outcome: 'limited', body: { what: 'too-large-to-keep', mostBytes: 7 } },
    ],
    [
      { kind: 'full', room: { what: 'disk' } },
      { outcome: 'limited', body: { what: 'disk' } },
    ],
    [
      { kind: 'refused', reason: 'cannot-check-content' },
      { outcome: 'invalid', body: { reason: 'cannot-check-content' } },
    ],
    [{ kind: 'absent' }, { outcome: 'not-found', body: { what: 'path' } }],
    [
      { kind: 'replaced' },
      { outcome: 'not-found', body: { what: 'instance', reason: 'replaced' } },
    ],
    [{ kind: 'unknown' }, { outcome: 'unknown' }],
    [{ kind: 'unavailable', diagnostic: '/shop' }, { outcome: 'basis-unavailable' }],
  ])('answers %j as %j', async (written, outcome) => {
    const w = await shop()
    w.edits.written = written as never
    expect(await w.call('write-file', { ...CART, operation: operation(), write: PUT })).toEqual(
      outcome,
    )
  })

  it('says that it was the person of the tenant it was written for', async () => {
    const w = await shop()
    const heard: (FileChange | null)[] = []
    w.news.subscribe(INSTANCE as never, {
      changed: change => void heard.push(change),
      closed: () => undefined,
    })
    await w.call('write-file', { ...CART, operation: operation(), write: PUT })
    expect(heard).toMatchObject([{ files: ['src/cart.ts'], by: { reference: 'person' } }])
  })

  it('refuses a text that is no version before anything is asked', async () => {
    const w = await shop()
    const refused = { outcome: 'invalid', body: { reason: 'bad-request' } }
    const parts = { kind: 'parts', count: 1, version: 'x' }
    for (const write of [
      { ...PUT, over: 'x' },
      { ...PUT, content: parts },
      { kind: 'move', to: 'b', seen: { kind: 'file', version: 'x' } },
      { kind: 'remove', seen: { kind: 'file', version: 'x' } },
    ])
      expect(await w.call('write-file', { ...CART, operation: operation(), write })).toEqual(
        refused,
      )
    const merge = { base: whole('a'), left: parts, right: whole('c') }
    expect(await w.call('merge-files', { ...AT, operation: operation(), ...merge })).toEqual(
      refused,
    )
    const bad = { ...part(0, 'a'), version: 'x' }
    expect(await w.call('send-file-part', { ...AT, operation: operation(), ...bad })).toEqual(
      refused,
    )
    expect(w.read.asked).toEqual([])
  })
})

describe('what became of a write', () => {
  it('is what it answered, and one that never came is not taken later', async () => {
    const w = await shop()
    w.edits.written = { kind: 'unavailable', diagnostic: '/shop' }
    const [made, late] = [operation(), operation()]
    await w.call('write-file', { ...CART, operation: made, write: PUT })
    expect(await w.call('query-write-file', { ...AT, operation: made })).toEqual({
      outcome: 'succeeded',
      body: { kind: 'ended', end: { kind: 'unavailable' } },
    })
    expect(await w.call('query-write-file', { ...AT, operation: late })).toEqual({
      outcome: 'succeeded',
      body: { kind: 'never-seen' },
    })
    expect(await w.call('write-file', { ...CART, operation: late, write: PUT })).toEqual({
      outcome: 'not-committed',
      body: { why: 'asked-before' },
    })
    expect(w.read.asked.filter(([name]) => name === 'write')).toHaveLength(1)
  })

  it('cannot be told of one older than what is known here', async () => {
    const w = await shop()
    const old = operation(0)
    expect(await w.call('query-write-file', { ...AT, operation: old })).toEqual({
      outcome: 'succeeded',
      body: { kind: 'forgotten', afterMs: 0 },
    })
    expect(await w.call('write-file', { ...CART, operation: old, write: PUT })).toEqual({
      outcome: 'not-committed',
      body: { why: 'forgotten', afterMs: 0 },
    })
  })
})

it('a write under a name given later than it is here is not made, and is told how late it is', async () => {
  const w = await shop()
  const early = operation(11)
  expect(await w.call('write-file', { ...CART, operation: early, write: PUT })).toEqual({
    outcome: 'not-committed',
    body: { why: 'ahead', nowMs: 10 },
  })
  expect(w.read.asked).toEqual([])
})

describe('sending parts', () => {
  it('answers which are held, which are missing, and that there is no room', async () => {
    const w = await shop()
    const long = operation()
    const send = (index: number, value: string) =>
      w.call('send-file-part', { ...AT, operation: long, ...part(index, value) })
    const put = { ...PUT, content: { kind: 'parts', count: 3, version: sha('abc') } }
    const write = () => w.call('write-file', { ...CART, operation: long, write: put })
    expect(await write()).toEqual({
      outcome: 'not-committed',
      body: { why: 'parts-unseen', of: 'content' },
    })
    expect(await send(0, 'a')).toEqual({ outcome: 'succeeded', body: {} })
    expect(await send(0, 'b')).toEqual({ outcome: 'conflict', body: { why: 'other-bytes' } })
    expect(await send(1, 'bbbb')).toEqual({ outcome: 'limited', body: {} })
    expect(await write()).toEqual({
      outcome: 'not-committed',
      body: { why: 'parts-missing', of: 'content', missing: [1, 2] },
    })
    await send(1, 'b')
    await send(2, 'c')
    expect(await write()).toMatchObject({ outcome: 'succeeded' })
    expect(await send(0, 'a')).toEqual({ outcome: 'conflict', body: { why: 'too-late' } })
  })
})

describe('merging', () => {
  const contents = { base: whole('a'), left: whole('b'), right: whole('c') }
  const span = { start: 0, count: 1 }
  const spans = { base: span, left: span, right: span }
  const merge = async (w: Awaited<ReturnType<typeof shop>>) =>
    w.call('merge-files', { ...AT, operation: operation(), ...contents })

  it('answers the changes, the overlaps, or that there is nothing to go by', async () => {
    const w = await shop()
    const changes = [{ ...spans, by: 'left', merged: span }] as const
    w.edits.merged = { kind: 'merged', content: Buffer.from('both'), changes }
    expect(await merge(w)).toEqual({
      outcome: 'succeeded',
      body: { kind: 'merged', version: sha('both'), bytes: 4, changes },
    })
    w.edits.merged = {
      kind: 'overlapping',
      overlaps: [spans],
      changes: [{ ...spans, by: 'both' }],
    }
    expect(await merge(w)).toEqual({ outcome: 'succeeded', body: w.edits.merged })
    w.edits.merged = { kind: 'not-lines' }
    expect(await merge(w)).toEqual({ outcome: 'succeeded', body: { kind: 'not-lines' } })
    w.edits.merged = { kind: 'unsupported', reason: 'no git' }
    expect(await merge(w)).toEqual({ outcome: 'unsupported', body: { reason: 'no git' } })
  })

  it('does not answer more changes than a client can read', async () => {
    const w = await shop()
    const changes = Array.from({ length: 20_001 }, () => ({ ...spans, by: 'both' as const }))
    w.edits.merged = { kind: 'overlapping', overlaps: [], changes }
    expect(await merge(w)).toEqual({
      outcome: 'unsupported',
      body: { reason: 'too-many-changes' },
    })
  })
})

it('reads what a write put aside, and says nothing of one that is not of this instance', async () => {
  const w = await shop()
  const aside = { ...AT, overwritten: 'aside', from: 1, limit: 2 }
  expect(await w.call('read-overwritten', aside)).toEqual({
    outcome: 'not-found',
    body: { what: 'path' },
  })
  const value = {
    version: sha('abc'),
    bytes: 3,
    from: 1,
    part: Buffer.from('bc'),
    path: 'src/cart.ts',
    atMs: 9,
  }
  w.read.answers = { readOverwritten: { kind: 'read', value } as never }
  expect(await w.call('read-overwritten', aside)).toEqual({
    outcome: 'succeeded',
    body: { ...value, part: base64('bc') },
  })
  expect(w.read.asked.at(-1)).toMatchObject([
    'readOverwritten',
    { root: '/shop' },
    'aside',
    { from: 1, bytes: 2 },
  ])
})

it('is denied to a tenant without a relation, and to anyone for what is no workspace', async () => {
  const w = await shop()
  const contents = { base: whole('a'), left: whole('b'), right: whole('c') }
  const every = (overrides: Record<string, unknown>, tenant: string) =>
    Promise.all([
      w.call('write-file', { ...CART, operation: operation(), write: PUT, ...overrides }, tenant),
      w.call('query-write-file', { ...AT, operation: operation(), ...overrides }, tenant),
      w.call(
        'send-file-part',
        { ...AT, operation: operation(), ...part(0, 'a'), ...overrides },
        tenant,
      ),
      w.call('merge-files', { ...AT, operation: operation(), ...contents, ...overrides }, tenant),
      w.call('read-overwritten', { ...AT, overwritten: 'aside', ...overrides }, tenant),
    ])
  const denied = Array(5).fill({ outcome: 'denied' })
  expect(await every({}, OTHER)).toEqual(denied)
  expect(await every({ workspace: 'nope' }, TENANT)).toEqual(denied)
  expect(w.read.asked).toEqual([])
})
