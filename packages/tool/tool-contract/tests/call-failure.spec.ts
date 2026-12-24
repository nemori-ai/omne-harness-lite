import { describe, expect, it } from 'vitest'
import { callFailureText, given, type CallFailure } from '../src/call-failure.ts'

const said = (failure: CallFailure) => callFailureText('Files write', failure)

describe('what a caller reads of a failed call', () => {
  const table: readonly (readonly [CallFailure, string])[] = [
    [
      {
        kind: 'invalid',
        problems: [
          { at: 'mode', got: '"add"', takes: 'one of create, replace, append' },
          { at: 'path', got: null, takes: 'needed: the file to write' },
        ],
      },
      'Files write did not run: 2 things to correct. mode: one of create, replace, append; you gave "add". path: needed: the file to write.',
    ],
    [
      {
        kind: 'needs',
        why: 'this session has no folder',
        first: 'choose one with SwitchWorkspace',
      },
      'Files write did not run: this session has no folder. First choose one with SwitchWorkspace. Then send the same call again.',
    ],
    [
      { kind: 'closed', why: 'the disk is read-only', instead: null },
      'Files write did not run: the disk is read-only. Sending it again will not help.',
    ],
    [
      { kind: 'closed', why: 'a.png is a picture', instead: 'copy it with Files copy' },
      'Files write did not run: a.png is a picture. Sending it again will not help. Instead: copy it with Files copy.',
    ],
    [
      { kind: 'stale', why: 'a.txt changed', now: 'version "7", you gave "5"', read: 'Files read' },
      'Files write changed nothing: a.txt changed. Now: version "7", you gave "5". Read it again with Files read, then decide.',
    ],
    [
      { kind: 'denied', why: 'the person did not allow it', change: null },
      'Files write did not run: the person did not allow it. Nothing in this call changes that: take another way, or tell the person.',
    ],
    [
      { kind: 'denied', why: 'a rule asks first', change: 'The person can allow it in Settings' },
      'Files write did not run: a rule asks first. The person can allow it in Settings.',
    ],
    [
      { kind: 'busy', why: 'the machine has no room for another command', again: 'later' },
      'Files write did not run: the machine has no room for another command. Nothing was done; send the same call again in a minute.',
    ],
    [
      {
        kind: 'refused',
        by: 'the page',
        words: 'HTTP 403',
        next: 'The same address will answer the same',
      },
      'Files write: the page refused it. Its words: HTTP 403. The same address will answer the same.',
    ],
    [
      { kind: 'unknown', what: 'the work was dispatched', look: 'Agents list' },
      'Files write: whether the work was dispatched is not known. Look with Agents list before you send it again.',
    ],
    [
      { kind: 'unknown', what: 'the message was sent', look: null },
      'Files write: whether the message was sent is not known. Nothing here can tell, and sending it again may do it twice.',
    ],
    [
      { kind: 'resend', what: 'the goal was set' },
      'Files write: whether the goal was set is not known. Send the same call again, unchanged: what took effect is recalled, not done twice.',
    ],
    [
      { kind: 'ungiven', why: 'it has 9 MiB, at most 1', read: 'Tools read_result' },
      'Files write ran to its end and its effects stand, but its result cannot be given: it has 9 MiB, at most 1. Do not send it again; read it with Tools read_result.',
    ],
    [
      { kind: 'fault', what: 'x is not a function', effect: 'unknown' },
      'Files write broke inside: x is not a function. This is a fault of the tool, not of your call. Whether part of it was done is not known: check before you send it again.',
    ],
  ]
  it.each(table.map(([failure, text]) => [failure.kind, failure, text] as const))(
    '%s',
    (_kind, failure, text) => {
      expect(said(failure)).toBe(text)
    },
  )

  it('never invites another call where another call can do it twice or can never pass', () => {
    const invites = /send the same call again/iu
    for (const [failure, text] of table)
      expect([failure.kind, invites.test(text)]).toEqual([
        failure.kind,
        ['needs', 'busy', 'resend'].includes(failure.kind),
      ])
  })

  it('shows a value back on one line, quoted and cut', () => {
    expect(given('a\nb')).toBe('"a\\nb"')
    expect(given(undefined)).toBe('undefined')
    const long = given('x'.repeat(5000))
    expect(long.length).toBeLessThan(340)
    expect(long).toContain('(5002 characters)')
  })
})
