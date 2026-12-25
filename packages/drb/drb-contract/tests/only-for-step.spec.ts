import { expect, it } from 'vitest'
import { decideOnlyFor, type ConsumerStands, type DrbId, type OnlyForStep } from '../src/index.ts'

const DRB = 'drb_00000001' as DrbId
const OTHER = 'drb_00000002' as DrbId
const there = (drb: DrbId | null, archived: boolean): ConsumerStands => ({
  kind: 'there',
  archived,
  selected: drb === null ? { kind: 'none', emptied: true } : { kind: 'drb', drb },
})

// Each row: with others that use it, awake and asleep; then with none, awake and asleep.
const TABLE: Readonly<Record<string, readonly [ConsumerStands, readonly OnlyForStep[]]>> = {
  'selects it': [there(DRB, false), ['stay', 'wake', 'stay', 'wake']],
  'is archived and selected it': [there(DRB, true), ['stay', 'stay', 'sleep', 'stay']],
  'selects another': [there(OTHER, false), ['stay', 'stay', 'release', 'release']],
  'selects none': [there(null, false), ['stay', 'stay', 'release', 'release']],
  'is archived and selected another': [there(OTHER, true), ['stay', 'stay', 'release', 'release']],
  'is not there': [{ kind: 'absent' }, ['stay', 'stay', 'release', 'release']],
}

it.each(Object.entries(TABLE))('its session %s', (_name, [stands, steps]) => {
  const at = { drb: DRB, owed: false, stands }
  const found = [true, false].flatMap(others =>
    [false, true].map(sleeping => decideOnlyFor({ ...at, others, sleeping })),
  )
  expect(found).toEqual(steps)
  for (const others of [true, false])
    for (const sleeping of [true, false])
      expect(decideOnlyFor({ ...at, owed: true, others, sleeping })).toBe('stay')
})
