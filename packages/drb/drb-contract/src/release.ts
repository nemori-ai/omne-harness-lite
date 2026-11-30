import { admit, standingOf } from './lifecycle.ts'
import { refusal, type Drb, type Refusal } from './values.ts'

/** What releasing or deleting a DRB touches now. Each list is a set: order and repeats say nothing. */
export type Impact = Readonly<{
  /** The consumers (sessions) whose selected resource reaches it. */
  users: readonly string[]
  subscribers: readonly string[]
  /** The schedules that are not ended and would work in it. */
  schedules: readonly string[]
  /** The calls made through it that have not ended. */
  unsettled: readonly string[]
}>

const set = (values: readonly string[]) => [...new Set(values)].sort()

/** The impact in one canonical text: the order the facts were read in does not change it. */
export function canonicalImpact(action: 'release' | 'delete', impact: Impact): string {
  return JSON.stringify([
    action,
    set(impact.users),
    set(impact.subscribers),
    set(impact.schedules),
    set(impact.unsettled),
  ])
}

export type CloseResult =
  | Readonly<{ kind: 'close' }>
  | Readonly<{ kind: 'already' }>
  | Readonly<{ kind: 'refused'; refusal: Refusal<'not-found' | 'impact-changed'>; basis?: string }>

/** Whether a release or a delete takes effect: only when the basis the person confirmed is the basis of the impact now. Releasing a released DRB and deleting a deleted one change nothing. / */
export function decideClose(
  action: 'release' | 'delete',
  drb: Drb | undefined,
  confirmed: string,
  current: string,
): CloseResult {
  const admission = admit(action, standingOf(drb))
  if (admission.kind === 'idempotent') return { kind: 'already' }
  if (admission.kind === 'refused')
    return { kind: 'refused', refusal: admission.refusal as Refusal<'not-found'> }
  if (confirmed === current) return { kind: 'close' }
  return {
    kind: 'refused',
    refusal: refusal(
      'impact-changed',
      'what this touches changed since the impact was read',
      'read the impact again and confirm the new basis',
    ),
    basis: current,
  }
}
