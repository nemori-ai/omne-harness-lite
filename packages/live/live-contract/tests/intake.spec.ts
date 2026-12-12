import { describe, expect, it } from 'vitest'
import {
  INTAKE_CARRY,
  INTAKE_CONTENTS_MOST,
  intakeEntryProblem,
  intakeSourceProblem,
} from '@omne-harness/live-contract'

// LV-10: an entry has text for the call, zero to eight originals and an optional wake; text or originals, not neither.

const ref = (key: string) => ({
  storage: 'local',
  key,
  mediaType: 'image/png',
  bytes: '12',
  digest: `sha256:${key}`,
})
const refs = (n: number) => Array.from({ length: n }, (_, k) => ref(`k${String(k)}`))

describe('an entry of an input source (C7)', () => {
  it('takes text alone, originals alone, both, from none to eight originals, with or without wake', () => {
    expect(INTAKE_CONTENTS_MOST).toBe(8)
    const taken = [
      {
        text: 'a map',
        contents: [
          { ...ref('a'), bytes: '0' },
          { ...ref('b'), bytes: '1048576' },
        ],
      },
      { text: 'a map' },
      { text: '', contents: [ref('a')] },
      { text: 'a map', contents: refs(8) },
      { text: 'a map', contents: [] },
      { text: 'it rang', wake: true },
      { text: 'a map', contents: [ref('a')], wake: false },
      { text: 'a map', contents: [ref('a')], quiet: true },
      { text: 'a map', quiet: false },
    ]
    expect(taken.map(intakeEntryProblem)).toEqual(taken.map(() => null))
  })

  it('refuses each wrong shape, saying which', () => {
    const refused: [unknown, string][] = [
      [null, 'the entry is no object'],
      [[], 'the entry is no object'],
      [{ text: 3 }, 'the text of the entry is no text'],
      [{}, 'the text of the entry is no text'],
      [{ text: '' }, 'the entry has neither text nor contents'],
      [{ text: '', contents: [] }, 'the entry has neither text nor contents'],
      [{ text: 'a', contents: ref('a') }, 'the contents of the entry are no list'],
      [{ text: 'a', contents: refs(9) }, 'the entry has 9 contents; it may have at most 8'],
      [{ text: 'a', contents: [ref('a'), { key: 'b' }] }, 'content 2 of the entry is no reference'],
      [
        { text: 'a', contents: [{ ...ref('a'), bytes: '-1' }] },
        'content 1 of the entry is no reference',
      ],
      [{ text: 'a', wake: 'yes' }, 'wake of the entry is no boolean'],
      [{ text: 'a', quiet: 'yes' }, 'quiet of the entry is no boolean'],
      ...[
        'a reference',
        [ref('a')],
        { ...ref('a'), storage: '' },
        { ...ref('a'), key: undefined },
        { ...ref('a'), mediaType: 7 },
        { ...ref('a'), digest: '' },
        { ...ref('a'), bytes: 12 },
        { ...ref('a'), bytes: '12 bytes' },
        { ...ref('a'), bytes: '012' },
      ].map((wrong): [unknown, string] => [
        { text: 'a', contents: [wrong] },
        'content 1 of the entry is no reference',
      ]),
      [
        { text: 'a', content: ref('a') },
        'the entry names content; an entry names contents, a list of references',
      ],
    ]
    expect(refused.map(([entry]) => intakeEntryProblem(entry))).toEqual(
      refused.map(([, why]) => why),
    )
  })
})

describe('the declaration of an input source', () => {
  const declared = { name: 'screen.share', label: 'Screen', enabled: false, start: () => () => {} }

  it('may name carry, a whole number from one up; it carries one when it names none', () => {
    expect(INTAKE_CARRY).toBe(1)
    for (const carry of [undefined, 1, 4, 100])
      expect(intakeSourceProblem(carry === undefined ? declared : { ...declared, carry })).toBe(
        null,
      )
  })

  it('says which part of a declaration is wrong, the first that is', () => {
    const wrong: readonly (readonly [unknown, string])[] = [
      [null, 'no object'],
      [[declared], 'no object'],
      [{ ...declared, name: 'ticker' }, 'name is not <domain>.<name>'],
      [{ ...declared, name: 7 }, 'name is not <domain>.<name>'],
      [{ ...declared, label: '' }, 'label is no text'],
      [{ ...declared, enabled: 'yes' }, 'enabled is no boolean'],
      [{ ...declared, start: undefined }, 'start is no function'],
    ]
    for (const [item, why] of wrong)
      expect(intakeSourceProblem(item), why).toBe(`not an input source: ${why}`)
  })

  it('refuses a carry that is no whole number from one up', () => {
    for (const carry of [0, -1, 1.5, '2', null])
      expect(intakeSourceProblem({ ...declared, carry })).toBe(
        'not an input source: carry is no whole number from 1 up',
      )
  })
})
