import type { RecoveryAccess } from '@omne-harness/execution-environment-contract'
import { settleLostExecution, type ToolLedgerStore } from '@omne-harness/tool'
import type { DurableEvidence } from '@omne-harness/tool-contract'
import type {
  ToolCommands,
  ToolDriver,
  ToolMessageContentBlock,
  ToolRecovery,
} from '@omne-harness/tool-contract/provider'
import { startedElsewhere, type LostContact } from './call-liveness.ts'
import { createRecordedStop, type Maintenance } from './recorded-resources.ts'

export type LostExecutionsInput = Readonly<{
  settings: Readonly<{
    store: ToolLedgerStore
    lostContact?: LostContact
    recoveryAccess?: RecoveryAccess
  }>
  dependencies: Readonly<{
    commands: Pick<ToolCommands<unknown, ToolMessageContentBlock>, 'settleLost'>
  }>
  maintenance(): Maintenance | null
}>

type Step = Parameters<ToolDriver<unknown>['run']>[0]

export function createLostExecutions(
  { settings, dependencies, maintenance }: LostExecutionsInput,
  later: (step: Step) => void,
) {
  const stop = createRecordedStop({ settings, maintenance })
  const stopped = async ({ tenant, call }: Step, recovery: ToolRecovery): Promise<boolean> => {
    for (const { operation } of recovery.preparations)
      if (!(await stop({ tenant, call, operation }))) return false
    return true
  }

  const settle = async (
    step: Step,
    recovery: ToolRecovery,
    continuity: DurableEvidence,
  ): Promise<boolean> => {
    if (recovery.start === null) return false
    try {
      if (!(await stopped(step, recovery))) return false
      if (recovery.tasks.some(task => task.kind === 'settle')) return true
      const { commands } = dependencies
      return 'ok' in (await settleLostExecution(commands, step, recovery.start, continuity))
    } catch {
      return false
    }
  }

  return {
    async handled(
      step: Step,
      recovery: ToolRecovery,
      entry: { progress: string },
      forget: () => void,
    ): Promise<boolean> {
      const owner = startedElsewhere(recovery, step.instance)
      if (owner === null) return false
      const continuity = settings.lostContact?.(owner) ?? null
      if (continuity === null) {
        forget()
        return true
      }
      if (await settle(step, recovery, continuity)) return false
      entry.progress = 'failed/unavailable/lost-execution'
      later(step)
      return true
    },
  }
}
