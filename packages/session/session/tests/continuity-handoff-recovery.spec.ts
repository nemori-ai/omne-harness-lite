import { afterEach, describe, expect, it } from 'vitest'
import { ordinaryInput, succeeded } from '@omne-harness/session-contract/testing'
import { memoryBackend } from './fixtures/backends.ts'
import {
  handedOn,
  handoffsOf,
  handsOnOnce,
  leave,
  mishaps,
  read,
  settle,
  type HandedOnBy,
} from './fixtures/handed-on.ts'
import { harness, TENANT_A, type Harness } from './fixtures/harness.ts'

const open: Harness[] = []
afterEach(async () => {
  for (const h of open.splice(0)) await h.close()
})
const WAITING = ['first', 'second', 'third'].map(name => String(ordinaryInput(name).input))
const ENDS = (['completed', 'stopped', 'archived'] satisfies HandedOnBy[]).flatMap(by =>
  (['answer-lost', 'process-gone'] as const).map(what => ({ by, what })),
)

describe('a handoff that goes wrong at any step', () => {
  it.each(ENDS)(
    'ends with one successor, each input once and no task: $what before each step had an effect and after it, the Run $by',
    async ({ by, what }) => {
      for (const mishap of [null, ...mishaps([what])]) {
        const { successor, ...seen } = await handsOnOnce(memoryBackend, by, mishap, open)
        expect({ mishap, ...seen }).toEqual({
          mishap,
          wentWrong: true,
          tasks: 0,
          left: [],
          created: [successor],
          rests: [by !== 'completed'],
          waiting: WAITING,
          chain: ['session-0', 'session-1'],
        })
      }
    },
  )

  it('makes nothing while the Run that hands the work on is going', async () => {
    const made = await handedOn()
    open.push(made.h)
    await settle()
    expect(handoffsOf(await read(made.h, 'session-1'))).toMatchObject([{ state: 'pending' }])
    expect([made.port.created, made.port.forwarded]).toEqual([[], []])
    await leave(made.h, 'completed')
    expect(made.port.created).toEqual([String(made.successor)])
  })

  it('leaves the task pending while no port is there', async () => {
    const made = await handedOn(memoryBackend, { at: 1, side: 'before', what: 'process-gone' })
    open.push(made.h)
    await leave(made.h, 'completed')
    const { backend } = made.h
    const without = {
      name: 'the same',
      open: async () => ({ ...backend, dispose: async () => {} }),
    }
    const h = await harness({ backend: without, advance: true })
    open.unshift(h)
    const handle = succeeded(await h.instance.maintain(TENANT_A), 'maintain')
    await settle()
    expect(handoffsOf(await read(h, 'session-1'))).toHaveLength(1)
    await handle.release()
  })
})
