import { describe, expect, it } from 'vitest'
import type { Im } from '../src/index.ts'
import { createWorld, GROUP, heardOf, hears, inPrivate, TENANT, type World } from './world.ts'

const LI = 'a/private/li'
const li = inPrivate('li', '小李')
let calls = 0
const id = () => `t-${String((calls += 1))}`
const send = (im: Im, more: Partial<Parameters<Im['exchanges']['send']>[1]> = {}) =>
  im.exchanges.send(TENANT, {
    id: id(),
    session: 's',
    text: '在吗',
    target: { person: 'li' },
    ...more,
  })
const follow = (im: Im, text: string) =>
  im.exchanges.follow(TENANT, { id: id(), session: 's', text, exchange: LI })
const now = async (world: World, exchange = LI) => {
  const read = await world.store.exchange(TENANT, exchange)
  if (read.kind !== 'read' || read.value === null) throw new Error('no such exchange')
  return read.value
}
const toS = (world: World) => world.textsTo('s').join('\n')

describe('one message', () => {
  it('goes once though the same call comes twice at once, or it is looked after meanwhile', async () => {
    const world = createWorld()
    const im = world.starts()
    const both = { id: id() }
    const [first, second] = await Promise.all([send(im, both), send(im, both)])
    expect([first, second]).toMatchObject([
      { value: { fate: 'sent' } },
      { value: { fate: 'sent' } },
    ])
    expect(world.posted).toHaveLength(1)
    world.faults.push('too-soon')
    world.hooks.waits = () => im.reconcile(TENANT)
    expect(await follow(im, '等一等')).toMatchObject({ value: { fate: 'sent' } })
    expect(world.posted).toHaveLength(2)
    expect(world.inbox.size).toBe(0)
  })

  it('that has to wait for long is sent later, when it is due, and the session is told', async () => {
    const world = createWorld({ waitMs: 2_999 })
    const im = world.starts()
    world.faults.push('too-soon')
    expect(await send(im)).toMatchObject({ value: { fate: 'waiting' } })
    world.passes(2_900)
    await im.reconcile(TENANT)
    expect(world.posted).toHaveLength(0)
    world.passes(200)
    await im.reconcile(TENANT)
    expect(world.posted).toHaveLength(1)
    expect(toS(world)).toContain('did arrive')
  })

  it('that waits does not go after a new word, and nobody is told that it went', async () => {
    const world = createWorld({ waitMs: 1_000 })
    const im = world.starts()
    world.faults.push('too-soon')
    await send(im)
    await hears(im, heardOf(world, '先说一句', li))
    await world.settles(im, 10_000)
    expect(world.posted).toHaveLength(0)
    expect(toS(world)).not.toContain('arrive')
  })

  it('is looked for by its words where the platform does not give the numbers back', async () => {
    const world = createWorld()
    const im = world.starts()
    world.flags.hidesMarks = true
    await send(im)
    world.faults.push('answer-lost')
    expect(await follow(im, '回执丢了的')).toMatchObject({ value: { fate: 'sent' } })
    expect(world.posted).toHaveLength(2)
  })

  it('whose fate nobody can tell is told of, to the person and to the session, with its words', async () => {
    const world = createWorld()
    const im = world.starts()
    world.faults.push('post-lost')
    expect(await send(im)).toMatchObject({ value: { fate: 'unknown' } })
    await world.settles(im, 60_000)
    expect([...world.told.values()]).toMatchObject([{ kind: 'unsure', who: '', place: '小李' }])
    expect([...world.told.values()][0]?.text).toContain('在吗')
    expect(toS(world)).toContain('Nobody can tell')
    expect([...world.inbox.keys()]).toEqual([expect.stringMatching(/^im\/fate\/t-/u)])
  })

  it('that is refused leaves the talk as it is, and so does one that may not leave now', async () => {
    const world = createWorld()
    const im = world.starts()
    await send(im)
    world.faults.push('refused')
    expect((await follow(im, '不许')).kind).toBe('refused')
    world.flags.mayLeave = false
    expect(await follow(im, '走不了')).toMatchObject({
      reason: { reason: 'nothing may leave now' },
    })
    expect(await now(world)).toMatchObject({ state: 'talking' })
  })
})

describe('what is counted', () => {
  it('of a private talk: its place once it is known, and who reads it from outside', async () => {
    const world = createWorld()
    const im = world.starts()
    await send(im)
    expect(await now(world)).toMatchObject({
      place: { id: 'dm-li', name: '小李' },
      topic: null,
      outsiders: false,
      introduced: true,
    })
    await hears(im, heardOf(world, '同事', li))
    expect((await now(world)).outsiders).toBe(false)
    const outside = async (kind: 'outsider' | 'unknown') => {
      const other = createWorld()
      const next = other.starts()
      await send(next)
      await hears(next, heardOf(other, '外人', { ...li, from: { id: 'li', name: '小李', kind } }))
      await hears(next, heardOf(other, '同事', li))
      return (await now(other)).outsiders
    }
    expect([await outside('outsider'), await outside('unknown')]).toEqual([true, true])
  })

  it('never goes back in time where words come out of their order', async () => {
    const world = createWorld()
    const im = world.starts()
    await send(im)
    const early = heardOf(world, '早说的', li)
    world.passes(1_000)
    const late = heardOf(world, '晚说的', li)
    await hears(im, late)
    expect((await now(world)).lastAt).toBe(late.at)
    await hears(im, early)
    expect((await now(world)).lastAt).toBe(late.at)
  })

  it('does not wait for a time that is still to come where a clock there runs ahead', async () => {
    const world = createWorld()
    const im = world.starts()
    await send(im)
    const at = new Date(Date.parse(world.now()) + 8 * 3_600_000).toISOString()
    await hears(im, { ...heardOf(world, '周四能给', li), at })
    expect((await now(world)).lastAt).toBe(world.now())
    world.passes(2_000)
    await im.reconcile(TENANT)
    expect(world.textsTo('s')).toEqual([expect.stringContaining('周四能给')])
  })

  it('of the pages of talks: each once, to the last', async () => {
    const world = createWorld()
    const im = world.starts()
    for (const person of ['p1', 'p2', 'p3']) await send(im, { target: { person } })
    const seen: string[] = []
    let before: string | null = null
    for (let page = 0; page < 5; page += 1) {
      const read = await im.exchanges.page(TENANT, before, 2)
      if (read.kind !== 'done') throw new Error(read.kind)
      seen.push(...read.value.exchanges.map(each => each.with?.id ?? ''))
      before = read.value.before
      if (before === null) break
    }
    expect(seen.toSorted()).toEqual(['p1', 'p2', 'p3'])
    expect(await im.exchanges.sessions(TENANT, 'work')).toMatchObject({ value: ['s'] })
  })
})

