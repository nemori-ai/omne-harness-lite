import { describe, expect, it } from 'vitest'
import { isUnreadIn, jobStep, type Job, type JobEvent, type JobStep } from '../src/job.ts'

const at = (state: JobStep['next']['state'], given = 0, told = false) => ({ state, given, told })
const EVENTS: readonly JobEvent[] = ['opened', 'refused', 'going', 'rests', 'gone', 'gives']
const short = ({ next, word, again }: JobStep) =>
  `${next.state} ${String(next.given)}${next.told ? ' told' : ''}${word === null ? '' : ` says ${word}`}${again ? ', again' : ''}`

describe('every state of a job meets everything that can happen to it', () => {
  it.each([
    [
      at('opening'),
      [
        'working 0, again',
        'over 0 told says unmade',
        'opening 0, again',
        'opening 0, again',
        'over 0 told says unmade',
        'working 1 says made',
      ],
    ],
    [
      at('working'),
      [
        'working 0, again',
        'over 0 told says unmade',
        'working 0, again',
        'working 0 told says unmade',
        'over 0 told says unmade',
        'working 1 says made',
      ],
    ],
    [
      at('working', 0, true),
      [
        'working 0 told',
        'over 0 told',
        'working 0 told',
        'working 0 told',
        'over 0 told',
        'working 1 told says made',
      ],
    ],
    [
      at('working', 1),
      ['working 1', 'over 1', 'working 1', 'working 1', 'over 1', 'working 2 says made'],
    ],
    [at('over', 0, true), EVENTS.map(() => 'over 0 told')],
    [at('over', 1), EVENTS.map(() => 'over 1')],
  ])('%j', (now, then) => {
    expect(EVENTS.map(event => short(jobStep(now, event)))).toEqual(then)
  })
})

it('whatever happens in whatever order, that nothing came is said at most once, and never after something did', () => {
  const walks = (now: JobStep['next'], depth: number, unmade: number, made: number): void => {
    if (depth === 0) return
    for (const event of EVENTS) {
      const { next, word } = jobStep(now, event)
      const says = unmade + Number(word === 'unmade')
      expect(says).toBeLessThanOrEqual(1)
      expect(word === 'unmade' && made > 0).toBe(false)
      expect(now.state === 'over' && next.state !== 'over').toBe(false)
      walks(next, depth - 1, says, made + Number(word === 'made'))
    }
  }
  walks(at('opening'), 5, 0, 0)
})

it('what is made in a workspace is unread there until it was handed over or put away', () => {
  const shows = { workspace: 'w', instance: 'i', place: '{}' }
  const made = (next: JobStep['next'], workspace = 'w') =>
    isUnreadIn([{ ...next, shows: { ...shows, workspace } } as Job], shows)
  expect([made(at('opening')), made(at('working')), made(at('working', 0, true))]).toEqual([
    true,
    true,
    true,
  ])
  expect([made(at('working', 1)), made(at('over')), made(at('working'), 'other')]).toEqual([
    false,
    false,
    false,
  ])
  // In a copy of its own nobody who answers sees it.
  for (const copy of ['held', 'letting', 'let'] as const)
    expect(isUnreadIn([{ ...at('working'), shows, copy } as Job], shows)).toBe(false)
  expect(isUnreadIn([], shows)).toBe(false)
  expect(isUnreadIn([{ ...at('working'), shows } as Job], null)).toBe(false)
})
