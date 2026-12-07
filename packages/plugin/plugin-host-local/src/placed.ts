import type { Member } from '@omne-harness/plugin-protocol'

export type PlacedData = Readonly<{ key: string; data: unknown }>

/** The data members that put something at one point, as the manifest wrote them: reading them runs nothing. */
export function placedAt(members: readonly Member[], point: string): readonly PlacedData[] {
  return members.flatMap(member =>
    member.point === point && 'data' in member ? [{ key: member.key, data: member.data }] : [],
  )
}