describe('who is heard', () => {
  it('is nobody of our own, no bot, and nobody twice', async () => {
    const world = createWorld()
    const im = world.starts()
    await send(im)
    const from = (kind: 'bot' | 'colleague', who: string) => ({ id: who, name: who, kind })
    await hears(im, heardOf(world, '自己', { ...li, from: from('colleague', 'bot') }))
    await hears(im, heardOf(world, '机器', { ...li, from: from('bot', 'li') }))
    const word = heardOf(world, '一次', li)
    await hears(im, word)
    await hears(im, word)
    expect((await now(world)).heard).toBe(1)
  })

  it('is told of late where nobody was asked, and as ever where the person had asked', async () => {
    const world = createWorld()
    const im = world.starts()
    await send(im)
    const asked = heardOf(world, '隔了一夜', li)
    const other = heardOf(world, '别的事', { ...inPrivate('p1', '陈晨'), addressed: 'yes' })
    world.passes(7_200_001)
    await hears(im, asked)
    await hears(im, other)
    await world.settles(im, 5_000)
    expect(toS(world)).toContain('隔了一夜')
    expect([...world.told.values()]).toMatchObject([{ kind: 'late', who: '陈晨', text: '别的事' }])
  })

  it('in the open of a group opens the thread their next word hangs on', async () => {
    const world = createWorld()
    const im = world.starts()
    world.flags.brief = true
    const word = heardOf(world, '助理在吗', { id: 'g:17.5', addressed: 'yes' })
    await hears(im, word)
    await hears(im, heardOf(world, '接着说', { place: GROUP, topic: '17.5' }))
    await hears(im, heardOf(world, '别的话题', { place: GROUP, topic: '18.5' }))
    expect((await now(world, 'a/group/g/topic/17.5')).heard).toBe(2)
  })
})

describe('a session that cannot say whether it was told', () => {
  it('is told again until it can, and the words stay kept till then', async () => {
    const world = createWorld()
    const im = world.starts()
    await send(im)
    await hears(im, heardOf(world, '周四能给', li))
    world.flags.talksAway = true
    await world.settles(im, 10_000)
    expect(world.inbox.size).toBe(0)
    expect(await now(world)).toMatchObject({ given: 0, handing: 1 })
    world.flags.talksAway = false
    await world.settles(im, 5_000)
    expect(toS(world).split('周四能给')).toHaveLength(2)
  })
})

describe('a change of a word', () => {
  it('goes in as it is told where the session has the word, and is nothing once the talk is over', async () => {
    const world = createWorld()
    const im = world.starts()
    await send(im)
    const word = heardOf(world, '原话', li)
    await hears(im, word)
    await world.settles(im, 5_000)
    await hears(im, heardOf(world, '', { ...li, kind: 'withdrawn', of: word.id }))
    await world.settles(im, 5_000)
    expect(toS(world)).toContain('<withdrawn by="小李"')
    world.reads()
    await im.exchanges.finish(TENANT, LI, 's')
    const before = world.inbox.size
    await hears(im, heardOf(world, '改了', { ...li, kind: 'edited', of: word.id }))
    await world.settles(im, 5_000)
    expect(world.inbox.size).toBe(before)
    expect((await now(world)).state).toBe('over')
  })
})

describe('a talk that was stopped', () => {
  it('goes back only where the assistant is in the group again, and says so where it cannot tell', async () => {
    const world = createWorld()
    const im = world.starts()
    const sent = await send(im, { target: { group: 'g' } })
    const exchange = sent.kind === 'done' ? sent.value.exchange.id : ''
    await im.hearing.removed(TENANT, 'a', 'g')
    world.flags.isOut = true
    expect(await im.exchanges.handBack(TENANT, exchange)).toMatchObject({
      reason: { why: 'cause-stands' },
    })
    world.flags.isOut = false
    expect((await im.exchanges.handBack(TENANT, exchange)).kind).toBe('done')
    expect((await now(world, exchange)).state).toBe('talking')
  })

  it('stays as it is where it is taken over, handed back or ended once more', async () => {
    const world = createWorld()
    const im = world.starts()
    await send(im)
    await im.exchanges.takeOver(TENANT, LI)
    const { version } = await now(world)
    expect((await im.exchanges.takeOver(TENANT, LI)).kind).toBe('done')
    expect((await now(world)).version).toBe(version)
    expect(await im.exchanges.takeOver(TENANT, 'a/private/nobody')).toMatchObject({
      reason: { kind: 'no-such-exchange' },
    })
  })
})
