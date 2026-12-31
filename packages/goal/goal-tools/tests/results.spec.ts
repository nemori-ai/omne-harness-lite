import { describe, expect, it } from 'vitest'
import type { GoalRefusal } from '@omne-harness/goal-contract'
import { callFailureText } from '@omne-harness/tool-contract/provider'
import type { GoalCommandName } from '../src/index.ts'
import { answered } from '../src/results.ts'

const told = (command: GoalCommandName, outcome: Parameters<typeof answered>[1]): string => {
  const answer = answered(command, outcome, String)
  if (!('failure' in answer)) throw new Error('not a failure')
  return callFailureText(`Goal ${command}`, answer.failure)
}

const REFUSED: readonly (readonly [GoalCommandName, GoalRefusal, string])[] = [
  [
    'track',
    { kind: 'state', reason: 'no-live-goal' },
    'Goal track did not run: this session has no goal in progress or paused. First propose one with Goal propose. Then send the same call again.',
  ],
  [
    'propose',
    { kind: 'state', reason: 'no-live-goal' },
    'Goal propose did not run: this session has no goal in progress or paused, so there is nothing to change. Sending it again will not help. Instead: propose a new one: give body in place of changes.',
  ],
  [
    'propose',
    { kind: 'state', reason: 'goal-in-progress' },
    'Goal propose did not run: this session already has a goal that is not settled. Sending it again will not help. Instead: propose changes to it; Goal show gives its entries.',
  ],
  [
    'propose',
    { kind: 'state', reason: 'nobody-attends' },
    'Goal propose did not run: nobody attends this session, so its goal is not changed here. Sending it again will not help. Instead: go on with the work as it was given.',
  ],
  [
    'propose',
    { kind: 'state', reason: 'attended' },
    'Goal propose did not run: a person attends this session and decides that. Nothing in this call changes that: take another way, or tell the person.',
  ],
  [
    'propose',
    { kind: 'state', reason: 'not-its-cause' },
    'Goal propose did not run: the goal is not paused by that exit. Sending it again will not help. Instead: see where it stands with Goal show.',
  ],
  [
    'propose',
    { kind: 'state', reason: 'budget-used-up' },
    'Goal propose did not run: the budget of the goal is used up, so it does not go on as it stands. Sending it again will not help. Instead: propose changes that raise the budget by as much as the person said.',
  ],
  [
    'propose',
    { kind: 'card', reason: 'not-a-member' },
    'Goal propose did not run: the card was not answered by a member of this session. Nothing in this call changes that: take another way, or tell the person.',
  ],
  [
    'propose',
    { kind: 'card', reason: 'not-confirmed' },
    'Goal propose did not run: the card was not answered with the confirm option. Nothing in this call changes that: take another way, or tell the person.',
  ],
  [
    'propose',
    { kind: 'card', reason: 'already-used' },
    'Goal propose changed nothing: the card already wrote its revision. Read it again with Goal show, then decide.',
  ],
  [
    'propose',
    { kind: 'card', reason: 'stale-base' },
    'Goal propose changed nothing: the goal changed after this card was drafted, so what the person confirmed was not set. Read it again with Goal show, then decide.',
  ],
  [
    'propose',
    { kind: 'card', reason: 'content-differs' },
    'Goal propose did not run: the card showed another body than this proposal. Sending it again will not help. Instead: propose again.',
  ],
  [
    'propose',
    {
      kind: 'invalid',
      issues: [
        { entry: 'A1', field: 'evidence', problem: 'there is no metric M9' },
        { entry: null, field: 'purpose', problem: 'a goal needs a purpose' },
      ],
    },
    'Goal propose did not run: 2 things to correct. A1.evidence: there is no metric M9. purpose: a goal needs a purpose.',
  ],
  [
    'track',
    { kind: 'denied' },
    'Goal track did not run: this session may not do that; one that examines for a goal has only brief and submit. Nothing in this call changes that: take another way, or tell the person.',
  ],
  [
    'submit',
    { kind: 'denied' },
    'Goal submit did not run: brief and submit are for the session that examines for a goal; this one examines for none, or no batch is out. Nothing in this call changes that: take another way, or tell the person.',
  ],
  [
    'submit',
    { kind: 'differs' },
    'Goal submit did not run: this batch was already handed in with other readings, and a batch is handed in once. Sending it again will not help. Instead: read Goal brief, which shows the batch that is out now, if there is one.',
  ],
  [
    'track',
    { kind: 'another-goal' },
    'Goal track changed nothing: the goal was replaced by another one meanwhile. Read it again with Goal show, then decide.',
  ],
  [
    'propose',
    { kind: 'no-such-card' },
    'Goal propose did not run: the card of this call is not there any more, so nothing was set. Sending it again will not help. Instead: propose again.',
  ],
  [
    'show',
    { kind: 'no-such-session' },
    'Goal show broke inside: the goal services do not know the session of this call. This is a fault of the tool, not of your call. Nothing was done.',
  ],
]

describe('a refusal of the goal services as the model reads it', () => {
  it.each(REFUSED)('%s: %j', (command, reason, text) => {
    expect(told(command, { kind: 'refused', reason })).toBe(text)
  })
})

describe('what the goal services answered, as the result of a call', () => {
  it('done is the text of the value under the name of the command', () => {
    expect(answered('show', { kind: 'done', value: 3, recalled: false }, String)).toEqual({
      ok: 'done Goal show\n3',
    })
  })
  it('no basis says that nothing was done; an unknown end says how to find out', () => {
    expect(told('track', { kind: 'basis-unavailable' })).toBe(
      'Goal track broke inside: the goal services do not answer now. This is a fault of the tool, not of your call. Nothing was done.',
    )
    expect(told('propose', { kind: 'unknown' })).toBe(
      'Goal propose: whether the goal was set is not known. Look with Goal show before you send it again.',
    )
    expect(told('submit', { kind: 'unknown' })).toBe(
      'Goal submit: whether the readings were handed in is not known. Send the same call again, unchanged: what took effect is recalled, not done twice.',
    )
  })
})

it('says why a goal was not written, and whether asking again helps', () => {
  const said = 'command_limit: 9 > 8'
  expect(told('track', { kind: 'basis-unavailable', said, lasting: true })).toContain(
    'the goal was not written: command_limit: 9 > 8; asking again does not help',
  )
  expect(told('track', { kind: 'basis-unavailable', said: 'queue_full' })).toContain(
    'the goal was not written: queue_full.',
  )
})
