import { expect, it } from 'vitest'
import { callFailureText, type CallFailure } from '@omne-harness/tool-contract/provider'
import { programFailureBounded, programFailureOf } from '../src/program-failure.ts'

const why = 'why'
type Kind = CallFailure['kind']
const told: Readonly<Record<Kind, readonly [CallFailure, string, string]>> = {
  invalid: [
    { kind: 'invalid', problems: [{ at: 'path', got: '7', takes: 'it takes text' }] },
    'invalid',
    'none',
  ],
  needs: [{ kind: 'needs', why, first: 'do it' }, 'failed', 'none'],
  closed: [{ kind: 'closed', why, instead: null }, 'unsupported', 'none'],
  stale: [{ kind: 'stale', why, now: null, read: 'Files read' }, 'failed', 'none'],
  denied: [{ kind: 'denied', why, change: null }, 'denied', 'none'],
  busy: [{ kind: 'busy', why, again: 'now' }, 'unavailable', 'none'],
  refused: [{ kind: 'refused', by: 'them', words: 'no', next: null }, 'failed', 'unknown'],
  unknown: [{ kind: 'unknown', what: 'it ran', look: null }, 'unknown', 'unknown'],
  resend: [{ kind: 'resend', what: 'it ran' }, 'unknown', 'unknown'],
  ungiven: [{ kind: 'ungiven', why, read: null }, 'limit', 'occurred'],
  reported: [{ kind: 'reported', text: 'its own words' }, 'failed', 'unknown'],
  fault: [{ kind: 'fault', what: 'it broke', effect: 'unknown' }, 'failed', 'unknown'],
}

it.each(Object.entries(told))(
  'a program catches %s by a kind and an effect, with the words any caller reads',
  (_kind, [failure, kind, effect]) => {
    const message = callFailureText('Files read', failure)
    expect(programFailureOf(failure, message)).toEqual({ kind, effect, message })
  },
)

it.each([
  ['none', 'none'],
  ['done', 'occurred'],
  ['unknown', 'unknown'],
] as const)('a fault whose effect is %s is told as %s', (effect, expected) => {
  expect(programFailureOf({ kind: 'fault', what: why, effect }, why).effect).toBe(expected)
})

it('keeps one bounded text of the words, and cuts no character in two', () => {
  const message = `${'x'.repeat(8191)}\u{1F600}`
  const kept = programFailureBounded({ kind: 'failed', effect: 'none', message }).message
  expect(kept).toHaveLength(8192)
  expect(kept.isWellFormed()).toBe(true)
})
