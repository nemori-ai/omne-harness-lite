import { expect, it } from 'vitest'
import { faultText, moveOf, placeOf, standingOf, talkOf } from '../src/model/words.ts'
import { exchangeOf, SLACK } from './fixtures/client.ts'

it('says how an account stands; one nobody looked at yet is being linked', () => {
  const states = ['linking', 'linked', 'away', 'fault', 'collides', null] as const
  expect(states.map(state => standingOf({ state }))).toEqual([
    'connecting',
    'available',
    'reconnecting',
    'connection',
    'attention',
    'connecting',
  ])
})

it('names what is wrong even of a platform that is gone', () => {
  expect(faultText({ kind: 'taken-away', what: 'slack' }, undefined)).toContain('这一家')
  expect(faultText({ kind: 'unreachable', what: null }, SLACK)).toContain('Slack')
  expect(faultText({ kind: 'key-missing', what: 'botToken' }, SLACK)).toContain(
    'Bot User OAuth Token',
  )
})

it('of a talk says who has it, and offers the one move there is', () => {
  const said = (more: Parameters<typeof exchangeOf>[1]) => {
    const { state, says } = talkOf(exchangeOf('e', more))
    return [state, says]
  }
  expect(said({ answers: 'assistant' })).toEqual([null, '助理在答'])
  expect(said({ state: 'taken' })).toEqual(['withYou', null])
  expect(said({ state: 'stopped', why: 'removed' })).toEqual(['stopped', '助理被移出去了'])
  expect(said({ state: 'over' })).toEqual(['ended', null])
  const moves = (['talking', 'taken', 'stopped', 'over'] as const).map(state =>
    moveOf(exchangeOf('e', { state })),
  )
  expect(moves).toEqual(['take-over', 'hand-back', 'hand-back', 'take-over'])
  expect(placeOf({ place: 'group', with: '#华东' })).toBe('#华东')
})
