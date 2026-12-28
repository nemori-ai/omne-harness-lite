import { describe, expect, it, vi } from 'vitest'
import { writeJsonText } from '@omne-harness/json-text'
import type { ObserveSessionFrame } from '@omne-harness/session-protocol'
import { readTowardAsOnePage, type Toward } from '../src/model/older-pages.ts'
import { SessionDriver } from '../src/model/session-driver.ts'
import type { HistoryAnswer, HistoryRequest } from '../src/model/session-machine.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { page, snapshotTree, stateFrame, userEntry } from './fixtures/frames.ts'

const TENANT = { organization: 'org_0', account: 'acc_0' } as never
const S = 'ses_1'
const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))

it('opens one page and prefetches exactly one more; only the reader asks again', async () => {
  const fake = createFakeClient()
  const driver = new SessionDriver({ client: fake.client, tenant: TENANT, newId: () => 'id' })
  driver.openSession(S)
  const first = await fake.next('read-history')
  first.answer({ outcome: 'succeeded', body: page([userEntry('9', '9', 'latest')], '9', 'cur-2') })
  await settle()
  const prefetch = await fake.next('read-history')
  expect(prefetch.body).toEqual({ tenant: TENANT, session: S, cursor: 'cur-2' })
  prefetch.answer({
    outcome: 'succeeded',
    body: page([userEntry('7', '7', 'earlier')], '9', 'cur-1'),
  })
  await settle()
  expect(fake.calls.filter(call => call.operation === 'read-history')).toHaveLength(2)
  driver.loadOlder(S)
  const next = await fake.next('read-history')
  expect(next.body).toEqual({ tenant: TENANT, session: S, cursor: 'cur-1' })
})

it('a failed prefetch is not retried until the reader asks again', async () => {
  const fake = createFakeClient()
  const driver = new SessionDriver({ client: fake.client, tenant: TENANT, newId: () => 'id' })
  driver.openSession(S)
  const first = await fake.next('read-history')
  first.answer({ outcome: 'succeeded', body: page([userEntry('9', '9', 'latest')], '9', 'cur-2') })
  await settle()
  const prefetch = await fake.next('read-history')
  prefetch.answer({ outcome: 'unavailable' })
  await settle()
  expect(fake.calls.filter(call => call.operation === 'read-history')).toHaveLength(2)
  driver.loadOlder(S)
  const retry = await fake.next('read-history')
  expect(retry.body).toEqual({ tenant: TENANT, session: S, cursor: 'cur-2' })
})

it('opens a session on one page from the end, reads one more in the background, and reads further only when asked, from where the last ended', async () => {
  const fake = createFakeClient()
  const driver = new SessionDriver({ client: fake.client, tenant: TENANT, newId: () => 'id' })
  driver.openSession(S)
  const first = await fake.next('read-history')
  expect(first.body).toMatchObject({ session: S, cursor: null, direction: 'backward' })
  first.answer({ outcome: 'succeeded', body: page([userEntry('9', '9', 'latest')], '9', 'cur-2') })
  await settle()
  const prefetched = await fake.next('read-history')
  prefetched.answer({
    outcome: 'succeeded',
    body: page([userEntry('7', '7', 'earlier')], '9', 'cur-3'),
  })
  await settle()
  driver.loadOlder(S)
  const older = await fake.next('read-history')
  expect(older.body).toEqual({ tenant: TENANT, session: S, cursor: 'cur-3' })
  older.answer({ outcome: 'succeeded', body: page([userEntry('3', '3', 'earlier')], '9') })
  await settle()
  const state = driver.getState().session
  if (state.kind !== 'open') throw new Error(`expected open, got ${state.kind}`)
  expect(state.content.entries.map(entry => entry.entryId)).toEqual(['3', '7', '9'])
  expect(state.older.exhausted).toBe(true)
})

it('reads an entry a page gives only by its size in parts, and opens the session with it whole', async () => {
  const fake = createFakeClient()
  const driver = new SessionDriver({ client: fake.client, tenant: TENANT, newId: () => 'id' })
  driver.openSession(S)
  const long = 'x'.repeat(300) + '中'.repeat(100)
  const whole = userEntry('9', '9', long)
  const text = writeJsonText(whole.payload)
  const first = await fake.next('read-history')
  first.answer({
    outcome: 'succeeded',
    body: page(
      [
        userEntry('8', '8', 'short'),
        {
          ...whole,
          payload: { kind: 'null' },
          withheld: { bytes: Buffer.byteLength(text) },
        } as never,
      ],
      '9',
    ),
  })
  const cut = 120
  const one = await fake.next('read-history-entry')
  expect(one.body).toEqual({
    tenant: TENANT,
    session: S,
    entryId: '9',
    offset: 0,
    partBytes: '1048576',
  })
  one.answer({ outcome: 'succeeded', body: { text: text.slice(0, cut), next: cut } })
  const two = await fake.next('read-history-entry')
  expect(two.body).toMatchObject({ entryId: '9', offset: cut })
  two.answer({ outcome: 'succeeded', body: { text: text.slice(cut), next: null } })
  await settle()
  const state = driver.getState().session
  if (state.kind !== 'open') throw new Error(`expected open, got ${state.kind}`)
  expect(state.content.entries.map(entry => entry.entryId)).toEqual(['8', '9'])
  const plain = createFakeClient()
  const direct = new SessionDriver({ client: plain.client, tenant: TENANT, newId: () => 'id' })
  direct.openSession(S)
  const read = await plain.next('read-history')
  read.answer({ outcome: 'succeeded', body: page([userEntry('8', '8', 'short'), whole], '9') })
  await settle()
  const shown = direct.getState().session
  if (shown.kind !== 'open') throw new Error(`expected open, got ${shown.kind}`)
  expect(state.content.entries).toEqual(shown.content.entries)
})

