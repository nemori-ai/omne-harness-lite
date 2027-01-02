import { afterEach, expect, it, vi } from 'vitest'
import { BackgroundCallsStore } from '../src/model/background-calls.ts'
import { BlockReads, type RunReads } from '../src/model/block-reads.ts'
import { Cells } from '../src/model/offered-choices.ts'
import { PermissionModeStore } from '../src/model/permission-mode.ts'
import { sameReading } from '../src/model/same-reading.ts'
import { SessionWorkStore } from '../src/model/session-work.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const SESSION = 'ses_1'
const ok = (body: object) => ({ outcome: 'succeeded', body })
afterEach(() => vi.unstubAllGlobals())

const settle = () => new Promise(resolve => setTimeout(resolve, 0))

it.each([
  ['the same words', 'a', 'a', true],
  ['one list in another order', [1, 2], [2, 1], false],
  ['a shorter list', [1, 2], [1], false],
  ['the same fields in another order', { a: 1, b: [null] }, { b: [null], a: 1 }, true],
  ['a field more', { a: 1 }, { a: 1, b: undefined }, false],
  ['a field by another name', { a: undefined }, { b: undefined }, false],
  ['a list and a thing', [], {}, false],
  ['nothing and a thing', null, { a: 1 }, false],
  ['two references that hide what they name', Object.freeze({}), Object.freeze({}), false],
  ['two values of a class', new Date(0), new Date(0), false],
  [
    'two things that take a field from what they are made of',
    Object.assign(Object.create({ a: 1 }), { b: 1 }),
    Object.assign(Object.create({ a: 2 }), { b: 1 }),
    false,
  ],
  [
    'two things made of nothing',
    Object.assign(Object.create(null), { a: 1 }),
    Object.assign(Object.create(null), { a: 1 }),
    true,
  ],
  [
    'a field hidden under a symbol beside one that is not',
    { a: 1, [Symbol.for('x')]: 1 },
    { a: 1, [Symbol.for('x')]: 1 },
    false,
  ],
  [
    'a field that is hidden under a symbol',
    { [Symbol.for('x')]: 1 },
    { [Symbol.for('x')]: 1 },
    false,
  ],
])('tells %s apart or not', (_, was, now, same) => {
  expect(sameReading(was, now)).toBe(same)
  expect(sameReading(now, was)).toBe(same)
})

it('a cell tells its listeners only of a value that says something else, and keeps the one it held', () => {
  const cells = new Cells<object | null>(null)
  const heard = vi.fn()
  cells.subscribe('k', heard)
  const first = { kind: 'read', at: { ref: 'a' } }
  cells.show('k', first)
  cells.show('k', { kind: 'read', at: { ref: 'a' } })
  expect(heard).toHaveBeenCalledTimes(1)
  expect(cells.read('k')).toBe(first)
  cells.show('k', { kind: 'read', at: { ref: 'b' } })
  expect(heard).toHaveBeenCalledTimes(2)
  expect(cells.read('k')).toEqual({ kind: 'read', at: { ref: 'b' } })
})

it('each store of a session reads again in silence until the answer says something else', async () => {
  vi.stubGlobal('window', globalThis)
  const body = { mode: 'ask', revision: '1', calls: [{ name: 'a' }], inputs: [], next: null }
  let now: object = body
  const read = vi.fn(async () => ok(structuredClone(now)))
  const client = new Proxy({}, { get: () => read }) as never
  const calls = new BackgroundCallsStore(client, 1_000_000)
  const mode = new PermissionModeStore(client)
  const work = new SessionWorkStore(client)
  const heard = { calls: vi.fn(), mode: vi.fn(), work: vi.fn() }
  const stop = calls.subscribe(TENANT, SESSION, heard.calls)
  mode.subscribe(TENANT, SESSION, heard.mode)
  work.subscribe(TENANT, SESSION, heard.work)
  const again = async () => {
    await calls.refresh(TENANT, SESSION)
    await mode.load(TENANT, SESSION)
    await Promise.all([work.readQueue(TENANT, SESSION), work.readCalls(TENANT, SESSION)])
  }
  await settle()
  await again()
  const told = () => Object.values(heard).map(each => each.mock.calls.length)
  expect(told()).toEqual([1, 1, 2])
  now = { ...body, revision: '2' }
  await again()
  expect(told()).toEqual([1, 1, 2])
  expect(mode.read(TENANT, SESSION)).toMatchObject({ mode: 'ask', revision: '2' })
  now = { ...body, mode: 'never', calls: [{ name: 'b' }] }
  await again()
  expect(told()).toEqual([2, 2, 3])
  stop()
})

it('what the model read of the blocks is told once, then only when a run says something else', async () => {
  let said = 'a model'
  const runs = (): RunReads[] => [
    { run: 'r', position: 1n, open: true, said, reads: new Map([['b', 'original']]) } as never,
  ]
  const source = { runsOf: vi.fn(async () => runs()) }
  const reads = new BlockReads()
  reads.attach(source as never)
  const heard = vi.fn()
  reads.subscribe(heard)
  for (const revision of ['1', '2', '3']) {
    reads.want(TENANT, SESSION, { revision, run: 'r' })
    await settle()
  }
  expect(source.runsOf).toHaveBeenCalledTimes(3)
  expect(heard).toHaveBeenCalledTimes(1)
  said = 'another model'
  reads.want(TENANT, SESSION, { revision: '4', run: 'r' })
  await settle()
  expect(heard).toHaveBeenCalledTimes(2)
  expect(reads.replyOf(TENANT, SESSION, 'r')).toBe('another model')
})
