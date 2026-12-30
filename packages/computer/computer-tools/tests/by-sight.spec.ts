import type { HandAnswer } from '@omne-harness/computer'
import { seen } from '@omne-harness/computer/testing'
import { describe, expect, it } from 'vitest'
import { notes, world } from './support.ts'

const grid = () => ({
  ...notes(),
  windows: [
    {
      id: '7',
      title: 'Plan',
      elements: [
        seen('b', 'text field', 'City', 'Lisbon'),
        seen('g', 'cell', 'B2', '7'),
        seen('p', 'password field', 'Password'),
        { ...seen('x', 'cell', 'C2'), states: ['disabled'] },
      ],
    },
  ],
})
async function opened(answers: (step: string) => HandAnswer | undefined = () => undefined) {
  const of = world([grid()])
  const { text } = await of.call('open', { app: 'Notes' })
  const window = /window=(w\S+)/u.exec(text)![1]!
  of.hands.next = step => answers(step.do) as HandAnswer
  const act = (...steps: object[]) => of.call('act', { app: 'Notes', window, steps })
  const handsOver = () => of.call('handoff', { window, reason: 'Write 8 into B2' })
  const on = (id: string) => `${window}:${id}`
  return { of, act, handsOver, on }
}
const NOT_THE_KEY = { kind: 'refused', why: 'not-the-key-window' } as const
const SENT = { kind: 'sent', kept: false } as const

describe('a step that was refused by one way', () => {
  it.each([
    ['by the hands', 'b', 'no-quiet-way'],
    ['before anything was asked of them', 'g', 'unfit'],
    ['by what its application says of it', 'x', 'disabled'],
  ])('%s comes with a picture, and with the step that does it by sight', async (_, id, why) => {
    const { act, on } = await opened(() => NOT_THE_KEY)
    const { text, picture } = await act({ do: 'fill', on: on(id), text: '8' })
    expect(picture).toBe(true)
    expect(text).toContain(`step 1 refused reason=${why}`)
    const [, next] = /Open here now: (?:.*?; )?(\{"do":"click".*?\}),/u.exec(text) ?? []
    const step = JSON.parse(next!) as { do: string; on: number[] }
    expect(step).toEqual({ do: 'click', on: [expect.any(Number), expect.any(Number)] })
    expect(text).not.toMatch(/left for them|no way/u)
  })

  it('still leads on where no picture can say where it is', async () => {
    const { act } = await opened(() => NOT_THE_KEY)
    const { text, picture } = await act({ do: 'press', key: 'return' })
    expect(picture).toBe(false)
    expect(text).toContain('a click by its place [x, y] in a shot')
  })

  it('comes with the same picture no second time, and a shot always gives one', async () => {
    const { of, act, on } = await opened(() => NOT_THE_KEY)
    const step = { do: 'fill', on: on('b'), text: '8' }
    expect((await act(step)).picture).toBe(true)
    const again = await act(step)
    expect(again.picture).toBe(false)
    expect(again.text).toContain('the picture is the same as the last one')
    expect(again.text).toContain('its place in the last picture')
    const shot = await of.call('shot', { app: 'Notes', window: on('b').split(':')[0]! })
    expect(shot.picture).toBe(true)
  })

  it('is handed to nobody before it was tried by sight, and that is said once', async () => {
    const { act, handsOver, on } = await opened(() => NOT_THE_KEY)
    await act({ do: 'fill', on: on('b'), text: '8' })
    expect((await handsOver()).text).toContain('you have not tried it by sight yet')
    expect((await handsOver()).card).not.toBeNull()
  })

  it('is handed over at once when what was done by sight came to nothing', async () => {
    const { act, handsOver, on } = await opened(does => (does === 'click' ? SENT : NOT_THE_KEY))
    await act({ do: 'fill', on: on('b'), text: '8' })
    await act({ do: 'click', on: [5, 6] })
    expect((await handsOver()).card).not.toBeNull()
  })

  it('that is a password is the person’s from the first', async () => {
    const { act, handsOver, on } = await opened()
    const { text, picture } = await act({ do: 'fill', on: on('p'), text: 'x' })
    expect(text).toContain('refused reason=secret')
    expect([picture, text.includes('by sight')]).toEqual([false, false])
    expect((await handsOver()).card).not.toBeNull()
  })

  it('leads one that gives up at every no to the end of its work all the same', async () => {
    const { of, act, handsOver, on } = await opened(does => (does === 'type' ? NOT_THE_KEY : SENT))
    // It asks for the person as soon as it is told no, and does otherwise only what it is told word for word.
    const first = await act({ do: 'fill', on: on('g'), text: '8' })
    expect((await handsOver()).card).toBeNull()
    const [, next] = /Open here now: (?:.*?; )?(\{"do":"click".*?\}),/u.exec(first.text) ?? []
    await act(JSON.parse(next!) as object, ...['8', 'return'].map(key => ({ do: 'press', key })))
    expect(of.hands.did.map(step => step.do)).toEqual(['click'])
    expect(Object.keys(of.account.sides)).toEqual([])
  })
})