it('answers the page as not readable when a part of a withheld entry fails, and shows no hole', async () => {
  const fake = createFakeClient()
  const driver = new SessionDriver({ client: fake.client, tenant: TENANT, newId: () => 'id' })
  driver.openSession(S)
  const whole = userEntry('9', '9', 'long')
  const first = await fake.next('read-history')
  first.answer({
    outcome: 'succeeded',
    body: page(
      [{ ...whole, payload: { kind: 'null' }, withheld: { bytes: 2_000_000 } } as never],
      '9',
    ),
  })
  const part = await fake.next('read-history-entry')
  part.answer({ outcome: 'basis-unavailable' })
  await settle()
  const state = driver.getState().session
  expect(state.kind === 'open' ? state.content.entries : []).toEqual([])
})

it('joins a snapshot sent in parts of its text and applies it once, as the same snapshot sent whole', async () => {
  const value = snapshotTree('c1', '2', [['0', '你'.repeat(50)]])
  const text = writeJsonText(value)
  const fed = async (frames: readonly ObserveSessionFrame[]) => {
    const fake = createFakeClient()
    const driver = new SessionDriver({ client: fake.client, tenant: TENANT, newId: () => 'id' })
    driver.openSession(S)
    const first = await fake.next('read-history')
    first.answer({ outcome: 'succeeded', body: page([userEntry('1', '1', 'go')], '1') })
    await settle()
    const observation = fake.observations[0]
    if (observation === undefined) throw new Error('not observing')
    observation.push(stateFrame('run_1', '1'))
    for (const frame of frames) observation.push(frame)
    await settle()
    await settle()
    const state = driver.getState().session
    if (state.kind !== 'open') throw new Error(`expected open, got ${state.kind}`)
    return state.content
  }
  const whole = await fed([{ kind: 'snapshot', projection: 'model-output-v1', value }])
  const cut = 40
  const head = { kind: 'snapshot', projection: 'model-output-v1', value: { kind: 'null' } } as const
  const parted = await fed([
    { ...head, part: { text: text.slice(0, cut), last: false } },
    { ...head, part: { text: text.slice(cut), last: true } },
  ])
  expect(parted).toEqual(whole)
  expect(whole).not.toEqual(await fed([]))
})

describe('reading further back toward an entry', () => {
  const pageAt = (ids: readonly string[], next: string | null): HistoryAnswer => ({
    outcome: 'succeeded',
    body: page(
      ids.map(id => userEntry(id, id, `said ${id}`)),
      '99',
      next ?? undefined,
    ),
  })
  /** Pages of two entries from 98 down; `failing` is the page that cannot be read. */
  const history = (failing = -1) =>
    vi.fn(async (request: HistoryRequest): Promise<HistoryAnswer> => {
      const at = Number(request.cursor)
      if (at === failing) return { outcome: 'basis-unavailable' }
      const top = 98 - at * 2
      return pageAt([String(top), String(top - 1)], top <= 2 ? null : String(at + 1))
    })
  const from = { cursor: '0' }
  const read = async (toward: Toward, reading = history()) => {
    const answer = await readTowardAsOnePage(from, toward, reading)
    if (answer.outcome !== 'succeeded') return answer.outcome
    const { entries, next } = answer.body
    return {
      pages: reading.mock.calls.length,
      last: entries.at(-1)?.entryId,
      all: entries.length,
      next,
    }
  }

  it('gives every page up to the one that holds it as one, and where to go on', async () => {
    expect(await read({ entry: '61' })).toEqual({ pages: 19, last: '61', all: 38, next: '19' })
    expect(await read({ entry: '62' })).toMatchObject({ pages: 19 })
    expect(await read({ entry: '98' })).toMatchObject({ pages: 1 })
    expect(await read({ entry: '0' })).toEqual({ pages: 49, last: '1', all: 98, next: null })
  })

  it('reads one page for a reader who scrolls, and twenty at once for what may be anywhere', async () => {
    expect(await read(null)).toMatchObject({ pages: 1, all: 2 })
    expect(await read('somewhere')).toMatchObject({ pages: 20, all: 40, next: '20' })
    expect(await read({ entry: 'not a position' })).toMatchObject({ pages: 1 })
  })

  it('keeps what it read before a page failed, and fails when it read nothing', async () => {
    expect(await read({ entry: '1' }, history(3))).toMatchObject({ all: 6, next: '3' })
    expect(await read({ entry: '1' }, history(0))).toBe('basis-unavailable')
  })

  it('is one change of the conversation, however many pages it took', async () => {
    const fake = createFakeClient()
    const driver = new SessionDriver({ client: fake.client, tenant: TENANT, newId: () => 'id' })
    driver.openSession(S)
    ;(await fake.next('read-history')).answer(pageAt(['98'], 'c-1'))
    await settle()
    ;(await fake.next('read-history')).answer(pageAt(['97'], 'c-2'))
    await settle()
    const lengths = new Set<number>()
    driver.subscribe(() => {
      const { session } = driver.getState()
      if (session.kind === 'open') lengths.add(session.content.entries.length)
    })
    driver.loadOlder(S, { entry: '94' })
    for (const [id, next] of [
      ['96', 'c-3'],
      ['95', 'c-4'],
      ['94', 'c-5'],
    ] as const) {
      ;(await fake.next('read-history')).answer(pageAt([id], next))
      await settle()
    }
    expect([...lengths]).toEqual([2, 5])
    driver.loadOlder(S)
    expect((await fake.next('read-history')).body).toMatchObject({ cursor: 'c-5' })
  })
})
