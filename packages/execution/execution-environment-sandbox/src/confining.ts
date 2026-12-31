import type { ProviderAcquireInput } from '@omne-harness/execution-environment-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { Confined, SandboxBackend } from './backend.ts'
import { enforcedVariables, sandboxVariables, type Variables } from './environment.ts'
import { realHidden, realPlace, realScope, repositoryAround, settingsIn } from './machine.ts'
import { confinementRulesOf, type HiddenPlace } from './rules.ts'
import type { Sandbox } from './sandboxes.ts'

export type SandboxMachine = Readonly<{
  home: string
  /** Out of sight in every sandbox: the secrets of the person, the state of this system. */
  hidden: readonly HiddenPlace[]
  installed: readonly string[]
  /** Kept between the sandboxes of a tenant: what their package managers downloaded. Null: nothing is. */
  cacheOf(tenant: TenantId): Promise<string | null>
  /** Who listens on this machine now, by port. Undefined: it cannot be told whole, which `known` shows by being in it. */
  listening(known: number | null): Promise<ReadonlyMap<number, number> | undefined>
  /** Whether a process belongs to this system: nothing confined is let at its ports, not even by name. */
  isOwn(pid: number): Promise<boolean>
}>

export type Held = Readonly<{ sandbox: Sandbox; input: ProviderAcquireInput }>
export type Start = Readonly<{ cwd: string; env: Variables }>

export type Ready =
  | Readonly<{
      kind: 'ready'
      confined: Confined
      env: Variables
      /** What it wins over, whatever a later execution in it asks for. */
      enforced: ReadonlySet<string>
      local: readonly number[]
      missing: readonly string[]
    }>
  | Readonly<{ kind: 'cannot'; why: string }>

type Needs = Readonly<{
  backend: SandboxBackend
  machine: SandboxMachine
  doors: Readonly<{ from: number; count: number }>
}>

/** Works out what one start may do and the command line that starts it so. What cannot be worked out does not start. */
export function createConfining({ backend, machine, doors }: Needs) {
  const range = Array.from({ length: doors.count }, (_, index) => doors.from + index)

  async function portsFor({ sandbox, input }: Held) {
    const { door } = sandbox
    const missing: string[] = []
    const listening = await machine.listening(door?.port ?? null)
    const named = (input.opened ?? [])
      .filter(({ destination }) => destination.host === 'localhost')
      .map(({ destination }) => destination.port)
    const neighbours = sandbox.neighbours()
    const isTold = named.length > 0 || neighbours.length > 0
    const pids = isTold ? [...new Set(listening?.values())] : []
    const placed = await backend.placed(pids, neighbours)
    const isOwn = async (pid: number | undefined) =>
      pid !== undefined && !placed.has(pid) && (await machine.isOwn(pid))
    const local: number[] = []
    for (const port of named)
      if (range.includes(port) || (await isOwn(listening?.get(port))))
        missing.push(`port ${port} is one of this system itself, and is never reached from here`)
      else local.push(port)
    const closed = new Set(range)
    for (const [port, pid] of listening ?? [])
      if (typeof placed.get(pid) !== 'number') closed.add(port)
    for (const port of [door?.port, ...local]) if (port !== undefined) closed.delete(port)
    const isWhole = listening !== undefined && closed.size <= backend.closable
    if (!isWhole)
      missing.push(
        'the ports in use could not all be read, so no port here is open but those named',
      )
    if (door === undefined) missing.push('there is no way out now, so nothing outside is reached')
    return { local, closed: isWhole ? [...closed] : ('all' as const), missing }
  }

  return async function confine(
    held: Held,
    start: Start,
    terminal?: readonly number[],
  ): Promise<Ready> {
    const { sandbox, input } = held
    const { slot, temporary, door } = sandbox
    const [real, from, settings, hidden, installed, cache, ports] = await Promise.all([
      realScope(input.placement.filesScope ?? {}),
      realPlace(start.cwd),
      settingsIn(machine.home),
      realHidden([...machine.hidden, ...backend.hidden]),
      Promise.all(machine.installed.map(realPlace)),
      machine.cacheOf(input.tenant).then(at => (at === null ? null : realPlace(at))),
      portsFor(held),
    ])
    const roots = [real.scope.write ?? []].flat()
    const repositories = await Promise.all([from, ...roots].map(repositoryAround))
    const rules = confinementRulesOf({
      scope: real.scope,
      hidden,
      readable: [...installed, ...settings],
      own: [temporary, ...backend.own, ...(cache === null ? [] : [cache])],
      repositories: repositories.flatMap(({ shared }) => shared),
      kept: repositories.flatMap(({ kept }) => kept),
    })
    if ('refused' in rules)
      return {
        kind: 'cannot',
        why: `${rules.refused} is out of sight in the sandbox, so nothing runs with it as a root`,
      }
    const places = { temporary, cache, trustedCertificates: backend.trustedCertificates }
    const way = door?.port ?? null
    try {
      const { local, closed } = ports
      const confinement = {
        slot,
        areas: rules.areas,
        door: way,
        closed,
        open: local,
        ...(terminal === undefined ? {} : { terminal }),
      }
      return {
        kind: 'ready',
        confined: await backend.confine(confinement),
        env: sandboxVariables(start.env, places, way),
        enforced: new Set(Object.keys(enforcedVariables(places, way))),
        local,
        missing: [
          ...[...real.gone, ...rules.withheld].map(root => `${root} cannot be written here`),
          ...ports.missing,
        ],
      }
    } catch (error) {
      const said = error instanceof Error ? error.message : 'it threw'
      return { kind: 'cannot', why: `the sandbox could not be made: ${said}` }
    }
  }
}
export type Confine = ReturnType<typeof createConfining>
