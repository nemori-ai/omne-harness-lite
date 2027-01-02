/** @module-tag slow */
// Slow: writes in windows that nobody can see or click. Whether the application took it over, and that no key came, is for
// the window to say.
import type { ActStep, Allowed } from '@omne-harness/computer-contract'
import { MAY_USE_THE_SCREEN, Stage, type Running } from '@omne-harness/computer-testbed/stage'
import { describe, expect, it } from 'vitest'
import { electron, PAGES } from './real-apps.ts'
import { APP, realDesktop } from './real-desktop.ts'

type Fill = Extract<ActStep, { do: 'fill' }>
type Click = Extract<ActStep, { do: 'click' }>
type Case = readonly [
  what: string,
  on: RegExp,
  how: Omit<Fill, 'do' | 'on'> | Omit<Click, 'on'>,
  held: string,
  wanted: unknown,
]
const all = (text: string, finish: Fill['finish']) => ({ text, where: 'all', finish }) as const
const end = (text: string, finish: Fill['finish']) => ({ text, where: 'end', finish }) as const
const FIELD = /text field .*?ref=(\S+)/u
const AREA = /text area .*?ref=(\S+)/u
const NATIVE: readonly Case[] = [
  ['enter', FIELD, all('苹果 one', 'enter'), 'named', '苹果 one'],
  ['leave', FIELD, all('two 🍎', 'leave'), 'named', 'two 🍎'],
  ['add', FIELD, end(' more', 'leave'), 'named', 'two 🍎 more'],
  ['stay', FIELD, all('open', 'stay'), 'field', 'open'],
  ['lines', AREA, all('a\n苹果', 'stay'), 'area', 'a\n苹果'],
  ['add to lines', AREA, end('!', 'leave'), 'area', 'a\n苹果!'],
]
const PAGE: readonly Case[] = [
  ['a line', /"Line" .*?ref=(\S+)/u, all('苹果 🍎', 'leave'), 'line', '苹果 🍎'],
  ['lines', AREA, all('a\n苹果', 'leave'), 'area', 'a\n苹果'],
  ['add to lines', AREA, end('!', 'stay'), 'area', 'a\n苹果!'],
]
/** What Chromium does not tell its page of: there keys are needed, and the form of what was there is kept. */
const RICH: readonly Case[] = [
  ['bare', /"Bare" .*?ref=(\S+)/u, all('plain', 'stay'), 'bare', 'plain'],
  // The press that gives it the keyboard may come late, and must not take the letters elsewhere.
  ['add to bare', /"Bare" .*?ref=(\S+)/u, end('!', 'stay'), 'bare', 'plain!'],
  [
    'rich',
    /"Rich" .*?ref=(\S+)/u,
    end(' more', 'stay'),
    'rich',
    expect.stringMatching(/<b>kept<\/b> text.*more/u),
  ],
]
/** Of cells that only keys fill, and of a sheet whose cells may not be asked anything once others are in their place. */
const named = (cell: string) => new RegExp(`text field "${cell}".*?ref=(\\S+)`, 'u')
const CELLS: readonly Case[] = [
  ['empty', named('C3'), all('tea', 'leave'), 'cells', { '1.B2': '1250', '1.C3': 'tea' }],
  ['over', named('B2'), all('48', 'enter'), 'cells', { '1.B2': '48', '1.C3': 'tea' }],
  // What it shows may be what came of a formula.
  ['not after', named('C3'), end('pot', 'leave'), 'cells', { '1.B2': '48', '1.C3': 'tea' }],
  ['none', named('B2'), all('', 'leave'), 'cells', { '1.C3': 'tea' }],
  ['others', /button "Next sheet".*?ref=(\S+)/u, { do: 'click', times: 1, held: [] }, 'gone', 0],
  ['of these', named('A1'), all('=1+1', 'leave'), 'cells', { '1.C3': 'tea', '2.A1': '=1+1' }],
  ['and no other', named('A2'), all('2', 'enter'), 'gone', 0],
  // One that is left gives the keyboard to one beside the cells, of those that are there.
  ...['a', 'b', 'c', 'd'].map(
    text => ['another left', named('Name'), all(text, 'leave'), 'gone', 0] as const,
  ),
  // Only what was written in was chosen, and the one that the key goes on to.
  [
    'nor chosen',
    named('A3'),
    all('3', 'enter'),
    'moves',
    [
      'A1',
      'C3',
      'D3',
      'B2',
      'B3',
      'B2',
      'C2',
      'A1',
      'B1',
      'A2',
      'A3',
      ...Array<string>(4).fill('Heading'),
      'A3',
      'A4',
    ],
  ],
]

const QUIET = { quiet: 'yes', seconds: 80 }

describe('writing in a window', { skip: !MAY_USE_THE_SCREEN }, () => {
  const keysOf = (window: Running) =>
    window.lines().filter(({ kind }) => kind === 'key' || kind === 'active' || kind === 'marked')

  it('of its own kind of application comes without a key', { timeout: 90_000 }, async () => {
    const stage = new Stage()
    const { window } = await stage.subject({ trial: 'subject', ...QUIET })
    const seen = await expectWritten(stage, window, APP, NATIVE)
    expect(seen).toMatch(/pop up button "Size"/u)
    expect(keysOf(window)).toEqual([])
  })

  it(
    'of cells comes by keys, and nothing is asked of one that is gone',
    { timeout: 90_000 },
    async () => {
      const stage = new Stage()
      const { window } = await stage.subject({ trial: 'subject', grid: 'yes', ...QUIET })
      await expectWritten(stage, window, APP, CELLS)
    },
  )

  it('of a page is heard by the page', { timeout: 90_000 }, async () => {
    const stage = new Stage()
    const { window } = await stage.web(electron(), QUIET, 'bench-shell')
    await expectWritten(stage, window, PAGES, [...PAGE, ...RICH])
  })
})

async function expectWritten(
  stage: Stage,
  window: Running,
  allowed: Allowed,
  cases: readonly Case[],
): Promise<string> {
  const { helper, desktop, account, textOf } = realDesktop()
  try {
    const opened = await desktop.open('mine', 's', { allowed, window: null })
    if (opened.kind === 'refused') throw new Error(JSON.stringify(opened.refusal))
    const name = opened.value.window.window
    const came = []
    for (const [what, role, how, held, wanted] of cases) {
      const on = role.exec(await textOf('s', name, 'structure', allowed))?.[1] ?? 'none'
      const step = { do: 'fill', on, ...how } as ActStep
      const acted = await desktop.act('mine', 's', {
        allowed,
        window: name,
        steps: [step],
        look: false,
      })
      await new Promise(done => setTimeout(done, 300))
      const state = window.lines().findLast(({ kind }) => kind === 'state')?.['holds']
      const holds = (state as Readonly<Record<string, unknown>> | undefined)?.[held]
      const said = acted.kind === 'given' ? acted.value.steps[0] : acted.refusal
      came.push({ what, said, holds, wanted })
    }
    process.stdout.write(`${JSON.stringify(came)}\n`)
    expect(came.map(({ what, holds }) => [what, holds])).toEqual(
      came.map(({ what, wanted }) => [what, wanted]),
    )
    expect(account.ways).toEqual({})
    return await textOf('s', name, 'structure', allowed)
  } finally {
    await helper.close()
    await stage.close()
  }
}
