import { describe, expect, it } from 'vitest'
import type { Im } from '../src/index.ts'
import { BREAKS, createWorld, heardOf, hears, inPrivate, TENANT, type World } from './world.ts'

const LI = 'a/private/li'
const li = inPrivate('li', '小李')
const ID = 'asked-1'
const send = (im: Im, target: { person: string } | { group: string } = { person: 'li' }) =>
  im.exchanges.send(TENANT, { id: ID, session: 's', text: '在吗', target })
const outcomeOf = (sent: ReturnType<typeof send>): Promise<string> =>
  sent.then(
    outcome => (outcome.kind === 'done' ? outcome.value.fate : outcome.kind),
    () => 'lost',
  )

/** Runs the same thing with the storage going wrong once, at every call it makes and in every way; answers how many calls there were. */
async function everyBreak(
  run: (world: World, breaks: () => void, at: string) => Promise<number>,
): Promise<number> {
  let most = 0
  for (const how of BREAKS)
    for (let at = 1; at <= 200; at += 1) {
      const world = createWorld()
      const calls = await run(world, () => world.breaks(at, how), `${how}, at call ${String(at)}`)
      if (calls < at) break
      most = Math.max(most, at)
    }
  return most
}

describe('a message, whatever call of the storage goes wrong', () => {
  it.each([
    ['nothing else goes wrong', [], { person: 'li' }],
    ['the answer is lost', ['answer-lost'], { person: 'li' }],
    ['the answer is lost, in a group', ['answer-lost'], { group: 'g' }],
    ['the message is lost', ['post-lost'], { person: 'li' }],
    ['the platform asks for time', ['too-soon'], { person: 'li' }],
    ['the platform refuses', ['refused'], { person: 'li' }],
  ] as const)(
    'goes once at the most, and is never called undone where it went: %s',
    async (_name, faults, target) => {
      const most = await everyBreak(async (world, breaks, at) => {
        world.faults.push(...faults)
        const im = world.starts()
        breaks()
        const outcome = await outcomeOf(send(im, target))
        const calls = world.calls()
        if (outcome === 'unavailable' || outcome === 'refused')
          expect(world.posted, at).toHaveLength(0)
        if (outcome === 'sent') expect(world.posted, at).toHaveLength(1)
        world.breaks(null)
        await world.settles(world.starts())
        expect(world.posted.length, at).toBeLessThanOrEqual(1)
        if (outcome === 'unavailable' || outcome === 'refused')
          expect(world.posted, at).toHaveLength(0)
        const read = await world.store.sending(TENANT, ID)
        const state = read.kind === 'read' ? (read.value?.state ?? 'none') : read.kind
        expect(['none', 'sent', 'refused', 'unsure'], at).toContain(state)
        if (world.posted.length === 1)
          expect(state === 'sent' || world.told.size === 1, `${at}: ${state}`).toBe(true)
        world.breaks(null)
        for (let call = 0; call < calls; call += 1) await world.store.owing(TENANT, world.now())
        return calls
      })
      expect(most).toBeGreaterThanOrEqual(6)
    },
  )
})

describe('a word of a colleague, whatever call of the storage goes wrong', () => {
  const texts = (world: World) => world.textsTo('s').filter(text => text.includes('周四能给'))

  it('is told again by the platform where it was not taken, and reaches the session once', async () => {
    const most = await everyBreak(async (world, breaks, at) => {
      const im = world.starts()
      await send(im)
      const word = heardOf(world, '周四能给', li)
      breaks()
      const isTaken = await hears(im, word).then(
        () => true,
        () => false,
      )
      const calls = world.calls()
      world.breaks(null)
      if (!isTaken) await hears(im, word)
      await world.settles(im, 10_000)
      expect(texts(world), at).toHaveLength(1)
      return calls
    })
    expect(most).toBeGreaterThanOrEqual(2)
  })

  it('reaches the session once though it goes wrong while it is handed over', async () => {
    const most = await everyBreak(async (world, breaks, at) => {
      const im = world.starts()
      await send(im)
      await hears(im, heardOf(world, '周四能给', li))
      world.passes(2_000)
      breaks()
      await im.reconcile(TENANT)
      const calls = world.calls()
      world.breaks(null)
      await world.settles(im, 10_000)
      expect(texts(world), at).toHaveLength(1)
      const kept = await world.store.words(TENANT, LI)
      expect(kept, at).toEqual({ kind: 'read', value: [] })
      return calls
    })
    expect(most).toBeGreaterThanOrEqual(2)
  })

  it('is told of once where the assistant was taken out before anybody read it', async () => {
    const most = await everyBreak(async (world, breaks, at) => {
      const im = world.starts()
      await send(im)
      await hears(im, heardOf(world, '周四能给', li))
      breaks()
      const isDone = await im.hearing.removed(TENANT, 'a', 'dm-li').then(
        () => true,
        () => false,
      )
      const calls = world.calls()
      world.breaks(null)
      if (!isDone) await im.hearing.removed(TENANT, 'a', 'dm-li')
      await world.settles(im, 5_000)
      expect([...world.told.values()], at).toMatchObject([
        { kind: 'left-unanswered', text: '小李：周四能给' },
      ])
      return calls
    })
    expect(most).toBeGreaterThanOrEqual(2)
  })
})

describe('what a person does, whatever call of the storage goes wrong', () => {
  it('stands where it is answered as done, and is not half done where it is not', async () => {
    const most = await everyBreak(async (world, breaks, at) => {
      const im = world.starts()
      await send(im)
      await hears(im, heardOf(world, '周四能给', li))
      breaks()
      const taken = await im.exchanges.takeOver(TENANT, LI)
      const calls = world.calls()
      world.breaks(null)
      const read = await world.store.exchange(TENANT, LI)
      const state = read.kind === 'read' ? read.value?.state : read.kind
      if (taken.kind === 'done') expect(state, at).toBe('taken')
      else expect(taken, at).toEqual({ kind: 'unavailable' })
      await im.exchanges.takeOver(TENANT, LI)
      expect((await im.exchanges.handBack(TENANT, LI)).kind, at).toBe('done')
      await world.settles(im, 5_000)
      expect(
        world.textsTo('s').filter(text => text.includes('周四能给')),
        at,
      ).toHaveLength(1)
      return calls
    })
    expect(most).toBeGreaterThanOrEqual(2)
  })
})
