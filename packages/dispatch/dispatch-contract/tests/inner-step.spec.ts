import { describe, expect, it } from 'vitest'
import {
  DISPATCH_MODES,
  dispatchSchema,
  dispatchesInnerSteps,
} from '@omne-harness/dispatch-contract'
import { dispatchIn } from './cells.ts'

describe('what a session dispatches is an inner step by where that session came from', () => {
  it('is none for a session no dispatch created', () => {
    expect(dispatchesInnerSteps(null)).toBe(false)
  })

  it('is one for a carrier, inherited below it, and never for a session handed off', () => {
    const cells = DISPATCH_MODES.flatMap(mode =>
      [false, true].map(isInnerStep => [
        mode,
        isInnerStep,
        dispatchesInnerSteps({ mode, isInnerStep }),
      ]),
    )
    expect(cells).toEqual([
      ['spawn', false, false],
      ['spawn', true, true],
      ['delegate', false, false],
      ['delegate', true, true],
      ['handoff', false, false],
      ['handoff', true, false],
      ['workflow', false, true],
      ['workflow', true, true],
    ])
  })

  it('is said to be none by a record written before it was kept', () => {
    const { isInnerStep: _isInnerStep, ...before } = dispatchIn('reported')
    expect(dispatchSchema.parse(before).isInnerStep).toBe(false)
  })
})
