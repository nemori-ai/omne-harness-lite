import type {
  ScheduleCallContext,
  ScheduleCommands,
  ScheduleFeature,
  ScheduleManagementResult,
} from '@omne-harness/schedule-contract'
import type { ScheduleFeatureSource } from '../management/types.ts'

/** The fixed original key one version of a feature is laid out under: the same version again answers its first result. */
export function assignmentKey(feature: Pick<ScheduleFeature, 'name' | 'version'>): string {
  return `system:${feature.name}:${feature.version}`
}

export type SystemAssignment = Readonly<{
  operationKey: string
  outcome: 'laidOut' | 'present' | 'refused' | 'unknown'
  result: ScheduleManagementResult
}>

function outcomeOf(result: ScheduleManagementResult): SystemAssignment['outcome'] {
  if (result.kind === 'unknown') return 'unknown'
  if (result.kind === 'rejected')
    return result.error.code === 'already_subscribed' ? 'present' : 'refused'
  return result.replayed ? 'present' : 'laidOut'
}

/** Lays out each feature of the caller's catalog that no one can subscribe to as one schedule of the caller,
 * one per feature version; a controllable feature is left to subscriptions. A live one of the feature counts as present. */
export async function assignSystemFeatures(
  ports: Readonly<{ features: ScheduleFeatureSource; subscribe: ScheduleCommands['subscribe'] }>,
  context: ScheduleCallContext,
): Promise<readonly SystemAssignment[] | 'unreadable'> {
  const listed = ports.features.list(context.owner)
  if (listed === 'unreadable') return 'unreadable'
  const assigned: SystemAssignment[] = []
  for (const feature of listed.filter(each => !each.controllable)) {
    const operationKey = assignmentKey(feature)
    const result = await ports.subscribe(context, {
      feature: feature.name,
      parameters: {},
      meta: { operationKey, expectedRevision: null },
    })
    assigned.push({ operationKey, outcome: outcomeOf(result), result })
  }
  return assigned
}
