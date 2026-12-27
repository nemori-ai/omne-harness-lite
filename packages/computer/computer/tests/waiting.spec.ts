import type { ActStep, Allowed } from '@omne-harness/computer-contract'
import { describe, expect, it } from 'vitest'
import { Desktop } from '../src/index.ts'
import {
  appFacts,
  scriptedActing,
  scriptedDesktop,
  scriptedEyes,
  seen,
  type ScriptedApp,
} from '../src/testing.ts'
import { isSameGlance, says, Stillness } from '../src/waiting.ts'

const NOTES: Allowed = { app: 'Notes', class: 'ordinary', site: null }
const app = (): ScriptedApp => ({
  facts: appFacts('Notes'),
  run: 'notes#1',
  windows: [{ id: '1', title: 'Plan', elements: [seen('a', 'button', 'Load')] }],
})
async function opened() {
  const paper = scriptedDesktop([app()])
  const parts = { paper, eyes: scriptedEyes(paper), ...scriptedActing(paper) }
  const desktop = new Desktop({
    ...parts,
    owner: async () => 'mine',
    given: [],
    tenant: { changes: async () => [], denied: async () => [] },
    now: () => '',
    mark: 'm',
  })
  const answer = await desktop.open('mine', 's', { allowed: NOTES, window: null })
  if (answer.kind === 'refused') throw new Error(answer.refusal.why)
  const { window } = answer.value.window
  const act = async (...steps: ActStep[]) => {
    const acted = await desktop.act('mine', 's', { allowed: NOTES, window, steps, look: false })
    if (acted.kind === 'refused') throw new Error(acted.refusal.why)
    return acted.value
  }
  const [shown] = paper.apps[0]!.windows
  return { ...parts, desktop, window, act, shown: shown! }
}
const click = (window: string): ActStep => ({
  do: 'click',
  on: `${window}:a`,
  times: 1,
  held: [],
})
const until = (how: 'appears' | 'gone' | 'still', text: string | null = null): ActStep => ({
  do: 'wait',
  until: how,
  text,
  seconds: 3,
})
const SENT = { kind: 'sent', kept: false } as const

describe('a wait between two steps', () => {
  it('goes on once the words stand in the window, also after what nobody saw anything come of', async () => {
    const { hands, act, window, shown, eyes } = await opened()
    hands.next = () => SENT
    let looks = 0
    const look = eyes.look.bind(eyes)
    eyes.look = (id, under) => {
      looks += 1
      if (looks === 15) shown.elements = [...shown.elements, seen('r', 'static text', 'Ready now')]
      return look(id, under)
    }
    const done = await act(click(window), until('appears', 'ready'), click(window))
    expect(done.steps.slice(0, 2)).toEqual([{ end: 'sent' }, { end: 'done', proof: 'awaited' }])
    expect(hands.did).toHaveLength(2)
  })

  it('ends the batch where it does not come to be, and nothing after it is done', async () => {
    const { hands, act, window } = await opened()
    expect(await act(until('appears', 'ready'), click(window))).toMatchObject({
      steps: [{ end: 'refused', why: 'not-in-time' }, { end: 'not-done' }],
      stopped: 'refused',
    })
    expect(await act(until('gone', 'LOAD'))).toMatchObject({ stopped: 'refused' })
    expect((await act(until('gone', 'ready'))).steps).toEqual([{ end: 'done', proof: 'awaited' }])
    expect(hands.did).toEqual([])
  })

  it('for nothing to move goes by how the window looks as well as by what it tells of', async () => {
    const { act, shown, eyes } = await opened()
    expect((await act(until('still'))).steps).toEqual([{ end: 'done', proof: 'awaited' }])
    let turns = 0
    eyes.glance = async () => Array.from({ length: 9 }, () => (turns += 40) % 256)
    expect((await act(until('still'))).steps).toEqual([{ end: 'refused', why: 'not-in-time' }])
    expect(shown.elements).toHaveLength(1)
  })

  it('is over as soon as the person stops it', async () => {
    const { act, eyes, desktop, window, hands } = await opened()
    const look = eyes.look.bind(eyes)
    let looks = 0
    eyes.look = (id, under) => {
      looks += 1
      if (looks === 4) void desktop.stop('mine', 's')
      return look(id, under)
    }
    expect(await act(until('appears', 'ready'), click(window))).toMatchObject({
      steps: [{ end: 'not-done' }, { end: 'not-done' }],
      stopped: 'cancelled',
    })
    expect(hands.did).toEqual([])
  })
})

describe('what is looked for', () => {
  const sight = {
    elements: [seen('a', 'static text', 'Total', '42')],
    windows: [{ id: '1', title: 'Quarter – done', width: 1, height: 1, onScreen: true }],
    complete: true,
  } as never
  it.each([
    ['total: 42', true],
    ['QUARTER - DONE', true],
    ['43', false],
  ])('is found the way a person reads it: %s', (text, isThere) => {
    expect(says(sight, text)).toBe(isThere)
  })

  it('is still while a caret blinks, and not while a part of it is drawn anew', () => {
    const plain = Array.from({ length: 16 }, () => 200)
    const with_ = (count: number) => plain.map((light, at) => (at < count ? 100 : light))
    expect(isSameGlance(plain, with_(2))).toBe(true)
    expect(isSameGlance(plain, with_(3))).toBe(false)
    expect(
      isSameGlance(
        plain,
        plain.map(light => light - 10),
      ),
    ).toBe(true)
    expect(isSameGlance(plain, [])).toBe(false)
  })

  it('is as still as it was since the last change, whatever a clock says', () => {
    const told = (value: string, clock: string) =>
      ({
        elements: [seen('a', 'static text', 'A', value), seen('c', 'static text', 'C', clock)],
        windows: [],
        complete: true,
      }) as never
    const stillness = new Stillness(new Set(['c']))
    const looks = [
      ['1', '00', 0],
      ['1', '01', 300],
      ['2', '02', 600],
      ['2', '03', 1_000],
    ] as const
    expect(
      looks.map(([value, clock, now]) => stillness.lasts(told(value, clock), [], now)),
    ).toEqual([0, 300, 0, 400])
  })
})
