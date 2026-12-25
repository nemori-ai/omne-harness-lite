import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { ScopeRef } from '@omne-harness/runtime-context-contract'
import type { PrerequisiteProbe } from '../host-probe.ts'
import type { TerminalPlatform, TerminalSettings } from '../host-terminal.ts'
import { scopeReference } from '../supervised-scope.ts'
import {
  cleanupTerminalScope,
  forceStopScope,
  launchScope,
  newScopeUnit,
  readBootId,
  scopeDescription,
  type ScopeTools,
} from './host-scope.ts'
import { probeTerminalPrerequisites, type PrerequisiteReading } from './prerequisites.ts'

const gateScript = fileURLToPath(
  new URL(
    import.meta.url.endsWith('.ts') ? './terminal-gate.ts' : './terminal-gate.js',
    import.meta.url,
  ),
)
export function linuxTerminalPlatform(
  input: Readonly<{
    scope: ScopeRef
    settings: TerminalSettings
    prerequisites: PrerequisiteProbe<PrerequisiteReading>
  }>,
): TerminalPlatform {
  let tools: ScopeTools | undefined
  return {
    async admit() {
      const reading = await input.prerequisites.ready()
      const missing = await probeTerminalPrerequisites()
      if (reading.kind === 'satisfied' && missing.length === 0) {
        tools = reading.tools
        return 'ready'
      }
      return [...missing, ...(reading.kind === 'unsatisfied' ? reading.missing : [])]
    },
    bootId: readBootId,
    allocate(bootId) {
      const { key, unit } = newScopeUnit()
      const coordinate = { unit, bootId }
      return { key, coordinate, reference: scopeReference(coordinate) }
    },
    launch(coordinate, resource) {
      if (tools === undefined) throw new Error('a terminal launch before admission')
      return launchScope({
        tools,
        unit: coordinate.unit,
        description: scopeDescription(input.scope, resource.key),
        command: process.execPath,
        args: [gateScript, coordinate.unit],
      })
    },
    ready: async () => true,
    opened: async () => true,
    async stop(coordinate, _resource, _gate, gateExited) {
      if (tools === undefined) return 'unconfirmed'
      const reading = await forceStopScope({
        tools,
        coordinate,
        boundMs: input.settings.stopBoundMs,
        launcherExited: gateExited,
      })
      if (reading.status === 'confirmed') await cleanupTerminalScope(coordinate.unit)
      return reading.status
    },
  }
}

/** This boot's identity, read at once: a reservation is taken before its first wait. */
export const linuxBootIdNow = (): string | undefined => {
  try {
    const bootId = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim()
    return bootId === '' ? undefined : bootId
  } catch {
    return undefined
  }
}
