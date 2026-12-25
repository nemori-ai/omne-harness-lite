import type { ExecutionInput, HostExecution } from '../execution-backend.ts'
import { listed } from '../execution-backend.ts'
import { createHostCommands } from '../host-command.ts'
import { createHostTerminals, retainedHostTerminalFactory } from '../host-terminal.ts'
import {
  cleanupTerminalScope,
  forceStopScope,
  listScopes,
  readBootId,
  readScopeMembers,
  readScopeReference,
} from './host-scope.ts'
import { createScopeProbe, probeTerminalPrerequisites, resolveSupervisor } from './prerequisites.ts'
import { linuxBootIdNow, linuxTerminalPlatform } from './terminals.ts'

const text = (key: string, value: string) => ({ key, value: { kind: 'string', value } }) as const

export function linuxExecution(input: ExecutionInput): HostExecution {
  const { provider, settings, terminal } = input
  const boundMs = settings.stopBoundMs
  const probe = createScopeProbe({ retryMs: settings.probeRetryMs, boundMs })
  const terminalProbe = createScopeProbe({
    retryMs: terminal.probeRetryMs,
    boundMs: terminal.stopBoundMs,
  })
  const supervisor = async () => {
    const reading = await probe.ready()
    return reading.kind === 'satisfied' ? reading.tools : resolveSupervisor(boundMs)
  }
  return {
    async prerequisites() {
      const [commands, terminals, missing] = await Promise.all([
        probe.ready(),
        terminalProbe.ready(),
        probeTerminalPrerequisites(),
      ])
      return [commands.kind, terminals.kind, missing.length === 0 ? 'satisfied' : 'unsatisfied']
    },
    commands: options => createHostCommands({ ...options, prerequisites: probe }),
    terminals(options) {
      const platform = (scope: typeof options.scope) =>
        linuxTerminalPlatform({ scope, settings: terminal, prerequisites: terminalProbe })
      return {
        ordinary: createHostTerminals({ ...options, platform: platform(options.scope) }),
        reserve: retainedHostTerminalFactory({ ...options, platform, bootIdNow: linuxBootIdNow }),
      }
    },
    async retainedSupervision() {
      const tools = await supervisor()
      if (tools === undefined) return undefined
      return {
        bootId: readBootId,
        members: ({ unit, directory }) => readScopeMembers({ tools, unit, directory, boundMs }),
        stop: coordinate => forceStopScope({ tools, coordinate, boundMs }),
      }
    },
    async list(scope, held) {
      const before = held.terminals(scope)
      const systemctl = (await supervisor())?.systemctl
      if (systemctl === undefined || !(await held.isKnown())) return { kind: 'unavailable' }
      const scopes = await listScopes({ systemctl, scope, provider, boundMs })
      if (scopes.kind !== 'listed') return scopes
      return listed(scopes.resources, before, held.terminals(scope), held.processes(scope))
    },
    async recover(resource) {
      const coordinate = readScopeReference(resource.reference)
      if (resource.provider !== provider || coordinate === undefined)
        return { status: 'unsupported', evidence: null }
      const unit = text('unit', coordinate.unit)
      const bootId = await readBootId()
      if (bootId !== undefined && bootId !== coordinate.bootId)
        return {
          status: 'confirmedStopped',
          evidence: { kind: 'object', entries: [unit, text('bootId', bootId)] },
        }
      const tools = await supervisor()
      if (tools === undefined) return { status: 'pending', evidence: null }
      const { status, show } = await forceStopScope({ tools, coordinate, boundMs })
      if (status === 'confirmed') await cleanupTerminalScope(coordinate.unit)
      const states =
        show === undefined
          ? []
          : [text('LoadState', show.loadState), text('ActiveState', show.activeState)]
      return {
        status: status === 'confirmed' ? 'confirmedStopped' : 'pending',
        evidence: { kind: 'object', entries: [unit, ...states] },
      }
    },
    async retire() {
      await Promise.all([probe.retire(), terminalProbe.retire()])
    },
  }
}
