import { access } from 'node:fs/promises'
import { join } from 'node:path'
import type { ProviderFacts } from '@omne-harness/execution-environment-contract'
import { listed, type ExecutionInput, type HostExecution } from '../execution-backend.ts'
import { createPrerequisiteProbe } from '../host-probe.ts'
import { windowsBridgeExecutable, windowsTerminalExecutable } from './compile.ts'
import { createWindowsHostCommands } from './index.ts'
import { probeWindowsCommands, supportedWindowsVersion } from './prerequisites.ts'
import { createWindowsJobIndex, listWindowsJobs, recoverWindowsResource } from './recovery.ts'
import { windowsRetainedSupervision } from './supervision.ts'
import {
  bundledConpty,
  createWindowsHostTerminals,
  createWindowsRetainedTerminalFactory,
  missingConptyFiles,
} from './terminal.ts'

export async function probeWindowsExecution(): Promise<ProviderFacts['prerequisites']> {
  const version = supportedWindowsVersion()
  if (version === undefined) return 'unknown'
  if (!version) return 'unsatisfied'
  const root = process.env['SystemRoot'] ?? 'C:\\Windows'
  try {
    await access(join(root, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'))
    await access(
      join(
        root,
        'Microsoft.NET',
        'assembly',
        'GAC_MSIL',
        'System.Management.Automation',
        'v4.0_3.0.0.0__31bf3856ad364e35',
        'System.Management.Automation.dll',
      ),
    )
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ENOENT'
      ? 'unsatisfied'
      : 'unknown'
  }
  if ((await missingConptyFiles(bundledConpty())).length > 0) return 'unsatisfied'
  try {
    await Promise.all([windowsBridgeExecutable(), windowsTerminalExecutable()])
    return 'satisfied'
  } catch {
    return 'unknown'
  }
}

export function windowsExecution(input: ExecutionInput): HostExecution {
  const { provider, settings, stateDirectory } = input
  const boundMs = settings.stopBoundMs
  const jobs = stateDirectory === undefined ? undefined : createWindowsJobIndex(stateDirectory)
  const probe = createPrerequisiteProbe({
    retryMs: settings.probeRetryMs,
    boundMs,
    probe: probeWindowsCommands,
  })
  return {
    async prerequisites() {
      const [installation, commands] = await Promise.all([probeWindowsExecution(), probe.ready()])
      return [installation, commands.kind]
    },
    commands: options => createWindowsHostCommands({ ...options, prerequisites: probe, jobs }),
    terminals(options) {
      const shared = { ...options, capacity: input.terminalCapacity() }
      return {
        ordinary: createWindowsHostTerminals(shared),
        reserve: createWindowsRetainedTerminalFactory(shared),
      }
    },
    async retainedSupervision() {
      const reading = await probe.ready()
      return reading.kind === 'satisfied' ? windowsRetainedSupervision(boundMs) : undefined
    },
    async list(scope, held) {
      const found = await listWindowsJobs(jobs, scope)
      if (found === 'unavailable' || !(await held.isKnown())) return { kind: 'unavailable' }
      return listed(found, held.terminals(scope), held.processes(scope))
    },
    async recover(resource, held) {
      const status = (await held.mayHold(resource.key))
        ? 'pending'
        : await recoverWindowsResource(jobs, resource, provider, boundMs)
      return { status, evidence: null }
    },
    retire: () => probe.retire(),
  }
}
