import { randomUUID } from 'node:crypto'
import type {
  CommandFacility,
  CommandOutcome,
  FacilityRequest,
  FacilityResult,
  ProcessHandle,
  ProviderAcquireInput,
} from '@omne-harness/execution-environment-contract'
import { startDirectoryRefusal } from '@omne-harness/execution-environment-host-local'
import type { TenantId } from '@omne-harness/legal-identity'
import type { Confined, SandboxBackend } from './backend.ts'
import { sandboxVariables } from './environment.ts'
import { HOST } from './inward.ts'
import { realPlace, realScope, repositoryAround, settingsIn } from './machine.ts'
import { neverStarted, notRun, nothingMet } from './receipt.ts'
import { confinementRulesOf, type HiddenPlace } from './rules.ts'
import type { Slot } from './slots.ts'

/** What of this machine a sandbox is made with. */
export type SandboxMachine = Readonly<{
  home: string
  /** Out of sight in every sandbox: the secrets of the person, the state of this system. */
  hidden: readonly HiddenPlace[]
  /** The system and the tools installed. */
  installed: readonly string[]
  /** Kept between the sandboxes of a tenant: what their package managers downloaded. Null: nothing is. */
  cacheOf(tenant: TenantId): Promise<string | null>
  /** Who listens on this machine now, told whole by a port known to be listened on. Undefined: it cannot be told. */
  listening(known: number | null): Promise<ReadonlySet<number> | undefined>
}>

/** A sandbox as one acquisition holds it. */
export type Held = Readonly<{ slot: Slot; input: ProviderAcquireInput; letGo: () => void }>

type StartRequest = Parameters<CommandFacility<unknown>['start']>[0]

/** The facility of the host provider, asked for the host by whoever asks this one for the sandbox. */
const onHost = <R extends FacilityRequest<unknown>>(request: R): R => ({
  ...request,
  binding: HOST,
})

type Needs = Readonly<{ generation: string; backend: SandboxBackend; machine: SandboxMachine }>

export function createConfinedCommands({ generation, backend, machine }: Needs) {
  /** What the sandbox of this start may do, or the place that keeps it from being made. */
  async function confinementFor({ slot, input: acquired }: Held, cwd: string) {
    const temporary = backend.temporaryOf(slot.index)
    const [real, start, settings, cache, listening] = await Promise.all([
      realScope(acquired.placement.filesScope ?? {}),
      realPlace(cwd),
      settingsIn(machine.home),
      machine.cacheOf(acquired.tenant),
      machine.listening(null),
    ])
    const roots = [real.scope.write ?? []].flat()
    const repositories = await Promise.all([start, ...roots].map(repositoryAround))
    const rules = confinementRulesOf({
      scope: real.scope,
      hidden: [...machine.hidden, ...backend.hidden],
      readable: [...machine.installed, ...settings],
      own: [temporary, ...backend.own, ...(cache === null ? [] : [cache])],
      repositories: repositories.flatMap(({ shared }) => shared),
      kept: repositories.flatMap(({ kept }) => kept),
    })
    if ('refused' in rules) return rules
    const missing = [...real.gone, ...rules.withheld].map(root => `${root} cannot be written here`)
    if (listening === undefined)
      missing.push('the ports in use could not be read, so none here is reached')
    return {
      confinement: {
        slot: slot.index,
        areas: rules.areas,
        door: null,
        closed: listening === undefined ? ('all' as const) : [...listening],
      },
      places: { temporary, cache },
      missing,
    }
  }

  const settled = async (
    confined: Confined,
    outcome: CommandOutcome,
    missing: readonly string[],
  ): Promise<CommandOutcome> => {
    const held = await confined.held()
    if (held.kind === 'not-held') return notRun(held.why, outcome.output)
    return { ...outcome, confinement: { ...nothingMet, missing } }
  }

  async function start(
    held: Held,
    command: CommandFacility<unknown>,
    request: StartRequest,
  ): Promise<FacilityResult<ProcessHandle>> {
    const { requestId } = request
    const refusal = await startDirectoryRefusal(request.cwd)
    if (refusal !== undefined) return { kind: 'rejected', requestId, reason: refusal }
    const never = (why: string): FacilityResult<ProcessHandle> => ({
      kind: 'done',
      requestId,
      value: neverStarted(randomUUID(), generation, why),
    })
    const made = await confinementFor(held, request.cwd)
    if ('refused' in made)
      return never(
        `${made.refused} is out of sight in the sandbox, so nothing runs with it as a root`,
      )
    let confined: Confined
    try {
      const { executable, args } = request
      confined = await backend.confine(made.confinement, { executable, args })
    } catch (error) {
      return never(
        `the sandbox could not be made: ${error instanceof Error ? error.message : 'it threw'}`,
      )
    }
    const started = await command.start(
      onHost({
        ...request,
        executable: confined.executable,
        args: confined.args,
        env: sandboxVariables(request.env, made.places, made.confinement.door),
      }),
    )
    if (started.kind !== 'done') {
      void confined.held()
      return started
    }
    const { value } = started
    const result = value.result.then(outcome => settled(confined, outcome, made.missing))
    return { ...started, value: { ...value, result } }
  }

  return function commandOf(
    held: Held,
    command: CommandFacility<unknown>,
  ): CommandFacility<unknown> {
    const { retention } = command
    return {
      ...command,
      start: request => start(held, command, request),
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
}
