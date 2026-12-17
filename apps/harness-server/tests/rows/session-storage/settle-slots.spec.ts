import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { localityKey, type Asked } from '../../../src/locality/index.ts'
import { settleOnSlots } from '../../../src/rows/session-storage/settle-slots.ts'

type Here = Readonly<{
  answer(asking: unknown): Promise<unknown>
  unpackAsking?(raw: unknown): unknown
  read(answer: unknown): unknown
}>

async function tree(
  options: Readonly<{ self?: string; slots?: readonly string[]; silent?: readonly string[] }>,
) {
  const ctx = new Context()
  const asked: string[] = []
  let here: Here | undefined
  let flushed = 0
  ctx.provide(localityKey)
  ctx.set(localityKey, {
    selfSlot: () => options.self,
    slots: () => options.slots ?? [],
    body: (_topic: string, _of: unknown, given: Here) => {
      here = given
      return {
        ask: async (asking: { slot: string }): Promise<Asked<unknown>> => {
          asked.push(asking.slot)
          return options.silent?.includes(asking.slot)
            ? { kind: 'unknown', diagnostic: 'down' }
            : { kind: 'answered', answer: { settled: true } }
        },
        withdraw: () => undefined,
      }
    },
  } as never)
  const settle = settleOnSlots(ctx, async () => void (flushed += 1))
  await new Promise(done => setTimeout(done, 0))
  return { settle, asked, flushed: () => flushed, here: () => here }
}

describe('the directory settle fans out to every slot', () => {
  it('writes this slot and asks every other one, never itself', async () => {
    const w = await tree({ self: 'worker-1', slots: ['worker-1', 'worker-2', 'worker-3'] })
    await w.settle()
    expect(w.flushed()).toBe(1)
    expect(w.asked).toEqual(['worker-2', 'worker-3'])
  })

  it('answers another slot by writing what this one holds', async () => {
    const w = await tree({ self: 'worker-1', slots: ['worker-1', 'worker-2'] })
    const told = await w.here()?.answer({ slot: 'worker-1' })
    expect(told).toEqual({ settled: true })
    expect(w.flushed()).toBe(1)
    expect(w.here()?.read(told)).toEqual({ settled: true })
    expect(w.here()?.unpackAsking?.({ slot: 'worker-1' })).toEqual({ slot: 'worker-1' })
    expect(w.here()?.unpackAsking?.({ slot: 1 })).toBeUndefined()
  })

  it('a slot that cannot be asked does not keep the others or this one from writing', async () => {
    const w = await tree({
      self: 'worker-1',
      slots: ['worker-1', 'worker-2', 'worker-3'],
      silent: ['worker-3'],
    })
    await w.settle()
    expect(w.flushed()).toBe(1)
    expect(w.asked).toEqual(['worker-2', 'worker-3'])
  })

  it('alone, writes only what this process holds', async () => {
    const w = await tree({})
    await w.settle()
    expect(w.flushed()).toBe(1)
    expect(w.asked).toEqual([])
  })
})
