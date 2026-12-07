import { refusal, type Drb, type Refusal } from './values.ts'

export type Standing = 'awake' | 'sleeping' | 'released' | 'deleted' | 'absent'
export type Operation =
  | 'view'
  | 'adjust'
  | 'sleep'
  | 'wake'
  | 'impact'
  | 'release'
  | 'derive'
  | 'delete'
  | 'work'

export type Admission =
  | Readonly<{ kind: 'admitted' }>
  | Readonly<{ kind: 'idempotent' }>
  | Readonly<{ kind: 'refused'; refusal: Refusal<'not-found' | 'released'> }>

export function standingOf(drb: Drb | undefined): Standing {
  if (drb === undefined) return 'absent'
  return drb.life.state === 'open' ? drb.life.sleep : drb.life.state
}

const GO: Admission = { kind: 'admitted' }
const SAME: Admission = { kind: 'idempotent' }
const NOT_FOUND: Admission = {
  kind: 'refused',
  refusal: refusal('not-found', 'no such DRB', 'find lists the DRBs of this tenant'),
}
const RELEASED: Admission = {
  kind: 'refused',
  refusal: refusal(
    'released',
    'this DRB was released: nothing is done through it any more',
    'derive makes a new one from it; show reads what it was',
  ),
}

/** What each operation is in each standing. `work` is everything done through a DRB in use: do, use, subscribe, hand off. */
const TABLE: Readonly<Record<Operation, Readonly<Record<Standing, Admission>>>> = {
  view: { awake: GO, sleeping: GO, released: GO, deleted: NOT_FOUND, absent: NOT_FOUND },
  adjust: { awake: GO, sleeping: GO, released: RELEASED, deleted: NOT_FOUND, absent: NOT_FOUND },
  sleep: { awake: GO, sleeping: SAME, released: RELEASED, deleted: NOT_FOUND, absent: NOT_FOUND },
  wake: { awake: SAME, sleeping: GO, released: RELEASED, deleted: NOT_FOUND, absent: NOT_FOUND },
  impact: { awake: GO, sleeping: GO, released: SAME, deleted: NOT_FOUND, absent: NOT_FOUND },
  release: { awake: GO, sleeping: GO, released: SAME, deleted: NOT_FOUND, absent: NOT_FOUND },
  derive: { awake: GO, sleeping: GO, released: GO, deleted: NOT_FOUND, absent: NOT_FOUND },
  delete: { awake: GO, sleeping: GO, released: GO, deleted: SAME, absent: NOT_FOUND },
  work: { awake: GO, sleeping: GO, released: RELEASED, deleted: NOT_FOUND, absent: NOT_FOUND },
}

export function admit(operation: Operation, standing: Standing): Admission {
  return TABLE[operation][standing]
}
