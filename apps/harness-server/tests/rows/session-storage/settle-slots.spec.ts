import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { localityKey, type Asked, type UnitRef } from '../../../src/locality/index.ts'
import { settleOnSlots } from '../../../src/rows/session-storage/settle-slots.ts'

type Here = Readonly<{
  answer(asking: unknown): Promise<unknown>
  unpackAsking?(raw: unknown): unknown
  read(answer: unknown): unknown
}>

type Options = Readonly<{
  self?: string
  slots?: readonly string[]
  silent?: readonly string[]
  /** Slots whose answer waits until `answer` is called. */
  slow?: readonly string[]
}>

const tick = () => new Promise(done => setTimeout(done, 0))

function tree(options: Options) {
  const ctx = new Context()
  const asked: string[] = []
  const waiting: (() => void)[] = []
  const seen: { here?: Here; of?: (asking: unknown) => UnitRef; withdrawn: number } = {
    withdrawn: 0,
  }
  let flushed = 0
  let retire: (() => unknown) | undefined
  const locality = {
    selfSlot: () => options.self,
    slots: () => options.slots ?? [],
    body: (_topic: string, of: (asking: unknown) => UnitRef, given: Here) => {
      Object.assign(seen, { here: given, of })
      return {
        ask: async (asking: { slot: string }): Promise<Asked<unknown>> => {
          asked.push(asking.slot)
          if (options.slow?.includes(asking.slot)) await new Promise<void>(go => waiting.push(go))
          return options.silent?.includes(asking.slot)
            ? { kind: 'unknown', diagnostic: 'down' }
            : { kind: 'answered', answer: { settled: true } }
        },
        withdraw: () => void (seen.withdrawn += 1),
      }
    },
  }
  const settle = settleOnSlots(ctx, async () => void (flushed += 1))
  return {
    settle,
    asked,
    seen,
    flushed: () => flushed,
    answer: () => waiting.splice(0).forEach(go => go()),
    async arrive() {
      retire = ctx.provide(localityKey)
      ctx.set(localityKey, locality as never)
      await tick()
    },
    async leave() {
      await retire?.()
      await tick()
    },
  }
}

async function arrived(options: Options) {
  const w = tree(options)
  await w.arrive()
  return w
}

describe('the directory settle fans out to every slot', () => {
  it('writes this slot and asks every other one, never itself', async () => {
    const w = await arrived({ self: 'worker-1', slots: ['worker-1', 'worker-2', 'worker-3'] })
    await w.settle()
    expect(w.flushed()).toBe(1)
    expect(w.asked).toEqual(['worker-2', 'worker-3'])
  })

  it('answers another slot by writing what this one holds, and reads only a settled answer', async () => {
    const w = await arrived({ self: 'worker-1', slots: ['worker-1', 'worker-2'] })
    const here = w.seen.here!
    const told = await here.answer({ slot: 'worker-1' })
    expect(told).toEqual({ settled: true })
    expect(w.flushed()).toBe(1)
    expect(
      [told, null, {}, { settled: 'yes' }, 'settled'].map(answer => here.read(answer)),
    ).toEqual([{ settled: true }, undefined, undefined, undefined, undefined])
    expect([{ slot: 'worker-1' }, { slot: 1 }, null, 'worker-1'].map(here.unpackAsking!)).toEqual([
      { slot: 'worker-1' },
      undefined,
      undefined,
      undefined,
    ])
    expect(w.seen.of!({ slot: 'worker-2' })).toEqual({ kind: 'slot', slot: 'worker-2' })
  })

  it('a slot that cannot be asked does not keep the others or this one from writing', async () => {
    const w = await arrived({
      self: 'worker-1',
      slots: ['worker-1', 'worker-2', 'worker-3'],
      silent: ['worker-3'],
    })
    await w.settle()
    expect(w.flushed()).toBe(1)
    expect(w.asked).toEqual(['worker-2', 'worker-3'])
  })

  it('returns only after every other slot answered', async () => {
    const w = await arrived({
      self: 'worker-1',
      slots: ['worker-1', 'worker-2'],
      slow: ['worker-2'],
    })
    let done = false
    const settling = w.settle().then(() => void (done = true))
    await tick()
    expect([done, w.asked]).toEqual([false, ['worker-2']])
    w.answer()
    await settling
    expect(done).toBe(true)
  })

  it('alone, writes only what this process holds and answers for no slot', async () => {
    const w = await arrived({})
    await w.settle()
    expect([w.flushed(), w.asked, w.seen.here]).toEqual([1, [], undefined])
  })

  it('follows the locality: asks the other slots once it comes, and stops once it goes', async () => {
    const w = tree({ self: 'worker-1', slots: ['worker-1', 'worker-2'] })
    await w.settle()
    expect(w.asked).toEqual([])
    await w.arrive()
    await w.settle()
    expect(w.asked).toEqual(['worker-2'])
    await w.leave()
    await w.settle()
    expect([w.flushed(), w.asked, w.seen.withdrawn]).toEqual([3, ['worker-2'], 1])
  })
})
