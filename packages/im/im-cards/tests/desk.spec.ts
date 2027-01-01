import { describe, expect, it } from 'vitest'
import { cardOf, createWorld, heard, T, THERE, USE } from './world.ts'

const MINE = `${THERE}/U1`
async function asked(...these: Parameters<ReturnType<typeof createWorld>['waits']>) {
  const world = createWorld()
  world.bound.set(MINE, T)
  const close = await world.opens()
  await world.waits(...(these.length === 0 ? [cardOf()] : these))
  return { ...world, close }
}
const labels = (world: Pick<ReturnType<typeof createWorld>, 'shown'>, message: string) =>
  world.shown(message)?.buttons.map(({ label }) => label)

describe('a card that waits', () => {
  it('is put before the person once, with all of its words, and pressed it is decided and closed', async () => {
    const world = await asked()
    await world.changed()
    await world.passes(60_000)
    expect(world.messages.size).toBe(1)
    expect(world.shown('D1:1')).toMatchObject({ text: cardOf().words, person: 'U1' })
    expect(labels(world, 'D1:1')).toEqual(['放行这一次', '拒绝'])
    await world.press('D1:1', 'once')
    expect(world.state.decisions).toEqual([{ by: 'U1', card: 'c1', revision: '1', said: 'once' }])
    expect(world.shown('D1:1')).toMatchObject({
      text: expect.stringMatching(/报价周四能给吗？[^]*定了：once/u),
      buttons: [],
    })
    expect(world.state.said).toEqual([])
  })

  it('that comes later is put too, beside one that waits already', async () => {
    const world = await asked()
    await world.waits(cardOf({ card: 'c2', words: '第二件' }))
    await world.changed()
    expect([...world.messages.values()].map(({ text }) => text)).toEqual([cardOf().words, '第二件'])
  })

  it('is answered with the words of whoever hangs a reply on it', async () => {
    const world = await asked()
    const reply = heard('改到周五', { quotes: 'D1:1' })
    expect(await world.person.readsAs(T, 'a', reply)).toEqual({ kind: 'read', value: 'card' })
    const who = { platform: THERE, account: 'U1' }
    await world.person.takes(T, 'card', { account: 'a', who, heard: reply })
    expect(world.state.decisions).toMatchObject([{ said: '改到周五' }])
    expect(world.shown('D1:1')?.buttons).toEqual([])
    const other = heard('随便说说', { quotes: 'D1:9' })
    expect(await world.person.readsAs(T, 'a', other)).toEqual({ kind: 'read', value: null })
  })

  it('only says that something waits where not all of it can be shown', async () => {
    const long = cardOf({ card: 'long', words: '长'.repeat(4_001) })
    const unread = cardOf({ card: 'unread', words: null })
    const inApp = cardOf({ card: 'in-app', options: [] })
    const world = await asked(long, unread, inApp)
    const faces = [...world.messages.values()]
    expect(faces).toHaveLength(3)
    for (const { text, buttons } of faces)
      expect([text, buttons]).toEqual(['有一件事要你在应用里定。', []])
  })

  it('is not answered by a word hung on no more than the reminder of it', async () => {
    const world = await asked(cardOf({ words: null }))
    const reply = heard('收到，晚点看', { quotes: 'D1:1' })
    expect(await world.person.readsAs(T, 'a', reply)).toEqual({ kind: 'read', value: null })
  })

  it('is not put before anybody while nobody is bound there, and is once somebody is', async () => {
    const world = createWorld()
    const close = await world.opens()
    await world.waits(cardOf())
    expect(world.messages.size).toBe(0)
    world.codes.set('ACDE3467', { tenant: T, late: false })
    await world.sends('ACDE3467')
    await world.settled()
    expect(labels(world, 'D1:1')).toHaveLength(2)
    await close()
    expect([world.watchers.size, world.timers.size]).toEqual([0, 0])
  })
})

