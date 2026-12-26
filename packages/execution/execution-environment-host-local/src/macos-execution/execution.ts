import type { ScopeRef } from '@omne-harness/runtime-context-contract'
import type { ExecutionInput, HostExecution } from '../execution-backend.ts'
import { createHostTerminals, retainedHostTerminalFactory } from '../host-terminal.ts'
import { createMacosHostCommands } from './commands.ts'
import { sessionReader } from './compile.ts'
import { createDomainIndex } from './domain-index.ts'
import { listMacosResources, recoverMacosResource, type MacosRecovery } from './recovery.ts'
import { readBootIdNow } from './session.ts'
import { macosTerminalAdmission, macosTerminalPlatform } from './terminals.ts'

export function macosExecution(input: ExecutionInput): HostExecution {
  const { provider, settings, terminal, stateDirectory } = input
  const domains = stateDirectory === undefined ? undefined : createDomainIndex(stateDirectory)
  const recovery: MacosRecovery = {
    domains,
    reader: sessionReader,
    stopBoundMs: settings.stopBoundMs,
  }
  const platform = (scope: ScopeRef) =>
    macosTerminalPlatform({
      scope,
      stopBoundMs: terminal.stopBoundMs,
      startBoundMs: terminal.startBoundMs,
      reader: sessionReader,
      domains,
    })
  return {
    async prerequisites() {
      const [reading, admission] = await Promise.all([
        sessionReader(),
        macosTerminalAdmission(sessionReader),
      ])
      return [
        reading.kind === 'ready' ? 'satisfied' : 'unsatisfied',
        'reader' in admission ? 'satisfied' : 'unsatisfied',
      ]
    },
    commands: options => createMacosHostCommands({ ...options, reader: sessionReader, domains }),
    terminals: options => ({
      ordinary: createHostTerminals({ ...options, platform: platform(options.scope) }),
      reserve: retainedHostTerminalFactory({ ...options, platform, bootIdNow: readBootIdNow }),
    }),
    retainedSupervision: async () => undefined,
    async list(scope, held) {
      const resources = await listMacosResources(recovery, scope, () => held.terminals(scope))
      return resources === 'unavailable' ? { kind: 'unavailable' } : { kind: 'listed', resources }
    },
    recover: async resource => ({
      status: await recoverMacosResource(recovery, resource, provider),
      evidence: null,
    }),
    retire: async () => undefined,
  }
}
