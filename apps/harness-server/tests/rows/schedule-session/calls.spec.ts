import { describe, expect, it } from 'vitest'
import { readJsonText } from '@omne-harness/json-text'
import { firstRunIn, refusedBy, standingOf } from '../../../src/rows/schedule-session/calls.ts'

const adopted = { owner: 'o', name: 'coding', revision: 'v7', digest: 'sha256:x' }
type Work = Parameters<typeof standingOf>[0]
const standing = (stands: Work['stands'], change: Record<string, unknown> = {}) =>
  standingOf({
    kind: 'work',
    line: 'ses_1',
    segments: ['ses_1'],
    session: 'ses_1',
    stands,
    work: {
      run: { kind: 'none' },
      pending: [],
      frozen: null,
      definition: { name: 'coding', adopted },
      ...change,
    },
  } as never)

describe('where the work of a session stands, as a Job reads it', () => {
  it('names the work, the definition adopted and the run going', () => {
    expect(standing('running', { run: { kind: 'active', run: 'run-1' } })).toEqual({
      line: 'ses_1',
      usable: true,
      quiet: false,
      free: false,
      run: 'run-1',
      adopted: { name: 'coding', version: 'v7' },
    })
  })

  it.each([
    ['running', false, true],
    ['waiting', false, true],
    ['quiet', true, true],
    ['archived', true, false],
  ] as const)('that is %s is quiet: %s, still takes work: %s', (stands, quiet, usable) => {
    expect(standing(stands)).toMatchObject({ quiet, usable })
  })

  it('is free when it is quiet and no input that opens a round waits in it', () => {
    expect(standing('quiet')).toMatchObject({ free: true })
    expect(standing('quiet', { pending: ['in-1'], quietInputs: ['in-1'] })).toMatchObject({
      free: true,
    })
    expect(standing('quiet', { pending: ['in-1'] })).toMatchObject({ quiet: true, free: false })
    expect(standing('waiting')).toMatchObject({ free: false })
  })

  it('takes no work once it is frozen, also while its last run goes on', () => {
    for (const stands of ['frozen', 'running'] as const)
      expect(standing(stands, { frozen: {} }).usable).toBe(false)
  })
})

describe('what a refused creation of the session means to the Job', () => {
  it.each(['commit-unknown', 'unavailable', 'quarantined'])(
    'is unknown when Session answers %s: the same creation is asked again',
    kind => {
      expect(refusedBy({ kind } as never)).toEqual({ kind: 'unknown' })
    },
  )

  it('stands when Session holds this creation already, though it reads otherwise by now', () => {
    expect(refusedBy({ kind: 'conflict', operation: 'sop_the_same' } as never)).toEqual({
      kind: 'created',
    })
  })

  it('can be tried again when Session denies it: the grant of schedule may be installed again', () => {
    expect(refusedBy({ kind: 'denied' } as never)).toEqual({
      kind: 'refused',
      recoverable: true,
      reason: 'denied',
    })
  })

  it('never stands when the creation is invalid, and says which field and why', () => {
    expect(
      refusedBy({ kind: 'invalid', field: 'modes', reason: 'does not match' } as never),
    ).toEqual({ kind: 'refused', recoverable: false, reason: 'invalid: modes: does not match' })
  })
})

describe('the first run a page of the history says began', () => {
  const LIMITS = {
    maxBytes: 1024,
    maxDepth: 4,
    maxItems: 16,
    maxMembers: 16,
    maxStringLength: 256,
    maxNumberLength: 16,
  }
  /** A payload as Session hands it over: the tree its history keeps, never a plain object. */
  const payload = (value: unknown) => {
    const read = readJsonText(JSON.stringify(value), LIMITS)
    if (read.kind !== 'ok') throw new Error(read.kind)
    return read.value
  }
  const entry = (kind: string, value: unknown) => ({ kind, payload: payload(value) })
  const started = (run: unknown) => entry('run.started', { order: 1, run })

  it('is the run of the first entry that begins one, whatever stands before it', () => {
    const entries = [entry('input.accepted', { run: 'no' }), started('r-1'), started('r-2')]
    expect(firstRunIn(entries)).toBe('r-1')
  })

  it('is none when no entry begins a run, or the one that does names none', () => {
    expect(firstRunIn([])).toBeNull()
    expect(firstRunIn([entry('input.accepted', { run: 'r-1' })])).toBeNull()
    expect(firstRunIn([entry('run.started', {}), started('r-2')])).toBeNull()
    expect(firstRunIn([started(7)])).toBeNull()
    expect(firstRunIn([started(true)])).toBeNull()
    expect(firstRunIn([entry('run.started', ['run', 'r-1'])])).toBeNull()
    expect(firstRunIn([entry('run.started', null)])).toBeNull()
  })
})
