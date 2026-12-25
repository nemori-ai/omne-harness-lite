import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import type { OwedFileChanges, ToolLedgerFileChanges } from '@omne-harness/tool'
import type { ToolFileTouch, ToolFileTouches } from '@omne-harness/tool-contract'
import { testingWorkspace } from '@omne-harness/tool-contract/testing'
import { createChangeTelling } from '../src/change-telling.ts'
import { callId, operationId, tenantA } from './coordinator-values.ts'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const id = testingWorkspace('wsp_00000000000000000000000001')
const pinned = ['A', 'B'].map(instance => ({ id, instance }))
const removed: ToolFileTouch = {
  kind: 'removed',
  atMs: 1,
  path: 'a',
  isDirectory: false,
  before: null,
}
const read: ToolFileTouch = { kind: 'read', atMs: 1, path: 'b', version: null, stamp: null }
const inInstance = (instance: string, ...files: readonly ToolFileTouch[]) => ({
  workspace: 'wsp_1',
  instance,
  files,
})
const at = { tenant: tenantA, call: callId('c1') }
const down = fail({ kind: 'unavailable', dependency: 'ledger-store', diagnostic: 'down' } as const)

function world(touches: ToolFileTouches) {
  const log: string[] = []
  const warned: string[] = []
  const answers = new Map<string, (string | null | Error)[]>()
  let debt: OwedFileChanges | null = {
    ...at,
    operation: operationId('ended'),
    request: {} as never,
    touches,
    pinned,
    isAlone: true,
  }
  const store = { isDown: false }
  const answer = async (what: string) => {
    log.push(what)
    const next = answers.get(what)?.shift() ?? null
    if (next instanceof Error) throw next
    return next
  }
  const debts: ToolLedgerFileChanges = {
    owed: async () => (store.isDown ? down : succeed(debt)),
    async told({ operation }) {
      if (store.isDown) return down
      if (debt?.operation === operation) debt = null
      return succeed(undefined)
    },
  }
  const waited: number[] = []
  const make = (signal = new AbortController().signal, atMost = 2) =>
    createChangeTelling({
      debts,
      keeper: {
        changed: (_, { instance }, waitedMs) => {
          waited.push(waitedMs)
          return answer(`record ${instance}`)
        },
        missed: (_, { instance }) => answer(`gap ${instance}`),
      },
      atMost,
      over: ({ call }) => void log.push(`over ${call}`),
      warn: line => void warned.push(line),
      signal,
    })
  const abort = new AbortController()
  const telling = make(abort.signal)
  const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms)
  return {
    log,
    waited,
    warned,
    answers,
    store,
    telling,
    make,
    pass,
    abort,
    owes: () => debt !== null,
    owe: (owed: typeof debt) => (debt = owed),
    debt,
  }
}

it('records what was changed in each instance, and then lets go of the call', async () => {
  const instances = [inInstance('A', removed), inInstance('B', read, removed)]
  const w = world({ instances, isWhole: true })
  w.telling.owe(at, true)
  await w.pass()
  expect(w.log).toEqual(['record A', 'record B', 'over c1'])
  expect(w.owes()).toBe(false)
  expect(w.warned).toEqual([])
})

it('leaves one gap in every instance it was pinned to, of what is not told, and no record of what was only read', async () => {
  const w = world({ instances: [inInstance('A', read), inInstance('B', removed)], isWhole: false })
  w.telling.owe(at, true)
  await w.pass()
  expect(w.log).toEqual(['record B', 'gap A', 'gap B', 'over c1'])
})

it('tells nothing of a call that owes nothing, as when another host paid it, and lets go of it', async () => {
  const w = world({ instances: [], isWhole: false })
  w.owe(null)
  w.telling.owe(at, true)
  await w.pass(100_000)
  expect(w.log).toEqual(['over c1'])
})

it('tells again what could not be told, and only that, later and later', async () => {
  const w = world({
    instances: [inInstance('A', removed), inInstance('B', removed)],
    isWhole: false,
  })
  w.answers.set('record B', ['down', new Error('gone')])
  w.answers.set('gap B', ['down'])
  w.telling.owe(at, true)
  await w.pass()
  expect(w.log).toEqual(['record A', 'record B', 'gap A', 'gap B'])
  expect(w.owes()).toBe(true)
  w.log.length = 0
  await w.pass(999)
  expect(w.log).toEqual([])
  await w.pass(1)
  expect(w.log).toEqual(['record B', 'gap B'])
  w.log.length = 0
  await w.pass(1_999)
  expect(w.log).toEqual([])
  await w.pass(1)
  expect(w.log).toEqual(['record B', 'over c1'])
  expect(w.warned).toHaveLength(1)
  expect(w.warned[0]).toContain('down')
  expect(w.waited).toEqual([0, 0, 1_000, 3_000])
})

