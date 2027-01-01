import { describe, expect, it } from 'vitest'
import type { Im } from '../src/index.ts'
import { createWorld, Fell, heardOf, hears, inPrivate, TENANT, type World } from './world.ts'

const ASK = {
  id: 'call-1',
  session: 's',
  text: '退货的数什么时候能给？',
  target: { person: 'li' },
} as const
const asks = (im: Im) => im.exchanges.send(TENANT, ASK)

/** Runs the same thing once for every place the process can fall at, and once where it does not. */
async function everywhere(run: (at: number | null) => Promise<World>): Promise<number> {
  const steps = 2 * (await run(null)).steps()
  for (let at = 1; at <= steps; at += 1) await run(at)
  return steps
}

describe('a message, wherever the process falls', () => {
  it.each([
    ['nothing goes wrong', []],
    ['the answer is lost', ['answer-lost']],
    ['the message is lost', ['post-lost']],
    ['the platform asks for time', ['too-soon']],
    ['it asks for time, then the answer is lost', ['too-soon', 'answer-lost']],
  ] as const)('is there once at the most: %s', async (_name, faults) => {
    const steps = await everywhere(async at => {
      const world = createWorld()
      world.faults.push(...faults)
      world.fallsAt(at)
      const first = await world.runs(() => asks(world.starts()))
      const used = world.steps()
      world.fallsAt(null)
      if (first instanceof Fell) {
        const again = world.starts()
        // The same call comes again after the fall, before and after everything was looked after.
        await asks(again)
        await world.settles(again)
        await asks(again)
      } else await world.settles(world.starts())
      expect(world.posted.length, `fell at ${String(at)}`).toBeLessThanOrEqual(1)
      const read = await world.store.sending(TENANT, ASK.id)
      const state = read.kind === 'read' ? read.value?.state : null
      // Nobody is left not knowing: it is there and called sent, or the person was told that nobody can tell.
      if (state === 'sent') expect(world.posted).toHaveLength(1)
      else
        expect([state, [...world.told.values()].map(({ kind }) => kind)]).toEqual([
          'unsure',
          ['unsure'],
        ])
      return { ...world, steps: () => used }
    })
    expect(steps).toBeGreaterThanOrEqual(8)
  })
})

describe('a word of a colleague, wherever the process falls', () => {
  it('reaches the session that asked, once', async () => {
    const steps = await everywhere(async at => {
      const world = createWorld()
      const first = world.starts()
      await asks(first)
      const word = heardOf(world, '周四能给', inPrivate('li', '小李'))
      let isTaken = false
      world.fallsAt(at)
      const ran = await world.runs(async () => {
        await hears(first, word)
        isTaken = true
        world.passes(2_000)
        await first.reconcile(TENANT)
      })
      const used = world.steps()
      world.fallsAt(null)
      const next = ran instanceof Fell ? world.starts() : first
      // The platform tells again of what it was not told had arrived; and sometimes of what had.
      await hears(next, word)
      if (isTaken) await hears(next, word)
      await world.settles(next, 20_000)
      const texts = world.textsTo('s').filter(text => text.includes('周四能给'))
      expect(texts, `fell at ${String(at)}`).toHaveLength(1)
      const kept = await world.store.words(TENANT, 'a/private/li')
      expect(kept).toEqual({ kind: 'read', value: [] })
      return { ...world, steps: () => used }
    })
    expect(steps).toBeGreaterThan(6)
  })

  it('opens one conversation to answer from, reaches it once, and calls off the draft written before it', async () => {
    const steps = await everywhere(async at => {
      const world = createWorld()
      const first = world.starts()
      world.flags.brief = true
      const asked = heardOf(world, '合同录到哪了', { id: 'C:q1', addressed: 'yes' })
      const more = heardOf(world, '我问的是杭州', { topic: 'q1' })
      const draftWaits = () => {
        for (const session of world.rooms.keys()) world.rounds.set(session, 'waits')
      }
      world.fallsAt(at)
      const ran = await world.runs(async () => {
        await hears(first, asked)
        await world.settles(first, 4_000)
        world.reads()
        draftWaits()
        await hears(first, more)
        await world.settles(first, 4_000)
      })
      const used = world.steps()
      world.fallsAt(null)
      const next = ran instanceof Fell ? world.starts() : first
      // The platform tells again of what it was not told had arrived.
      await hears(next, asked)
      await hears(next, more)
      await world.settles(next, 20_000)
      expect(world.rooms.size, `fell at ${String(at)}`).toBe(1)
      const [session = ''] = world.rooms.keys()
      const texts = world.textsTo(session)
      for (const text of ['合同录到哪了', '我问的是杭州'])
        expect(
          texts.filter(each => each.includes(text)),
          `fell at ${String(at)}`,
        ).toHaveLength(1)
      expect(world.rounds.size, `a draft left over from ${String(at)}`).toBe(0)
      return { ...world, steps: () => used }
    })
    expect(steps).toBeGreaterThan(12)
  })

  it('is not called taken when it could not be written down', async () => {
    const world = createWorld()
    const im = world.starts()
    await asks(im)
    const { write } = world.store
    world.store.write = () => Promise.resolve({ kind: 'rolled-back' })
    const broken = world.starts()
    const word = heardOf(world, '在', inPrivate('li'))
    await expect(hears(broken, word)).rejects.toThrow('could not be written down')
    world.store.write = write
    await hears(world.starts(), word)
    await world.settles(im, 5_000)
    expect(world.textsTo('s')).toHaveLength(1)
  })
})
