import { decodeAgentExecutionId, decodeStepId } from '@omne-harness/agent-contract'
import { describe, expect, it } from 'vitest'
import { createHaltLedger } from '../src/halt-ledger.ts'
import { ok } from './host-support.ts'

const execution = (name: string) => ok(decodeAgentExecutionId(name))
const step = (ordinal: number) => ok(decodeStepId(`step-${String(ordinal)}`))
const halt = (at: number, closing = false) => ({
  step: step(at),
  failure: 'invalid' as const,
  closing,
})

describe('the halts of an execution at one step', () => {
  it('refuses the resume once the execution halted the limit of times at one step', () => {
    const ledger = createHaltLedger({ limit: 3, capacity: 8 })
    ledger.record(execution('a'), halt(2))
    ledger.record(execution('a'), halt(2))
    expect(ledger.refusal(execution('a'))).toBeNull()
    ledger.record(execution('a'), halt(2))
    expect(ledger.refusal(execution('a'))).toEqual({
      kind: 'invalid',
      field: 'execution',
      reason: 'halted 3 times at step-2 on invalid',
    })
  })

  it('counts the halts at one step, and starts again when the step moves', () => {
    const ledger = createHaltLedger({ limit: 2, capacity: 8 })
    ledger.record(execution('a'), halt(1))
    ledger.record(execution('a'), halt(2))
    expect(ledger.refusal(execution('a'))).toBeNull()
    ledger.record(execution('a'), halt(2))
    expect(ledger.refusal(execution('a'))?.kind).toBe('invalid')
  })

  it('counts a halt before the first step as its own step', () => {
    const ledger = createHaltLedger({ limit: 2, capacity: 8 })
    ledger.record(execution('a'), { step: null, failure: 'unavailable', closing: false })
    ledger.record(execution('a'), { step: null, failure: 'unavailable', closing: false })
    expect(ledger.refusal(execution('a'))).toMatchObject({
      reason: 'halted 2 times before the first step on unavailable',
    })
  })

  it('says the words of the last halt, where it has some', () => {
    const ledger = createHaltLedger({ limit: 2, capacity: 8 })
    ledger.record(execution('a'), halt(1))
    ledger.record(execution('a'), { ...halt(1), said: 'it names the check gate' })
    expect(ledger.refusal(execution('a'))?.reason).toBe(
      'halted 2 times at step-1 on invalid: it names the check gate',
    )
  })

  it('counts the halts of closing apart from the halts of advancing at the same step', () => {
    const ledger = createHaltLedger({ limit: 2, capacity: 8 })
    ledger.record(execution('a'), halt(2))
    ledger.record(execution('a'), halt(2, true))
    expect(ledger.refusal(execution('a'))).toBeNull()
    expect(ledger.stuckClosing(execution('a'))).toBeNull()
    ledger.record(execution('a'), halt(2, true))
    expect(ledger.stuckClosing(execution('a'))).toBe('halted 2 times at step-2 on invalid')
    expect(ledger.refusal(execution('a'))?.kind).toBe('invalid')
  })

  it('names no closing as stuck for halts of advancing, however many', () => {
    const ledger = createHaltLedger({ limit: 2, capacity: 8 })
    for (let stop = 0; stop < 4; stop += 1) ledger.record(execution('a'), halt(2))
    expect(ledger.refusal(execution('a'))?.kind).toBe('invalid')
    expect(ledger.stuckClosing(execution('a'))).toBeNull()
  })

  it('keeps each execution apart and forgets one that is named', () => {
    const ledger = createHaltLedger({ limit: 1, capacity: 8 })
    ledger.record(execution('a'), halt(1))
    expect(ledger.refusal(execution('b'))).toBeNull()
    ledger.forget(execution('a'))
    expect(ledger.refusal(execution('a'))).toBeNull()
  })

  it('drops the execution left alone the longest when it is full; that one counts from zero', () => {
    const ledger = createHaltLedger({ limit: 2, capacity: 2 })
    ledger.record(execution('a'), halt(1))
    ledger.record(execution('b'), halt(1))
    ledger.record(execution('a'), halt(1))
    ledger.record(execution('c'), halt(1))
    expect(ledger.refusal(execution('a'))?.kind).toBe('invalid')
    ledger.record(execution('b'), halt(1))
    expect(ledger.refusal(execution('b'))).toBeNull()
  })

  it('refuses exactly when the last halts at one step reach the limit', () => {
    const sequences = (length: number): number[][] =>
      length === 0
        ? [[]]
        : sequences(length - 1).flatMap(head => [0, 1, 2].map(at => [...head, at]))
    for (const limit of [1, 2, 3, 4])
      for (const steps of [1, 2, 3, 4, 5, 6].flatMap(sequences)) {
        const ledger = createHaltLedger({ limit, capacity: 8 })
        for (const at of steps) ledger.record(execution('a'), halt(at))
        const last = steps.at(-1)
        const run = steps.length - 1 - steps.findLastIndex(at => at !== last)
        expect(
          ledger.refusal(execution('a')) !== null,
          `${String(limit)}: ${steps.join(',')}`,
        ).toBe(run >= limit)
      }
  })
})
