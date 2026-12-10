import type {
  ScheduleCallContext,
  ScheduleCommands,
  ScheduleFeature,
  ScheduleManagementResult,
  ScheduleQueries,
  ScheduleView,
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

export type SystemRetirement = Readonly<{
  scheduleId: string
  feature: string
  outcome: 'stopped' | 'refused' | 'unknown'
}>

const LIVE: readonly ScheduleView['control'][] = ['draft', 'active', 'paused']
const PAGE = 200

/** Stops each live schedule of the caller that one of the named features was laid out as: the one that assigned them takes them back.
 * A feature that only left the catalog is not named here, and its schedule goes on. */
export async function retireSystemFeatures(
  ports: Readonly<{ list: ScheduleQueries['list']; execute: ScheduleCommands['execute'] }>,
  context: ScheduleCallContext,
  names: readonly string[],
): Promise<readonly SystemRetirement[] | 'unreadable'> {
  if (names.length === 0) return []
  const retired: SystemRetirement[] = []
  let cursor: string | null = null
  do {
    const page = await ports.list(context, {
      agentRef: null,
      control: null,
      standing: null,
      createdBy: null,
      targetDeviceRef: null,
      calendarId: null,
      purpose: null,
      cursor,
      limit: PAGE,
    })
    if (page.kind !== 'ok') return 'unreadable'
    for (const view of page.value.items) {
      const feature = view.subscription?.feature
      if (feature === undefined || !names.includes(feature) || !LIVE.includes(view.control))
        continue
      const result = await ports.execute(context, {
        scheduleId: view.scheduleId,
        action: 'stop',
        reason: 'the release no longer assigns this feature',
        meta: {
          operationKey: `${assignmentKey({ name: feature, version: view.subscription!.featureVersion })}:retired`,
          expectedRevision: view.revision,
        },
      })
      const outcome =
        result.kind === 'unknown' ? 'unknown' : result.kind === 'rejected' ? 'refused' : 'stopped'
      retired.push({ scheduleId: view.scheduleId, feature, outcome })
    }
    cursor = page.value.nextCursor
  } while (cursor !== null)
  return retired
}
