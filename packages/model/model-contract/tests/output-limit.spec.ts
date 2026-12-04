import fc from 'fast-check'
import { expect, it } from 'vitest'
import {
  contextTokensOf,
  fittingOutputLimit,
  withOutputLimit,
  type ContextLimits,
  type Parameter,
} from '../src/index.ts'

const limits = (window: bigint, output: bigint, input: bigint | null = null): ContextLimits => ({
  window: { provided: String(window), upstream: [] },
  input: input === null ? null : { provided: String(input), upstream: [] },
  output: { provided: String(output), upstream: [] },
  compactionTriggerPercent: '95',
})
const tokens = (max: bigint) => fc.bigInt({ min: 1n, max })

it('carries no output limit while the input and the largest output fit the window together', () => {
  fc.assert(
    fc.property(
      tokens(2_000_000n),
      tokens(600_000n),
      tokens(2_000_000n),
      (window, output, input) => {
        fc.pre(input + output <= window)
        expect(fittingOutputLimit(limits(window, output), input)).toBeNull()
      },
    ),
  )
})

it('shrinks the output limit to the room the input leaves, never below one token', () => {
  fc.assert(
    fc.property(
      tokens(2_000_000n),
      tokens(600_000n),
      tokens(2_000_000n),
      (window, output, input) => {
        fc.pre(input + output > window)
        const limit = fittingOutputLimit(limits(window, output), input)
        expect(limit).toBe(window - input > 1n ? window - input : 1n)
        expect(limit! <= output).toBe(true)
        if (input < window) expect(input + limit!).toBe(window)
      },
    ),
  )
})

it('carries no output limit when the input and the largest output fill the window exactly', () => {
  expect(fittingOutputLimit(limits(1000n, 400n), 600n)).toBeNull()
  expect(fittingOutputLimit(limits(1000n, 400n), 601n)).toBe(399n)
})

it('carries no output limit when the profile counts the input on its own limit', () => {
  expect(fittingOutputLimit(limits(1000n, 900n, 800n), 700n)).toBeNull()
})

it('counts the context of a request as its input and the output limit it carries', () => {
  fc.assert(
    fc.property(
      tokens(2_000_000n),
      tokens(600_000n),
      tokens(2_000_000n),
      (window, output, input) => {
        const context = limits(window, output)
        const carried = fittingOutputLimit(context, input) ?? output
        expect(contextTokensOf(context, input)).toBe(input + carried)
      },
    ),
  )
  // minimax-m4: a 1M window, a 524,288 output; at 600k of input the request ends at the window.
  expect(contextTokensOf(limits(1_000_000n, 524_288n), 600_000n)).toBe(1_000_000n)
})

it('replaces a larger output limit and keeps a smaller one', () => {
  const temperature: Parameter = { kind: 'temperature', value: 0.2 }
  const max = (value: string): Parameter => ({ kind: 'max-output-tokens', value })
  expect(withOutputLimit([temperature], null)).toEqual([temperature])
  expect(withOutputLimit([temperature], 400n)).toEqual([temperature, max('400')])
  expect(withOutputLimit([max('1000'), temperature], 400n)).toEqual([temperature, max('400')])
  expect(withOutputLimit([max('300'), temperature], 400n)).toEqual([max('300'), temperature])
  expect(withOutputLimit([max('400'), temperature], 400n)).toEqual([max('400'), temperature])
})
