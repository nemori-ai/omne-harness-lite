/** @module-tag slow */
// Slow: does every sort of step in a window behind that of the person, and asks that window what it came to. Which of them
// the application was told of, and whether anything of the person was touched, is for the window and the witness to say.
import type { ActStep, StepReport } from '@omne-harness/computer-contract'
import { judgeSeat } from '@omne-harness/computer-testbed'
import { MAY_USE_THE_SCREEN, Stage } from '@omne-harness/computer-testbed/stage'
import { describe, expect, it } from 'vitest'
import { APP, ofPrograms, provenBy, realDesktop } from './real-desktop.ts'

type Holds = Readonly<Record<string, unknown> & { informed: Readonly<Record<string, number>> }>
type Ref = (role: string, name?: string, nth?: number) => string
/** Where the window itself says that a part of it is, in the picture taken of it just before. */
type Place = (name: string, across?: number) => readonly [number, number]
type Case = readonly [
  what: string,
  steps: (ref: Ref, place: Place) => readonly ActStep[],
  ends: readonly object[],
  holds: (holds: Holds) => unknown,
  wanted: unknown,
]
const click = (on: string, held: readonly ('cmd' | 'shift')[] = []): ActStep => ({
  do: 'click',
  on,
  times: 1,
  held,
})
const DONE = { end: 'done' }
const ALREADY = { end: 'done', proof: 'already' }

