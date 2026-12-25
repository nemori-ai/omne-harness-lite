import type { PersonInput } from '@omne-harness/computer-contract'
import { describe, expect, it } from 'vitest'
import { HandsLost } from '../src/index.ts'
import { MINUTE, settled, world } from './person-world.ts'

const press: PersonInput = { act: 'down', button: 'left', clicks: 1, x: 5_000, y: 5_000, held: [] }
const word: PersonInput = { act: 'text', text: 'a' }
const given = <T>(value: T) => ({ kind: 'given', value })

function at(all = world()) {
  const use = (window: string, number: number, inputs = [press, word], by = 'tab') =>
    all.desktop.person.use('mine', window, { by, number, inputs })
  return { ...all, use }
}

describe('what a person does in the picture of a window', () => {
  it('reaches it while they have it, and at no other time', async () => {
    const { desktop, hands, begun, use } = at()
    const { key } = await begun()
    expect(await use(key, 1)).toEqual(given('not-operating'))
    await desktop.person.take('mine', key, null)
    expect(await use(key, 2)).toEqual(given('done'))
    await desktop.person.lock('mine', { window: key })
    expect(await use(key, 3)).toEqual(given('not-operating'))
    await desktop.person.unlock('mine', { window: key })
    expect(await use(key, 4, [word])).toEqual(given('done'))
    await desktop.person.giveBack('mine', key, 'done')
    expect(await use(key, 5)).toEqual(given('not-operating'))
    expect(hands.used).toEqual(['7 down text', '7 left', '7 text', '7 left'])
  })

  it('does not reach one that an agent asks for help with, before they take it, nor one under a wider lock', async () => {
    const { desktop, hands, begun, use } = at()
    const { window, key } = await begun()
    await desktop.give('mine', 's', { window: String(window), token: 't', returnAfterMs: null })
    expect(await use(key, 1)).toEqual(given('not-operating'))
    await desktop.person.take('mine', key, null)
    await desktop.person.lock('mine', { app: 'sheet#1' })
    expect(await use(key, 2)).toEqual(given('not-operating'))
    expect(hands.used).toEqual([])
  })

  it('goes after the last key of the agent', async () => {
    const { desktop, hands, begun, act, use } = at()
    const { window, key } = await begun()
    let done = () => {}
    let using: Promise<unknown> = Promise.resolve()
    hands.next = () => {
      hands.next = undefined
      void desktop.person.take('mine', key, null)
      using = use(key, 1)
      return new Promise(end => (done = () => end({ kind: 'sent', kept: true })))
    }
    const acting = act(window)
    await settled()
    expect(hands.used).toEqual([])
    done()
    await acting
    expect(await using).toEqual(given('done'))
    expect(hands.used).toEqual(['7 down text'])
  })

  it('does not go in once they gave it back, though it was sent before that', async () => {
    const { desktop, eyes, hands, begun, use } = at()
    const { key } = await begun()
    await desktop.person.take('mine', key, null)
    const { windows } = eyes
    let told = () => {}
    eyes.windows = async run => {
      await new Promise<void>(done => (told = done))
      return windows(run)
    }
    const using = use(key, 1)
    await settled()
    await desktop.person.giveBack('mine', key, 'done')
    told()
    expect(await using).toEqual(given('not-operating'))
    expect(hands.used).toEqual([])
  })

  it('is not done twice when it is sent again, whoever else sends in between, and has the same fate', async () => {
    const { desktop, hands, begun, use } = at()
    const { key } = await begun()
    await desktop.person.take('mine', key, null)
    let fate = () => {}
    hands.takes = () => new Promise((_, lose) => (fate = () => lose(new HandsLost(false))))
    const [first, again] = [use(key, 1), use(key, 1)].map(one => one.catch(error => error))
    await settled()
    fate()
    expect([await first, await again]).toEqual([new HandsLost(false), new HandsLost(false)])
    hands.takes = async () => 'done'
    expect(await use(key, 1, [word], 'other')).toEqual(given('done'))
    expect(await use(key, 1)).toEqual(given('done'))
    expect(hands.used).toEqual(['7 down text', '7 text'])
  })

  it('that did not go in is said so, and of a window that closed that it is gone', async () => {
    const { desktop, eyes, hands, paper, begun, use } = at()
    const { key } = await begun()
    await desktop.person.take('mine', key, null)
    hands.takes = async () => 'not-taken'
    expect(await use(key, 1)).toEqual(given('not-taken'))
    // Its name went with the helper that gave it; the window is there still, and has another.
    hands.takes = async () => 'gone'
    expect(await use(key, 2)).toEqual(given('not-taken'))
    hands.takes = async () => 'done'
    const { windows } = eyes
    eyes.windows = async run => {
      const all = await windows(run)
      return typeof all === 'string'
        ? all
        : all.map(one => ({ ...one, id: 'new', number: one.number }))
    }
    expect(await use(key, 4)).toEqual(given('done'))
    expect(hands.used.at(-1)).toBe('new down text')
    eyes.windows = windows
    hands.takes = async () => 'gone'
    paper.apps[0]!.windows = []
    expect(await use(key, 5)).toEqual({ kind: 'refused', refusal: { why: 'closed' } })
    expect((await desktop.person.windows('mine')) as unknown).toMatchObject({
      value: { windows: [] },
    })
  })

  it('counts as being at work in it', async () => {
    const { desktop, time, begun, use, read } = at()
    const { window, key } = await begun()
    await desktop.person.take('mine', key, 30 * MINUTE)
    await time.pass(20 * MINUTE)
    await use(key, 1)
    await time.pass(20 * MINUTE)
    expect(await read(window)).toMatchObject({ why: 'with-person' })
    await time.pass(11 * MINUTE)
    expect(await read(window)).toBe('read')
  })
})
