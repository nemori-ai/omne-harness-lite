import { succeed } from '@omne-harness/operation-result'
import type { ToolPositionsInput } from '../src/ledger-positions.ts'
import { evidence } from './runtime-values.ts'

/** A clock for the position table: every segment it closes ran 1500 ms, and it says which segments it began. */
export function positionsClock(begun: string[] = []): ToolPositionsInput<unknown>['clock'] {
  return {
    now: () => '2026-01-01T00:00:00.000Z',
    begin: async ({ operation }) => {
      begun.push(operation)
      return succeed({
        operation,
        source: 'test-clock',
        epoch: '1',
        marker: evidence(`segment-${String(begun.length)}`),
      })
    },
    elapsed: async marker => succeed({ milliseconds: '1500', evidence: marker }),
  }
}
