import { parseInstant } from '@omne-harness/utc-instant'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { WireEntry } from '../src/model/content.ts'
import { DoingStore } from '../src/model/doing-now.ts'
import { messageEntry, page, toolCallBlock, toolResultEntry, userEntry } from './fixtures/frames.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const AT = '2027-01-15T08:00:00.000Z'
const LATER = '2027-01-15T08:00:09.000Z'
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const at = (entry: WireEntry, when: string): WireEntry => {
  const parsed = parseInstant(when)
  if (!parsed.ok) throw new Error(when)
  return { ...entry, at: parsed.value }
}
const called = (entry: string, args: Parameters<typeof toolCallBlock>[2], name = 'Files') =>
  at(messageEntry(entry, entry, 'assistant', [toolCallBlock(`c${entry}`, name, args)]), AT)

type Answer = Readonly<{ outcome: string; body?: unknown }>
function setup(...answers: (Answer | readonly WireEntry[])[]) {
  const asked: unknown[] = []
  const read = vi.fn(async (body: unknown) => {
    asked.push(body)
    const next = answers.length > 1 ? answers.shift()! : answers[0]!
    return 'outcome' in next ? next : { outcome: 'succeeded', body: page(next, '9') }
  })
  const store = new DoingStore({ 'read-history': read } as never, 1_000)
  return { store, read, asked }
}
const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms)

it('the latest call is what a session does now: what it is for, else what is seen of it', async () => {
  const { store } = setup([
    userEntry('1', '1', '做运费'),
    called('2', { command: 'read', params: { path: 'src/a.ts' } }),
    called('3', { command: 'edit', intent: '改 cart.ts 第 9 行' }),
  ])
  store.subscribe(TENANT, 'ses_a', () => undefined)
  expect(store.read(TENANT, 'ses_a')).toEqual({ kind: 'unread' })
  await pass()
  expect(store.read(TENANT, 'ses_a')).toEqual({
    kind: 'doing',
    words: '改 cart.ts 第 9 行',
    result: null,
    atMs: Date.parse(AT),
  })
  const plain = setup([called('2', { command: 'read', params: { path: 'src/a.ts' } })])
  plain.store.subscribe(TENANT, 'ses_a', () => undefined)
  await pass()
  expect(plain.store.read(TENANT, 'ses_a')).toMatchObject({ words: 'read src/a.ts' })
  const bare = setup([called('2', {}, 'WorkspaceFiles')])
  bare.store.subscribe(TENANT, 'ses_a', () => undefined)
  await pass()
  expect(bare.store.read(TENANT, 'ses_a')).toMatchObject({ words: '在用一件工具' })
})

it('once it is over it has what it came to, and the time it ended', async () => {
  const over = toolResultEntry('3', '3', 'c2', 'ok')
  const payload = over.payload
  const { store } = setup([called('2', { intent: '跑测试' }), at({ ...over, payload }, LATER)])
  store.subscribe(TENANT, 'ses_a', () => undefined)
  await pass()
  expect(store.read(TENANT, 'ses_a')).toMatchObject({
    words: '跑测试',
    atMs: Date.parse(LATER),
  })
})

it('it is read again while somebody looks, tells only of what changed, and stops with the last to go', async () => {
  const first = [called('2', { intent: '读 cart.ts' })]
  const { store, read } = setup(first, first, [...first, called('4', { intent: '跑测试' })])
  const heard = vi.fn()
  const stops = [
    store.subscribe(TENANT, 'ses_a', heard),
    store.subscribe(TENANT, 'ses_a', () => undefined),
  ]
  await pass()
  const before = store.read(TENANT, 'ses_a')
  await pass(1_000)
  expect(store.read(TENANT, 'ses_a')).toBe(before)
  expect(heard).toHaveBeenCalledTimes(1)
  await pass(1_000)
  expect(store.read(TENANT, 'ses_a')).toMatchObject({ words: '跑测试' })
  expect(heard).toHaveBeenCalledTimes(2)
  for (const stop of stops) stop()
  await pass(10_000)
  expect(read).toHaveBeenCalledTimes(3)
})

it('one read at a time, however slow the answer', async () => {
  let answer: (value: unknown) => void = () => undefined
  const read = vi.fn(() => new Promise(resolve => (answer = resolve)))
  const store = new DoingStore({ 'read-history': read } as never, 1_000)
  store.subscribe(TENANT, 'ses_a', () => undefined)
  await pass(5_000)
  expect(read).toHaveBeenCalledTimes(1)
  answer({ outcome: 'succeeded', body: page([], '1') })
  await pass(1_000)
  expect(read).toHaveBeenCalledTimes(2)
})

it('what cannot be read is said to be so, and is none of the things done', async () => {
  const { store } = setup({ outcome: 'unavailable' })
  store.subscribe(TENANT, 'ses_a', () => undefined)
  await pass()
  expect(store.read(TENANT, 'ses_a')).toEqual({ kind: 'unreadable' })
})

it('a last page with no call in it is not the whole answer: it reads further back, and not for ever', async () => {
  const full = { outcome: 'succeeded', body: page([userEntry('9', '9', '…')], '9', 'older') }
  const found = setup(full, [called('2', { intent: '读 cart.ts' })])
  found.store.subscribe(TENANT, 'ses_a', () => undefined)
  await pass()
  expect(found.store.read(TENANT, 'ses_a')).toMatchObject({ words: '读 cart.ts' })
  expect(found.asked[1]).toMatchObject({ cursor: 'older' })
  const call = called('2', { intent: '读 cart.ts' })
  const first = setup({ outcome: 'succeeded', body: page([call], '2', 'older') })
  first.store.subscribe(TENANT, 'ses_c', () => undefined)
  await pass()
  expect(first.read).toHaveBeenCalledTimes(1)
  const never = setup(full)
  never.store.subscribe(TENANT, 'ses_b', () => undefined)
  await pass()
  expect(never.store.read(TENANT, 'ses_b')).toEqual({ kind: 'nothing' })
  expect(never.read).toHaveBeenCalledTimes(3)
})

it('while the window is hidden nothing is asked, and it goes on once it is seen', async () => {
  const { store, read } = setup([called('2', { intent: '读 cart.ts' })])
  store.subscribe(TENANT, 'ses_a', () => undefined)
  await pass()
  vi.stubGlobal('document', { visibilityState: 'hidden' })
  await pass(5_000)
  expect(read).toHaveBeenCalledTimes(1)
  vi.stubGlobal('document', { visibilityState: 'visible' })
  await pass(1_000)
  expect(read).toHaveBeenCalledTimes(2)
  vi.unstubAllGlobals()
})
