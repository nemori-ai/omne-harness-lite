import { describe, expect, it } from 'vitest'
import type { SessionCommand, WorkSnapshot } from '@omne-harness/session-contract'
import { commandBasis } from '../src/worker/command-history.ts'

const E = 'run-1/execution'
const ACTIVE = 'run-2/execution'
const quiet = { run: { kind: 'terminal' }, pending: [] } as unknown as WorkSnapshot
const running = {
  run: { kind: 'active', execution: { execution: ACTIVE } },
  pending: [],
} as unknown as WorkSnapshot
const receive = (fact: Record<string, unknown>) =>
  ({ kind: 'receive', input: { fact } }) as unknown as SessionCommand

describe('the executions a command reads the history of', () => {
  const refused = receive({ kind: 'control-refused', control: 'sop_x', execution: E })

  it('a refused control reads the execution it names, whether or not a Run is active', () => {
    expect(commandBasis(refused, quiet)?.focus).toEqual({ executions: [E], event: null })
    expect(commandBasis(refused, running)?.focus).toEqual({ executions: [E], event: null })
  })

  it('another fact reads the execution of the active Run, and none without one', () => {
    const exit = receive({ kind: 'agent-exit' })
    expect(commandBasis(exit, running)?.focus).toEqual({ executions: [ACTIVE], event: null })
    expect(commandBasis(exit, quiet)?.focus).toEqual({ executions: [], event: null })
  })
})
