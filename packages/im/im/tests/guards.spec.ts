import { describe, expect, it } from 'vitest'
import type { Exchange, Heard } from '@omne-harness/im-contract'
import { beginsThread } from '../src/heeding.ts'
import type { Im } from '../src/index.ts'
import {
  BRIEF,
  createWorld,
  GROUP,
  heardOf,
  hears,
  inPrivate,
  TENANT,
  type World,
} from './world.ts'

const { version: _version, id: _id, at: _at, ...GIVEN } = BRIEF
const world = createWorld()
const call = (more: Partial<Heard> = {}) => heardOf(world, '在吗', { addressed: 'yes', ...more })
const had = (kind: 'reply' | 'work', state: Exchange['state']) =>
  ({ state, home: { kind, session: 's' } }) as Exchange

describe('a question of its own', () => {
  it('is one that names the assistant in the open of a group with threads', () => {
    expect(beginsThread(call(), true, null)).toBe(true)
    for (const state of ['talking', 'taken', 'stopped', 'over'] as const)
      expect(beginsThread(call(), true, had('reply', state))).toBe(true)
    expect(beginsThread(call(), true, had('work', 'over'))).toBe(true)
  })

  it.each([
    ['there are no threads', call(), false, null],
    ['it is a change', call({ kind: 'edited', of: 'x' }), true, null],
    ['it is private', call(inPrivate('li')), true, null],
    ['it hangs on a thread', call({ topic: 't' }), true, null],
    ['it quotes another', call({ quotes: 'q' }), true, null],
    ['it names nobody', call({ addressed: 'no' }), true, null],
    ['it may be what the person asked for', call(), true, had('work', 'talking')],
    ['the person has what they asked', call(), true, had('work', 'taken')],
  ] as const)('is none where %s', (_why, heard, hasTopics, found) => {
    expect(beginsThread(heard, hasTopics, found)).toBe(false)
  })
})

const goesOn = async (at: World, im: Im) => {
  at.passes(2_000)
  await im.reconcile(TENANT)
}
const all = async (im: Im) => {
  const page = await im.exchanges.page(TENANT, null, 50)
  return page.kind === 'done' ? page.value.exchanges : []
}

describe('one note among several', () => {
  async function both() {
    const at = createWorld()
    const im = at.starts()
    await im.briefs.put(TENANT, { ...GIVEN, version: 0 })
    await im.briefs.put(TENANT, { ...GIVEN, whom: { person: 'li' }, name: '小李', version: 0 })
    await hears(im, heardOf(at, '录到哪了', { id: 'C:q1', addressed: 'yes', place: GROUP }))
    await hears(im, heardOf(at, '在吗', inPrivate('li', '小李')))
    await goesOn(at, im)
    return { at, im }
  }

  it('taken away ends what it covers, and nothing else', async () => {
    const { im } = await both()
    await im.briefs.remove(TENANT, BRIEF.id, 1)
    const states = (await all(im)).map(({ place, state }) => `${place.kind}: ${state}`)
    expect(states.toSorted()).toEqual(['group: stopped', 'private: talking'])
  })

  it('that now shows something else calls off the draft of the conversation from before, and opens one more', async () => {
    const { at, im } = await both()
    const inGroup = async () =>
      (await all(im)).find(({ place }) => place.kind === 'group')?.home?.session ?? ''
    const before = await inGroup()
    at.reads()
    at.rounds.set(before, 'waits')
    for (const shows of [
      { ...BRIEF.shows!, instance: 'i2' },
      { ...BRIEF.shows!, workspace: 'w2', instance: 'i2' },
    ]) {
      const list = await im.briefs.list(TENANT)
      const held = list.kind === 'read' ? list.value.find(({ id }) => id === BRIEF.id) : undefined
      const was = await inGroup()
      const put = await im.briefs.put(TENANT, { ...GIVEN, shows, version: held?.version ?? 0 })
      expect(put).toMatchObject({ kind: 'put', brief: { version: (held?.version ?? 0) + 1 } })
      await hears(im, heardOf(at, '还有呢', { topic: 'q1' }))
      await goesOn(at, im)
      expect(await inGroup()).not.toBe(was)
      expect(at.rooms.get(await inGroup())).toMatchObject({ shows })
    }
    expect(at.calledOff).toEqual([before])
    expect(at.rooms.size).toBe(4)
  })
})

describe('what was said too long ago', () => {
  it('to a conversation that answers waits there: picked, that same one drafts it', async () => {
    const at = createWorld()
    const im = at.starts()
    await im.briefs.put(TENANT, { ...GIVEN, version: 0 })
    await hears(im, heardOf(at, '录到哪了', { id: 'C:q1', addressed: 'yes' }))
    await goesOn(at, im)
    const [first] = await all(im)
    const since = at.now()
    at.passes(3 * 3_600_000)
    await hears(im, heardOf(at, '还有宁波', { topic: 'q1', at: since }))
    expect(await all(im)).toMatchObject([{ state: 'stopped', why: 'late', home: first?.home }])
    await im.exchanges.handBack(TENANT, first?.id ?? '')
    await at.settles(im, 5_000)
    expect(at.rooms.size).toBe(1)
    expect(at.textsTo(first?.home?.session ?? '')[1]).toContain('还有宁波')
  })
})

describe('a word taken back', () => {
  it('before anybody read it is gone with its words and files, and the session hears nothing of it', async () => {
    const at = createWorld()
    const im = at.starts()
    await im.briefs.put(TENANT, { ...GIVEN, version: 0 })
    const files = [{ name: '底价.xlsx', type: 'xlsx' }]
    await hears(im, heardOf(at, '录到哪了', { id: 'C:q1', addressed: 'yes' }))
    await hears(im, heardOf(at, '说漏嘴了', { id: 'C:q2', topic: 'q1', files }))
    const back = { id: 'C:q2/gone', kind: 'withdrawn', of: 'C:q2', topic: 'q1' } as const
    await hears(im, heardOf(at, '', back))
    await goesOn(at, im)
    const session = (await all(im))[0]?.home?.session ?? ''
    const told = at.textsTo(session).join('\n')
    expect(told).toContain('录到哪了')
    expect(told).not.toMatch(/说漏嘴了|底价/u)
  })
})
