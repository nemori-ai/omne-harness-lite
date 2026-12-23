// @module-tag slow
// A service stops while a call still owes the return of its execution environment. The one that starts after it holds
// the state directory, so the process before it is gone: it settles the debt instead of asking about it for ever.
import { expect, it } from 'vitest'
import type { ExecutionEnvironment } from '@omne-harness/execution-environment-contract'
import {
  historyOf,
  onReleaseTreeRuns,
  pollUntil,
  toolCallsThenText,
  toolLedger,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const shell = (world: ReleaseTree) =>
  toolLedger(world.storageRoot).find(row => row.tool === 'Shell' && row.phase === 'settled')

/** Every lease given from here on says its return is not confirmed yet: the debt a crash in between leaves behind. */
function withholdReturns(world: ReleaseTree): void {
  type Acquire = ExecutionEnvironment<unknown>['acquire']
  const environment = world.scope.get('executionEnvironment') as unknown as { onAcquire: Acquire }
  const acquire = environment.onAcquire.bind(environment)
  const withheld: Acquire = async (...args) => {
    const answer = await acquire(...args)
    const release = async () => ({ kind: 'pending', resources: [] }) as const
    return answer.kind === 'acquired' ? { ...answer, lease: { ...answer.lease, release } } : answer
  }
  Object.assign(environment, { onAcquire: withheld })
}

it(
  'a return owed when the service stopped is made after it starts again, and nothing is left to do',
  { timeout: 300_000 },
  async () => {
    const script = toolCallsThenText(() => [
      {
        id: 'call_echo',
        tool: 'Shell',
        arguments: JSON.stringify({
          command: 'execute',
          intent: 'say it',
          params: { script: 'echo hello' },
        }),
      },
    ])
    const exits = await onReleaseTreeRuns({ script, permission: 'bypass-permissions' }, [
      async world => {
        withholdReturns(world)
        const session = await world.startSession('say hello')
        await pollUntil(
          'the Run to end',
          () => historyOf(world, session),
          entries => entries.some(entry => entry.kind === 'run.terminal'),
        )
        expect(shell(world)?.tasks).toContain('release')
      },
      async world => {
        const row = await pollUntil(
          'the return the call owes to be made',
          () => shell(world),
          found => found !== undefined && !found.tasks.includes('release'),
        )
        expect(row).toMatchObject({ phase: 'settled', terminal: 'completed' })
        expect(world.serverOutput().join('')).not.toContain('environment-release')
      },
    ])
    expect(exits).toEqual([0, 0])
  },
)