const CARRIED = 'drag what the system carries'
const CASES: readonly Case[] = [
  [
    'press a box',
    ref => [click(ref('check box', 'Express'))],
    [DONE],
    one => [one['check'], one.informed['check']],
    [true, 1],
  ],
  [
    'switch it off',
    ref => [{ do: 'set', on: ref('check box', 'Express'), to: 'off' }],
    [DONE],
    one => [one['check'], one.informed['check']],
    [false, 2],
  ],
  [
    'switch it off again',
    ref => [{ do: 'set', on: ref('check box', 'Express'), to: 'off' }],
    [ALREADY],
    one => one.informed['check'],
    2,
  ],
  [
    'one of two',
    ref => [click(ref('radio button', 'Evening'))],
    [DONE],
    one => [one['radio'], one.informed['radio-b']],
    ['b', 1],
  ],
  [
    'another tab',
    ref => [click(ref('radio button', 'Second'))],
    [DONE],
    one => [one['tab'], one.informed['tabs']],
    ['Second', 1],
  ],
  [
    'pick',
    ref => [{ do: 'pick', on: ref('pop up button'), option: 'New Jersey' }],
    [DONE],
    one => [one['popup'], one.informed['popup']],
    ['New Jersey', 1],
  ],
  [
    'pick what is not there',
    ref => [{ do: 'pick', on: ref('pop up button'), option: 'Zebra' }],
    [{ end: 'sent' }],
    one => one['popup'],
    expect.any(String),
  ],
  [
    'set a slider',
    ref => [{ do: 'set', on: ref('slider'), to: 0.7 }],
    [{ end: expect.stringMatching(/done|sent/u) }],
    one => [one['slider'], one.informed['slider']],
    [0.7, 1],
  ],
  [
    'count a stepper up',
    ref => [{ do: 'set', on: ref('incrementor'), to: 3 }],
    [DONE],
    one => [one['stepper'], one.informed['stepper']],
    [3, 3],
  ],
  [
    'choose a passage',
    ref => [{ do: 'select', on: ref('text area', '', 1), text: 'brown fox' }],
    [DONE],
    one => one['words-selected'],
    'brown fox',
  ],
  [
    'choose three rows',
    ref => [
      click(ref('row', '', 0)),
      click(ref('row', '', 2), ['cmd']),
      click(ref('row', '', 4), ['shift']),
    ],
    [DONE, DONE, DONE],
    one => one['rows'],
    [0, 1, 2, 3, 4],
  ],
  [
    'scroll down',
    ref => [{ do: 'scroll', on: ref('scroll area', '', 0), by: 'down', pages: 2 }],
    [DONE],
    one => Number(one['scrolled']) > 100,
    true,
  ],
  [
    'scroll up to the end',
    ref => [{ do: 'scroll', on: ref('scroll area', '', 0), by: 'up', pages: 9 }],
    [DONE],
    one => one['scrolled'],
    0,
  ],
  [
    'scroll where the end is',
    ref => [{ do: 'scroll', on: ref('scroll area', '', 0), by: 'up', pages: 1 }],
    [ALREADY],
    one => one['scrolled'],
    0,
  ],
  [
    'another action',
    ref => [{ do: 'action', on: ref('group'), name: 'Flag' }],
    [{ end: expect.stringMatching(/done|sent/u) }],
    one => one['flagged'],
    1,
  ],
  [
    'an action that is not there',
    ref => [{ do: 'action', on: ref('group'), name: 'Fly' }],
    [{ end: 'refused', why: 'no-such-choice', has: ['Flag'] }],
    one => one['flagged'],
    1,
  ],
  [
    'a command',
    () => [{ do: 'menu', path: ['File', 'Mark'], on: null }],
    [{ end: expect.stringMatching(/done|sent/u) }],
    one => one['marked'],
    1,
  ],
  [
    'a command for the window at hand',
    () => [{ do: 'menu', path: ['File', 'Stamp'], on: null }],
    [{ end: expect.stringMatching(/done|sent/u) }],
    one => one['stamped-bench'],
    1,
  ],
  [
    'the keys of a command',
    () => [{ do: 'press', key: 'j', held: ['cmd'] }],
    [{ end: expect.stringMatching(/done|sent/u) }],
    one => one['marked'],
    2,
  ],
  [
    'pick for the words chosen elsewhere',
    ref => [
      { do: 'fill', on: ref('text area', '', 0), text: 'a coat', where: 'all', finish: 'stay' },
      { do: 'pick', on: ref('pop up button', '', 1), option: 'Red' },
    ],
    [DONE, { end: 'sent' }],
    one => [one['dyed'], one['area']],
    ['Plain', 'a coat'],
  ],
  [
    'write where the keyboard was before that',
    () => [{ do: 'press', key: 's', held: ['shift'] }],
    [DONE],
    one => one['area'],
    'a coatS',
  ],
  [
    'a command that is not there',
    () => [{ do: 'menu', path: ['File', 'Fly'], on: null }],
    [{ end: 'refused', why: 'no-such-choice', has: ['Mark', 'Stamp'] }],
    one => one['marked'],
    2,
  ],
  [
    'what would open a menu',
    ref => [click(ref('pop up button'))],
    [{ end: 'refused', why: 'opens-menu' }],
    one => one.informed['popup'],
    expect.any(Number),
  ],
  [
    'open a row',
    ref => [{ do: 'click', on: ref('row', '', 1), times: 2, held: [] }],
    [{ end: expect.stringMatching(/done|sent/u) }],
    one => one.informed['doubled'],
    1,
  ],
  [
    'show a row far down',
    ref => [{ do: 'scroll', on: ref('row', '', 18), by: 'view', pages: 1 }],
    [DONE],
    one => Number(one['last-row-seen']) >= 18,
    true,
  ],
  [
    'drag inside the window',
    (_, place) => [{ do: 'drag', from: place('slider', 0.7), to: place('slider', 0.3) }],
    [DONE],
    one => Math.abs(Number(one['slider']) - 0.3) < 0.06,
    true,
  ],
  [
    // It would be put down on what lies over the way.
    CARRIED,
    (_, place) => [{ do: 'drag', from: place('card'), to: place('area') }],
    [{ end: 'refused', why: 'no-quiet-way' }],
    one => one['carried'],
    [],
  ],
  [
    'write where only the picture shows it',
    (_, place) => [
      { do: 'fill', on: place('field'), text: 'by sight', where: 'all', finish: 'enter' },
    ],
    [{ end: expect.stringMatching(/done|sent/u) }],
    one => one['named'],
    'by sight',
  ],
  [
    'press a place in the picture that opens a menu',
    (_, place) => [{ do: 'click', on: place('popup'), times: 1, held: [] }],
    [{ end: 'refused', why: 'opens-menu' }],
    one => one['popup'],
    'New Jersey',
  ],
  [
    // A larger one would lie over more of what the person has behind it.
    'a smaller size',
    () => [{ do: 'window', to: [440, 380] }],
    [DONE],
    one => (one['frame'] as number[]).slice(2),
    [440, 380],
  ],
  ['minimize', () => [{ do: 'window', to: 'minimized' }], [DONE], one => one['minimized'], true],
]