describe('a press', () => {
  it('of somebody else decides nothing, and the card still waits', async () => {
    const world = await asked()
    await world.press('D1:1', 'once', { from: 'U2' })
    expect(world.state.decisions).toEqual([])
    expect(world.state.said).toEqual(['U2: 这张卡只认绑着的本人点。'])
    expect(labels(world, 'D1:1')).toHaveLength(2)
  })

  it('in a group is not even looked at', async () => {
    const world = await asked()
    await world.press('D1:1', 'once', { place: { id: 'C1', kind: 'group' } })
    expect([world.state.gives, world.state.said]).toEqual([0, []])
  })

  it('on a draft that was replaced says so, closes that one, and the new one waits', async () => {
    const world = await asked()
    const old = `${world.shown('D1:1')?.mark ?? ''}:once`
    world.kept.set('c1', { card: cardOf({ revision: '2', words: '新稿子' }), decided: null })
    await world.press('D1:1', 'once', { value: old })
    await world.settled()
    expect(world.state.decisions).toEqual([])
    expect(world.state.said[0]).toContain('作废')
    expect(world.shown('D1:1')).toMatchObject({ buttons: [] })
    expect(world.shown('D1:2')).toMatchObject({ text: '新稿子' })
    expect(labels(world, 'D1:2')).toHaveLength(2)
  })

  it('that comes again is the same decision, and says nothing new', async () => {
    const world = await asked()
    const press = `${world.shown('D1:1')?.mark ?? ''}:once`
    await world.press('D1:1', 'once', { value: press })
    await world.press('D1:1', 'once', { value: press })
    expect(world.state.decisions).toHaveLength(1)
    expect(world.state.said).toEqual([])
  })

  it('whose answer got lost is given again under the same name until it is known', async () => {
    const world = await asked()
    world.state.lost = 2
    await world.press('D1:1', 'once')
    expect([world.state.gives, world.state.decisions.length]).toEqual([3, 1])
    expect(world.shown('D1:1')?.buttons).toEqual([])
  })

  it('after the account was taken off decides nothing, though the buttons are still there', async () => {
    const world = await asked()
    world.bound.clear()
    await world.press('D1:1', 'once')
    expect(world.state.decisions).toEqual([])
    expect(world.state.said).toHaveLength(1)
  })

  it('has to come again while what is kept cannot be read', async () => {
    const world = await asked()
    const card = world.store.card
    Object.assign(world.store, { card: async () => ({ kind: 'unavailable' }) })
    await expect(world.press('D1:1', 'once')).rejects.toThrow()
    Object.assign(world.store, { card })
    await world.press('D1:1', 'once')
    expect(world.state.decisions).toHaveLength(1)
  })

  it('or a word hung on a card has to come again while the cards are not at hand, and is never let go in silence', async () => {
    const world = await asked()
    const press = `${world.shown('D1:1')?.mark ?? ''}:once`
    await world.close()
    await expect(world.press('D1:1', 'once', { value: press })).rejects.toThrow()
    const reply = heard('改到周五', { quotes: 'D1:1' })
    expect(await world.person.readsAs(T, 'a', reply)).toEqual({ kind: 'unavailable' })
    expect(await world.person.readsAs(T, 'a', heard('随便说说'))).toMatchObject({ value: null })
  })

  it('on what nobody here put there is told to go to the application', async () => {
    const world = await asked()
    await world.press('D1:1', 'once', { value: 'made-up:once' })
    expect(world.state.gives).toBe(0)
    expect(world.state.said[0]).toContain('认不得')
  })
})

describe('the buttons', () => {
  it('are taken away when it is decided elsewhere', async () => {
    const world = await asked()
    world.kept.set('c1', { card: cardOf(), decided: '放行这一次' })
    await world.changed()
    expect(world.shown('D1:1')).toMatchObject({
      text: expect.stringContaining('定了：放行这一次'),
      buttons: [],
    })
  })

  it('are taken away within a minute after the account was taken off, and bound again it is shown anew', async () => {
    const world = await asked()
    world.bound.clear()
    await world.passes(60_000)
    expect(world.shown('D1:1')).toMatchObject({
      text: expect.stringContaining('已经解绑'),
      buttons: [],
    })
    world.codes.set('ACDE3467', { tenant: T, late: false })
    await world.sends('ACDE3467')
    await world.settled()
    expect(labels(world, 'D1:2')).toHaveLength(2)
  })
})

