import { randomUUID } from 'node:crypto'
import type {
  CommandFacility,
  CommandOutcome,
  FacilityResult,
  ProcessHandle,
} from '@omne-harness/execution-environment-contract'
import { startDirectoryRefusal } from '@omne-harness/execution-environment-host-local'
import type { Confine, Held } from './confining.ts'
import { onHost } from './inward.ts'
import { neverStarted, notRun, reportOf } from './receipt.ts'

type StartRequest = Parameters<CommandFacility<unknown>['start']>[0]

export function confinedCommands(
  held: Held,
  command: CommandFacility<unknown>,
  { confine, generation }: Readonly<{ confine: Confine; generation: string }>,
): CommandFacility<unknown> {
  async function start(request: StartRequest): Promise<FacilityResult<ProcessHandle>> {
    const { requestId } = request
    const refusal = await startDirectoryRefusal(request.cwd)
    if (refusal !== undefined) return { kind: 'rejected', requestId, reason: refusal }
    const made = await confine(held, request)
    if (made.kind === 'cannot')
      return {
        kind: 'done',
        requestId,
        value: neverStarted(randomUUID(), generation, made.why),
      }
    const { confined, env } = made
    const [executable, ...before] = confined.prefix
    const args = [...before, request.executable, ...request.args]
    const started = await command.start(onHost({ ...request, executable, args, env }))
    if (started.kind !== 'done') {
      confined.forget()
      void confined.held()
      return started
    }
    const settled = async (outcome: CommandOutcome): Promise<CommandOutcome> => {
      const [inForce, confinement] = await Promise.all([
        confined.held(),
        reportOf(held.sandbox.door, made, outcome),
      ])
      confined.forget()
      if (inForce.kind === 'not-held') return notRun(inForce.why, outcome.output)
      return { ...outcome, confinement }
    }
    const { value } = started
    return { ...started, value: { ...value, result: value.result.then(settled) } }
  }

  const { retention } = command
  return {
    ...command,
    start,
    ...(retention === undefined
      ? {}
      : {
          retention: {
            list: request => retention.list(onHost(request)),
            ...(retention.stop && { stop: request => retention.stop!(onHost(request)) }),
            ...(retention.output && { output: request => retention.output!(onHost(request)) }),
          },
        }),
  }
}