describe('every sort of step', { skip: !MAY_USE_THE_SCREEN }, () => {
  it(
    'comes to what was asked for, is told as it was, and touches nothing of the person',
    { timeout: 170_000 },
    async context => {
      const stage = new Stage()
      const { helper, desktop, account } = realDesktop()
      try {
        const subject = await stage.subject({ trial: 'subject', seconds: 160, left: 340, top: 120 })
        const { pid, window: person } = await stage.person({
          trial: 'person',
          seconds: 160,
          left: 900,
          top: 120,
        })
        const witness = stage.hand('witness', { seconds: 150 })
        const from = (await witness.first('keyboard-answers')).t
        // Nothing lies over the way here, and the keyboard goes to the application while the system carries: that no key of
        // the person is lost then is for `real-own-before` to say, where somebody writes on.
        const wrong = await wrongOf(
          desktop,
          subject.window,
          CASES.filter(([what]) => what !== CARRIED),
        )
        const verdict = judgeSeat({
          lines: witness.lines(),
          window: person.lines(),
          person: pid,
          from,
          to: witness.lines().at(-1)!.t,
        })
        process.stdout.write(`${JSON.stringify({ ...verdict, off: account.ways })}\n`)
        expect(wrong).toEqual([])
        expect(ofPrograms(verdict)).toEqual([])
        // On its way to the Dock, the last of them, a window passes over whatever else lies there.
        const off = Object.entries(account.ways).filter(
          ([way, touched]) => !(way.includes('native window') && touched === 'order'),
        )
        expect(off).toEqual([])
        provenBy(verdict, context)
      } finally {
        await helper.close()
        await stage.close()
      }
    },
  )

  it(
    'comes to the same in a window that nobody can see or click',
    { timeout: 110_000 },
    async () => {
      const stage = new Stage()
      const { helper, desktop, account } = realDesktop()
      try {
        const { window } = await stage.subject({ trial: 'subject', seconds: 100, quiet: 'yes' })
        expect(await wrongOf(desktop, window, CASES)).toEqual([])
        expect(account.ways).toEqual({})
      } finally {
        await helper.close()
        await stage.close()
      }
    },
  )
})

/** Every element of the window, which `find` gives only some of. */
async function itemsOf(desktop: ReturnType<typeof realDesktop>['desktop'], window: string) {
  const all = await desktop.read('mine', 's', {
    allowed: APP,
    window,
    what: 'structure',
    scope: null,
    cursor: null,
  })
  if (all.kind === 'refused') throw new Error(JSON.stringify(all.refusal))
  return all.value.content.split('\n').flatMap(line => {
    const read = /^\s*(.+?) (".*?") ref=(\S+)/u.exec(line)
    return read === null
      ? []
      : [{ role: read[1]!, name: JSON.parse(read[2]!) as string, ref: read[3]! }]
  })
}

/** Takes every step one after another, and tells which of them did not come to what was wanted. */
async function wrongOf(
  desktop: ReturnType<typeof realDesktop>['desktop'],
  subject: Awaited<ReturnType<Stage['subject']>>['window'],
  cases: readonly Case[],
): Promise<readonly unknown[]> {
  const opened = await desktop.open('mine', 's', { allowed: APP, window: null })
  if (opened.kind === 'refused') throw new Error(JSON.stringify(opened.refusal))
  const { window } = opened.value.window
  const wrong: unknown[] = []
  const places = (await subject.first('places'))['places'] as Readonly<
    Record<string, readonly [number, number, number, number]>
  >
  for (const [what, steps, ends, holds, wanted] of cases) {
    const items = await itemsOf(desktop, window)
    const shot = await desktop.shot('mine', 's', {
      allowed: APP,
      window,
      scope: null,
      longSide: 1400,
    })
    if (shot.kind === 'refused') throw new Error(JSON.stringify(shot.refusal))
    const dense = shot.value.image.width / opened.value.window.width
    const place: Place = (name, across = 0.5) => {
      const [x, y, width, height] = places[name]!
      return [(x + width * across) * dense, (y + height / 2) * dense]
    }
    const ref: Ref = (role, name = '', nth = 0) =>
      items.filter(one => one.role === role && (name === '' || one.name === name))[nth]?.ref ??
      `none ${role} ${name}`
    const acted = await desktop.act('mine', 's', {
      allowed: APP,
      window,
      steps: steps(ref, place),
      look: false,
    })
    const said: readonly StepReport[] | unknown =
      acted.kind === 'given' ? acted.value.steps : acted.refusal
    await new Promise(done => setTimeout(done, 350))
    const state = subject.lines().findLast(line => line.kind === 'state')?.['holds'] as Holds
    process.stdout.write(`${JSON.stringify({ what, said, holds: holds(state) })}\n`)
    try {
      expect(said).toMatchObject(ends)
      expect(holds(state)).toEqual(wanted)
    } catch {
      wrong.push({ what, said, holds: holds(state), wanted })
    }
  }
  return wrong
}