describe('putting a card', () => {
  it('whose answer is lost is not done again, and a press on it still counts', async () => {
    const world = createWorld()
    world.bound.set(MINE, T)
    world.state.answer = { kind: 'unknown', reason: 'no-answer' }
    await world.opens()
    await world.waits(cardOf())
    await world.passes(600_000)
    expect(world.state.puts).toBe(1)
    const [kept] = world.cardsKept()
    expect(kept?.state).toBe('unsure')
    await world.press('D1:7', 'once', { value: `${kept?.mark ?? ''}:once` })
    expect(world.state.decisions).toHaveLength(1)
  })

  it.each([
    [{ kind: 'found', id: 'D1:7', place: 'D1', topic: null }, 'shown'],
    [{ kind: 'not-there' }, 'unsure'],
  ] as const)('that fell half way is looked for and never done again: %o', async (find, state) => {
    const world = createWorld()
    world.bound.set(MINE, T)
    world.kept.set('c1', { card: cardOf(), decided: null })
    await world.store.write(T, {
      card: {
        mark: 'k0',
        account: USE.account,
        card: 'c1',
        revision: '1',
        person: 'U1',
        buttons: true,
        state: 'putting',
        isLetGo: false,
        message: null,
        text: '报价周四能给吗？',
        at: '2027-01-01T00:00:00.000Z',
      },
    })
    world.state.find = find
    await world.opens()
    expect(world.state.puts).toBe(0)
    expect(world.cardsKept()).toMatchObject([{ state }])
    expect(await world.person.asks(T, 'a')).toEqual({
      kind: 'read',
      value: state === 'shown' ? ['D1:7'] : [],
    })
  })

  it('that is refused is over there, and the card waits in the application', async () => {
    const world = createWorld()
    world.bound.set(MINE, T)
    world.state.answer = { kind: 'refused', reason: 'cannot_dm_bot', gone: false }
    await world.opens()
    await world.waits(cardOf())
    await world.passes(600_000)
    expect(world.state.puts).toBe(1)
    // The words are kept no longer than the card can still be answered.
    expect(world.cardsKept()).toMatchObject([{ state: 'ended', text: '' }])
  })

  it.each([
    ['nobody is reached', { kind: 'refused', reason: 'unreachable', gone: false }, false],
    ['it is too soon', { kind: 'too-soon', afterMs: 1 }, false],
    ['nothing may leave', null, true],
  ] as const)('that did not go goes as soon as it can, once: %s', async (_why, answer, isShut) => {
    const world = createWorld()
    world.bound.set(MINE, T)
    Object.assign(world.state, { answer, isShut })
    await world.opens()
    await world.waits(cardOf())
    await world.passes(60_000)
    expect(world.cardsKept()).toMatchObject([{ state: 'owed' }])
    expect(world.messages.size).toBe(0)
    Object.assign(world.state, { answer: null, isShut: false })
    await world.passes(60_000)
    await world.passes(60_000)
    expect(world.messages.size).toBe(1)
    expect(world.cardsKept()).toMatchObject([{ state: 'shown', message: expect.any(String) }])
    await world.press([...world.messages.keys()][0] ?? '', 'once')
    expect(world.state.decisions).toHaveLength(1)
  })

  it('whose ending could not be written is looked for by its mark, and not done again', async () => {
    const world = createWorld()
    world.bound.set(MINE, T)
    const write = world.store.write
    let writes = 0
    Object.assign(world.store, {
      write: (...given: Parameters<typeof write>) =>
        (writes += 1) === 2 ? Promise.resolve({ kind: 'unknown' }) : write(...given),
    })
    world.state.find = { kind: 'found', id: 'D1:1', place: 'D1', topic: null }
    await world.opens()
    await world.waits(cardOf())
    await world.passes(5_000)
    expect(world.state.puts).toBe(1)
    expect(world.cardsKept()).toMatchObject([{ state: 'shown', message: 'D1:1' }])
  })

  it('keeps the message that was pressed, whatever it knew of it before', async () => {
    const world = createWorld()
    world.bound.set(MINE, T)
    world.state.answer = { kind: 'unknown', reason: 'no-answer' }
    await world.opens()
    await world.waits(cardOf())
    const mark = world.cardsKept()[0]?.mark ?? ''
    await Promise.all([
      world.press('D1:7', 'once', { value: `${mark}:once` }),
      world.changed(),
      world.changed(),
    ])
    await world.settled()
    expect(world.cardsKept()).toMatchObject([{ state: 'ended', message: 'D1:7', text: '' }])
  })

  it('goes on once what waits can be read again', async () => {
    const world = createWorld()
    world.bound.set(MINE, T)
    world.state.isAway = true
    await world.opens()
    await world.waits(cardOf())
    expect(world.messages.size).toBe(0)
    world.state.isAway = false
    await world.passes(5_000)
    expect(world.messages.size).toBe(1)
  })
})
