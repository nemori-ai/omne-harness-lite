import { CATALOG } from '@omne-harness/dynamis'
import type { Member, PointRules } from '@omne-harness/plugin-protocol'

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

/** The points one package declares for itself, by name: what the loader takes its own members by, and what is told of them before. */
export const declaredPoints = (members: readonly Member[]): ReadonlyMap<string, PointRules> =>
  new Map(
    members.flatMap(member =>
      member.point === CATALOG &&
      'data' in member &&
      isRecord(member.data) &&
      isRecord(member.data['item'])
        ? [[member.key, member.data as unknown as PointRules] as const]
        : [],
    ),
  )
