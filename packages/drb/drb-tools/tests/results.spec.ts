import { describe, expect, it } from 'vitest'
import { callFailureText } from '@omne-harness/tool-contract/provider'
import { answered, refusalOf, unsettled, type Called } from '../src/results.ts'

const lost = (command: Called['command'], params: object = {}) => {
  const answer = unsettled({ command, params })
  if (!('failure' in answer)) throw new Error('done')
  return callFailureText(`DRB ${command}`, answer.failure)
}
const AGAIN = 'Send the same call again, unchanged: what took effect is recalled, not done twice.'
const LOOK = (at: string) => `Look with DRB ${at} before you send it again.`

describe('a call whose end is not known', () => {
  it.each([
    ['do', 'whether the operation was done, or how it ended, is not known.'],
    ['create', 'whether the DRB was made is not known.'],
    ['derive', 'whether the DRB was made is not known.'],
    ['handoff', 'whether the handoff arrived is not known.'],
    ['note', 'whether the remark was recorded is not known.'],
  ] as const)('%s under a request key is sent again as it was', (command, text) => {
    expect(lost(command, { request: 'r1' })).toBe(`DRB ${command}: ${text} ${AGAIN}`)
  })

  it.each([
    ['do', 'the operation was done, or how it ended,', 'history'],
    ['note', 'the remark was recorded', 'history'],
    ['use', 'this session uses it', 'show without drb'],
    ['leave', 'this session left it', 'show without drb'],
    ['adjust', 'the change was made', 'show'],
    ['subscribe', 'the subscription was set', 'show'],
    ['unsubscribe', 'the subscription was taken off', 'show'],
    ['release', 'the DRB was released', 'show'],
    ['delete', 'the DRB was deleted', 'find'],
  ] as const)('%s without a request key is looked up first', (command, what, look) => {
    expect(lost(command)).toBe(`DRB ${command}: whether ${what} is not known. ${LOOK(look)}`)
  })
})

describe('a refusal of DRB as the model reads it', () => {
  const told = (code: string, detail?: Readonly<Record<string, string>>) =>
    callFailureText(
      'DRB do',
      refusalOf({
        code,
        reason: 'why',
        next: 'what next',
        ...(detail === undefined ? {} : { detail }),
      }),
    )
  it.each([
    [
      'released',
      undefined,
      ' did not run: why. Sending it again will not help. Instead: what next.',
    ],
    [
      'released',
      { at: 'x' },
      ' did not run: why (at "x"). Sending it again will not help. Instead: what next.',
    ],
    [
      'out-of-reach',
      undefined,
      ' did not run: why. First what next. Then send the same call again.',
    ],
    [
      'stale-revision',
      undefined,
      ' changed nothing: why. Read it again with DRB show, then decide.',
    ],
    [
      'impact-changed',
      { basis: 'b' },
      ' changed nothing: why. Now: basis "b". Read it again with DRB impact, then decide.',
    ],
    [
      'refused-by-tool',
      undefined,
      ': the tool behind this member refused it. Its words: why. what next.',
    ],
    ['refused-by-consumer', undefined, ': the session refused it. Its words: why. what next.'],
  ])('%s with %j', (code, detail, text) => {
    expect(told(code, detail)).toBe(`DRB do${text}`)
  })
})

it('says why a DRB was not written, and whether asking again helps', () => {
  const told = (reason: string, lasting?: boolean) => {
    const answer = answered(
      { command: 'adjust', params: {} },
      { kind: 'basis-unavailable', reason, ...(lasting === undefined ? {} : { lasting }) },
      String,
    )
    if (!('failure' in answer)) throw new Error('not a failure')
    return callFailureText('DRB adjust', answer.failure)
  }
  expect(told('command_limit: 9 > 8', true)).toBe(
    'DRB adjust broke inside: command_limit: 9 > 8; asking again does not help. This is a fault of the tool, not of your call. Nothing was done.',
  )
  expect(told('queue_full')).toContain('broke inside: queue_full. This is')
})
