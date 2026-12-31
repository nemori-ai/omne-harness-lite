import type {
  CommandOutcome,
  FacilityResult,
  ProcessHandle,
  TerminalFacility,
  TerminalRef,
} from '@omne-harness/execution-environment-contract'
import {
  startDirectoryRefusal,
  type HostTerminalRequest,
} from '@omne-harness/execution-environment-host-local'
import type { Confine, Held, Ready } from './confining.ts'
import { onHost } from './inward.ts'
import { reportOf } from './receipt.ts'
import type { Sandbox } from './sandboxes.ts'

type Kept = Readonly<{ sandbox: Sandbox; made: Extract<Ready, { kind: 'ready' }> }>
/** The sandbox each terminal lives in, which outlasts the call that opened it. */
export type OpenTerminals = Map<string, Kept>
type CreateRequest = Parameters<TerminalFacility<unknown>['create']>[0]
type ExecuteRequest = Parameters<TerminalFacility<unknown>['execute']>[0]

/** What the shell is told its script by; the launcher hands them on. */
const CHANNELS = [7, 8]

export function confinedTerminals(
  { sandbox, input }: Held,
  terminal: TerminalFacility<unknown>,
  {
    confine,
    open,
    taken,
  }: Readonly<{
    confine: Confine
    open: OpenTerminals
    /** Those of other calls this one answers for until it is over. */
    taken: Set<Sandbox>
  }>,
): TerminalFacility<unknown> {
  async function create(
    request: CreateRequest,
  ): Promise<FacilityResult<{ readonly terminal: TerminalRef }>> {
    const { requestId } = request
    const refusal = await startDirectoryRefusal(request.cwd)
    if (refusal !== undefined) return { kind: 'rejected', requestId, reason: refusal }
    const made = await confine({ sandbox, input }, request, CHANNELS)
    if (made.kind === 'cannot') return { kind: 'rejected', requestId, reason: 'unavailable' }
    const { confined, env } = made
    const asked: HostTerminalRequest = { ...request, env, launchedBy: confined.prefix }
    const created = await terminal.create(onHost(asked))
    const inForce = await confined.held()
    if (created.kind !== 'done') {
      confined.forget()
      return created
    }
    if (inForce.kind === 'not-held') {
      confined.forget()
      await terminal.close(onHost({ ...request, terminal: created.value.terminal }))
      return { kind: 'rejected', requestId, reason: 'unavailable' }
    }
    const { id } = created.value.terminal
    open.set(id, { sandbox, made })
    void sandbox.ended.then(() => {
      open.delete(id)
      confined.forget()
    })
    return created
  }

  async function execute(request: ExecuteRequest): Promise<FacilityResult<ProcessHandle>> {
    const kept = open.get(request.terminal.id)
    if (kept === undefined)
      return { kind: 'rejected', requestId: request.requestId, reason: 'notFound' }
    const { made } = kept
    const env = Object.fromEntries(
      Object.entries(request.env ?? {}).filter(([name]) => !made.enforced.has(name)),
    )
    const started = await terminal.execute(onHost({ ...request, env }))
    if (started.kind !== 'done') return started
    const settled = async (outcome: CommandOutcome): Promise<CommandOutcome> => ({
      ...outcome,
      confinement: await reportOf(kept.sandbox.door, made, outcome),
    })
    const { value } = started
    return { ...started, value: { ...value, result: value.result.then(settled) } }
  }

  const { retention } = terminal
  return {
    create,
    execute,
    close: request => terminal.close(onHost(request)),
    list: request => terminal.list(onHost(request)),
    ...(retention === undefined
      ? {}
      : {
          retention: {
            /** Whoever takes it up answers for it, and is asked of every destination anew. */
            async attach(request) {
              const kept = open.get(request.terminal.id)
              if (kept === undefined)
                return { kind: 'rejected', requestId: request.requestId, reason: 'notFound' }
              const attached = await retention.attach(onHost(request))
              if (attached.kind === 'done') {
                await kept.sandbox.heldBy(input)
                taken.add(kept.sandbox)
              }
              return attached
            },
            detach: request => retention.detach(onHost(request)),
          },
        }),
  }
}