it('tells at most once a minute in the end, whoever asks for it meanwhile', async () => {
  const w = world({ instances: [], isWhole: false })
  w.answers.set(
    'gap A',
    Array.from({ length: 100 }, () => 'down'),
  )
  w.telling.owe(at, true)
  await w.pass(1_000 + 2_000 + 4_000 + 8_000 + 16_000 + 32_000)
  w.log.length = 0
  for (let minute = 0; minute < 3; minute += 1) {
    w.telling.owe(at, true)
    await w.pass(60_000)
  }
  expect(w.log).toEqual(['gap A', 'gap A', 'gap A'])
})

it('does not tell it over while only the ledger cannot say that it was told', async () => {
  const w = world({ instances: [], isWhole: false })
  w.answers.set('gap B', ['down'])
  w.telling.owe(at, true)
  await w.pass()
  w.store.isDown = true
  await w.pass(3_000)
  expect(w.log).toEqual(['gap A', 'gap B'])
  w.store.isDown = false
  await w.pass(4_000)
  expect(w.log).toEqual(['gap A', 'gap B', 'gap B', 'over c1'])
})

it('sees a debt made while it was looking and found none', async () => {
  const w = world({ instances: [], isWhole: false })
  const { debt } = w
  w.owe(null)
  w.telling.owe(at, true)
  w.owe(debt)
  w.telling.owe(at, true)
  await w.pass()
  expect(w.log).toEqual(['gap A', 'gap B', 'over c1'])
})

it('begins again from the ledger in another process, and stops with its own', async () => {
  const w = world({ instances: [], isWhole: false })
  w.answers.set('gap B', ['down'])
  w.telling.owe(at, true)
  await w.pass()
  w.abort.abort()
  await w.pass(100_000)
  expect(w.log).toEqual(['gap A', 'gap B'])
  w.make().owe(at, true)
  await w.pass()
  expect(w.log.slice(2)).toEqual(['gap A', 'gap B', 'over c1'])
  w.owe(w.debt)
  w.telling.owe(at, true)
  await w.pass(100_000)
  expect(w.log).toHaveLength(5)
})

it('neither warns nor tells again of what fails once it has been stopped', async () => {
  const w = world({ instances: [], isWhole: false })
  w.answers.set('gap A', ['down'])
  w.telling.owe(at, true)
  w.abort.abort()
  await w.pass(100_000)
  expect(w.log).toEqual(['gap A', 'gap B'])
  expect(w.warned).toEqual([])
})

it('says why it is still owed at the first wait and then once a minute, also when the ledger is what fails', async () => {
  const w = world({ instances: [], isWhole: false })
  w.store.isDown = true
  w.telling.owe(at, true)
  await w.pass(62_999)
  expect(w.warned).toEqual([expect.stringContaining('not told yet: down;')])
  await w.pass(1)
  expect(w.warned).toHaveLength(2)
  await w.pass(60_000)
  expect(w.warned).toHaveLength(3)
  expect(w.log).toEqual([])
})

it('says nothing of a call there is more to do for, until it is asked again when there is not', async () => {
  const w = world({ instances: [], isWhole: false })
  w.answers.set('gap A', ['down'])
  w.telling.owe(at, false)
  await w.pass(1_000)
  expect(w.log).toEqual(['gap A', 'gap B', 'gap A'])
  w.telling.owe(at, true)
  await w.pass()
  expect(w.log.slice(3)).toEqual(['over c1'])
})

it('takes over a call only when nothing but this is to be done for it', async () => {
  const w = world({ instances: [], isWhole: false })
  const { debt } = w
  if (debt === null) throw new Error('no debt')
  w.answers.set('gap A', ['down', 'down'])
  w.owe({ ...debt, isAlone: false })
  expect(await w.telling.takes(at)).toBe(false)
  await w.pass()
  w.owe(debt)
  expect(await w.telling.takes(at)).toBe(true)
  await w.pass(10_000)
  expect(w.log.at(-1)).toBe('over c1')
  expect(await w.telling.takes(at)).toBe(false)
  w.owe(debt)
  w.store.isDown = true
  expect(await w.telling.takes(at)).toBe(false)
})

it('leaves in the ledger what is more than it tells at once, and still takes it over', async () => {
  const w = world({ instances: [], isWhole: false })
  const telling = w.make(undefined, 1)
  w.answers.set('gap A', ['down'])
  expect(await telling.takes(at)).toBe(true)
  await w.pass()
  w.log.length = 0
  expect(await telling.takes({ ...at, call: callId('c2') })).toBe(true)
  await w.pass(500)
  expect(w.log).toEqual([])
  await w.pass(500)
  expect(w.log).toEqual(['gap A', 'over c1'])
})
