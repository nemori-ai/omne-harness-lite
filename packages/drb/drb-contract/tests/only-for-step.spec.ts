import { expect, it } from 'vitest'
import { decideOnlyFor, type OnlyForStep } from '../src/index.ts'

const NOW = [
  { sleeping: false, unused: false },
  { sleeping: true, unused: false },
  { sleeping: true, unused: true },
] as const

// Each row: awake, asleep, and asleep with nobody selecting it.
const TABLE: Readonly<
  Record<string, readonly [works: boolean, kept: boolean, steps: readonly OnlyForStep[]]>
> = {
  'a session works in it': [true, false, ['stay', 'wake', 'wake']],
  'an archived one alone still selects it': [false, true, ['sleep', 'stay', 'stay']],
  'nobody selects it': [false, false, ['hide', 'hide', 'stay']],
}

it.each(Object.entries(TABLE))('%s', (_name, [works, kept, steps]) => {
  const at = (owed: boolean) => NOW.map(now => decideOnlyFor({ ...now, works, kept, owed }))
  expect(at(false)).toEqual(steps)
  expect(at(true)).toEqual(works ? steps : ['stay', 'stay', 'stay'])
})
