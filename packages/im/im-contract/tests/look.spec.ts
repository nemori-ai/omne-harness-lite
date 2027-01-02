import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { lookKey } from '../src/brief.ts'
import { canOpen, filled, type Look, type ServiceField } from '../src/look.ts'

const field = (name: string, more: Partial<ServiceField> = {}): ServiceField => ({
  field: name,
  says: '',
  type: 'text',
  needed: true,
  ...more,
})
const CALENDAR = field('calendar')
const DAY = field('day', { says: 'as 2027-01-05' })
const look: Look = {
  name: '看忙闲',
  id: 'abc',
  tool: 'mcp__agenda',
  action: 'free-busy',
  seen: 'd1',
  fixed: { calendar: 'mine' },
  asks: [DAY],
}

describe('what a service is asked', () => {
  it('is what the person wrote, and what was left open as it was filled in', () => {
    expect(filled(look, { day: '2027-01-05' })).toEqual({
      kind: 'filled',
      args: { calendar: 'mine', day: '2027-01-05' },
    })
  })

  it('never has another value where the person wrote one, nor a field nobody opened, whatever is given', () => {
    const plain = fc.oneof(fc.string(), fc.double(), fc.boolean())
    const fields = fc.constantFrom('calendar', 'day', 'detail', '__proto__', 'constructor')
    fc.assert(
      fc.property(fc.array(fc.tuple(fields, plain)), fc.boolean(), (pairs, alsoAsked) => {
        const asks = alsoAsked ? [CALENDAR, DAY] : [DAY]
        const answer = filled({ ...look, asks }, Object.fromEntries(pairs))
        if (answer.kind === 'unfilled') return answer.problems.length > 0
        return (
          answer.args['calendar'] === 'mine' &&
          Object.keys(answer.args).every(each => ['calendar', 'day'].includes(each)) &&
          pairs.every(([each]) => each === 'day')
        )
      }),
    )
  })

  it.each([
    ['nothing where something is needed', {}, 'day', null],
    ['what the person wrote', { day: 'x', calendar: 'mine' }, 'calendar', 'mine'],
    ['what is not open', { day: 'x', detail: 'full' }, 'detail', 'full'],
    ['a number for words', { day: 5 }, 'day', '5'],
    ['nothing but room', { day: '  ' }, 'day', '  '],
    ['a whole page', { day: 'x'.repeat(201) }, 'day', 'x'.repeat(201)],
  ])('is not asked with %s', (_what, given, at, got) => {
    const answer = filled(look, given)
    expect(
      answer.kind === 'unfilled' && answer.problems.map(({ field, got }) => [field, got]),
    ).toEqual([[at, got]])
  })

  it('takes each kind as what it is, and leaves out what need not be there', () => {
    const asks = [
      field('most', { type: 'number', needed: false }),
      field('whole', { type: 'flag' }),
      field('who', { type: 'other', needed: false }),
    ]
    const asked = (given: Record<string, string | number | boolean>) =>
      filled({ fixed: {}, asks }, given)
    expect(asked({ whole: false })).toEqual({ kind: 'filled', args: { whole: false } })
    expect(asked({ whole: true, most: 3 })).toEqual({
      kind: 'filled',
      args: { whole: true, most: 3 },
    })
    for (const wrong of [
      { whole: 'yes' },
      { whole: true, most: Number.NaN },
      { whole: true, who: 'x' },
    ])
      expect(asked(wrong).kind).toBe('unfilled')
  })

  it('tells what each open place takes, in the words of the service where it has any', () => {
    const answer = filled(look, {})
    expect(answer).toMatchObject({
      problems: [{ takes: expect.stringContaining('as 2027-01-05') }],
    })
  })
})

describe('an action', () => {
  const action = {
    takes: [
      CALENDAR,
      DAY,
      field('detail', { needed: false }),
      field('who', { type: 'other', needed: false }),
    ],
  }
  it.each([
    [{ calendar: 'mine' }, ['day'], true],
    [{ calendar: 'mine', day: 'x' }, [], true],
    [{ calendar: 'mine', who: { id: 1 } }, ['day', 'detail'], true],
    [{ calendar: 'mine' }, [], false],
    [{ calendar: 'mine' }, ['day', 'calendar'], false],
    [{ calendar: 'mine' }, ['day', 'day'], false],
    [{ calendar: 'mine' }, ['day', 'who'], false],
    [{ calendar: 'mine' }, ['day', 'other'], false],
    [{ calendar: 'mine', other: 1 }, ['day'], false],
  ])('with %j written and %j left open: %s', (fixed, asks, can) => {
    expect(canOpen(action, { fixed, asks })).toBe(can)
  })
})

it('always looking is said of one look for one person or one group', () => {
  const brief = { account: 'slack', whom: { group: 'C1' } }
  expect(lookKey(brief, look)).toBe('slack/group/C1/look/abc')
  expect(lookKey({ ...brief, whom: { person: 'U1' } }, look)).toBe('slack/person/U1/look/abc')
})
