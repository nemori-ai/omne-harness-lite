// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { HoldRow, type HoldFact, type HoldWords } from '../src/index.ts'
import { standing } from '../src/live/hold-row.tsx'

afterEach(cleanup)
const NAMES = [
  'busy',
  'idle',
  'asked',
  'mine',
  'lockedAgent',
  'lockedMine',
  'take',
  'lock',
  'halt',
] as const
const words = Object.fromEntries(NAMES.map(name => [name, name])) as HoldWords
const mine = (more: object = {}): HoldFact => ({
  holder: 'person',
  locked: false,
  operating: true,
  asked: false,
  ...more,
})

it.each<[HoldFact, boolean, string, string, readonly string[]]>([
  [{ holder: 'agent', locked: false }, true, 'agent', 'busy', ['take', 'lock']],
  [{ holder: 'agent', locked: false }, false, 'agent', 'idle', ['take', 'lock']],
  [{ holder: 'agent', locked: true }, true, 'locked', 'lockedAgent', ['take', 'unlock']],
  [mine(), false, 'mine', 'mine', ['lock', 'done']],
  [mine({ asked: true }), false, 'mine', 'mine', ['lock', 'cannot', 'done']],
  [mine({ asked: true, operating: false }), false, 'asked', 'asked', ['cannot', 'done', 'take']],
  [mine({ locked: true }), false, 'locked', 'lockedMine', ['done', 'unlock']],
])('says who has it and offers what they may do: %o %s', (hold, busy, tone, says, turns) => {
  const told = standing(hold, busy, words)
  expect([told.tone, told.says]).toEqual([tone, says])
  expect(told.choices.map(({ turn }) => turn)).toEqual(turns)
})

it.each<[HoldFact, boolean, readonly string[]]>([
  [{ holder: 'agent', locked: false }, true, ['take', 'unlock']],
  [{ holder: 'agent', locked: false }, false, ['take']],
  [mine(), true, ['done', 'unlock']],
  [mine({ asked: true, operating: false }), false, ['done']],
])(
  'says what else keeps the agent from it before anything of its own: %o',
  (hold, unlocks, turns) => {
    const told = standing(hold, true, words, { says: 'wider', unlocks })
    expect([told.tone, told.says]).toEqual(['locked', 'wider'])
    expect(told.choices.map(({ turn }) => turn)).toEqual(turns)
  },
)

it('takes one press, and none more while that one is under way', () => {
  const onTurn = vi.fn()
  const way = createRef<HTMLButtonElement>()
  const row = (waiting: 'take' | null) => (
    <HoldRow
      {...{ busy: false, words, waiting, way, onTurn }}
      hold={{ holder: 'agent', locked: false }}
    >
      <i>more</i>
    </HoldRow>
  )
  const { rerender } = render(row(null))
  expect(way.current?.textContent).toBe('接管')
  fireEvent.click(screen.getByText('接管'))
  rerender(row('take'))
  fireEvent.click(screen.getByText('熔断'))
  expect(onTurn.mock.calls).toEqual([['take']])
  expect(screen.getByText('接管').getAttribute('aria-busy')).toBe('true')
  expect(screen.getByText('more')).toBeTruthy()
})
