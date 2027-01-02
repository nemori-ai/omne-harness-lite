import { describe, expect, it } from 'vitest'
import {
  lookOf,
  missingIn,
  standingOf,
  startOf,
  valueOf,
  waysOf,
  type Action,
} from '../src/model/looks.ts'
import { missingText, standingText } from '../src/model/words.ts'

const field = (name: string, more: object = {}) =>
  ({ field: name, says: '', type: 'text', needed: true, ...more }) as Action['takes'][number]
const ACTION: Action = {
  action: 'free-busy',
  says: '',
  takes: [field('calendar'), field('day'), field('most', { type: 'number', needed: false })],
  gives: null,
  seen: 'd1',
}
const draft = (more: object = {}) => ({
  tool: 'mcp__agenda',
  action: ACTION,
  name: ' 看忙闲 ',
  picks: {
    calendar: { how: 'fixed', text: ' mine ' },
    day: { how: 'asks', text: '' },
    most: { how: 'none', text: '' },
    ...more,
  } as ReturnType<typeof startOf>,
})

describe('opening one action', () => {
  it('leaves nothing open by itself', () => {
    expect(startOf(ACTION)).toEqual({
      calendar: { how: 'fixed', text: '' },
      day: { how: 'fixed', text: '' },
      most: { how: 'none', text: '' },
    })
    expect(waysOf(field('a'))).toEqual(['fixed', 'asks'])
    expect(waysOf(field('a', { type: 'other', needed: false }))).toEqual(['fixed', 'none'])
  })

  it.each([
    ['text', ' 2027 ', '"2027"'],
    ['text', ' ', null],
    ['number', '3.5', '3.5'],
    ['number', '三', null],
    ['flag', 'false', 'false'],
    ['flag', '是', null],
    ['other', '{"a": [1]}', '{"a":[1]}'],
    ['other', '{a', null],
  ] as const)('takes what is written in a place of %s, %j, as %s', (type, text, value) => {
    expect(valueOf({ type }, text)).toBe(value)
  })

  it('is written with what is written in it, what is left open, and nothing of what is left out', () => {
    expect(missingIn(draft(), [])).toBeNull()
    expect(lookOf(draft())).toEqual({
      name: '看忙闲',
      tool: 'mcp__agenda',
      action: 'free-busy',
      seen: 'd1',
      fixed: [{ field: 'calendar', value: '"mine"' }],
      asks: ['day'],
    })
  })

  it('waits for a name of its own and for every place that is to be written', () => {
    const why = (more: object, names: readonly string[] = [], picks: object = {}) => {
      const missing = missingIn({ ...draft(picks), ...more }, names)
      return missing === null ? null : missingText(missing)
    }
    expect(why({ name: ' ' })).toContain('起个名字')
    expect(why({ name: '长'.repeat(41) })).toContain('太长')
    expect(why({}, ['看忙闲'])).toContain('已经有')
    expect(why({}, [], { calendar: { how: 'fixed', text: '' } })).toContain('「calendar」')
  })
})

it('stands only while the service still says what the person read', () => {
  const look = lookOf(draft())
  const service = {
    tool: 'mcp__agenda',
    name: 'agenda',
    reach: 'ready',
    actions: [ACTION],
  } as const
  const at = (services: Parameters<typeof standingOf>[1]) => standingOf(look, services)
  expect(at([service])).toBe('stands')
  expect(at([{ ...service, actions: [{ ...ACTION, seen: 'd2' }] }])).toBe('changed')
  expect(at([{ ...service, actions: [] }])).toBe('gone')
  expect(at([])).toBe('gone')
  expect(at([{ ...service, reach: 'away', actions: [] }])).toBe('away')
  expect(at(null)).toBe('away')
  expect(standingText('stands')).toBeNull()
  for (const each of ['away', 'changed', 'gone'] as const)
    expect(standingText(each)).toContain('不')
})
