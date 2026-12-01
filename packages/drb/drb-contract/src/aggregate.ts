import type { Availability } from './resource.ts'
import type { MemberId } from './values.ts'

export type MemberAvailability = Readonly<{ member: MemberId; availability: Availability }>

/** What the members of a DRB answer, each marked: how many are ready says nothing about the whole. */
export type Aggregate = Readonly<{
  members: readonly MemberAvailability[]
  ready: number
  notReady: number
  unknown: number
}>

export function aggregate(answers: readonly MemberAvailability[]): Aggregate {
  const of = (state: Availability['state']) =>
    answers.filter(({ availability }) => availability.state === state).length
  return {
    members: answers,
    ready: of('ready'),
    notReady: of('missing') + of('unavailable'),
    unknown: of('basis-unavailable'),
  }
}

/** A DRB as a member of another: ready while it is in use, whatever its own members answer. */
export function innerAvailability(
  state: 'awake' | 'sleeping' | 'released' | 'deleted' | 'absent',
): Availability {
  if (state === 'awake' || state === 'sleeping') return { state: 'ready' }
  if (state === 'released') return { state: 'unavailable', reason: 'this DRB was released' }
  return { state: 'unavailable', reason: 'no such DRB' }
}
