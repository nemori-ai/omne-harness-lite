import {
  copiesDropped,
  deliveryDue,
  isOpen,
  landedEnd,
  mayHaveLanded,
  noticeDue,
  settleNotice,
  settleSend,
  settleWait,
  stopConfirmed,
  stopDue,
  transition,
  workEnd,
  type Dispatch,
  type DispatchEvent,
  type DispatchId,
  type Instant,
  type Isolation,
  type Landing,
  type LandingNow,
  type SessionRef,
  type TenantId,
  type WorkNow,
} from '../src/index.ts'

const AT = '2026-11-20T00:00:00.000Z' as Instant
const COPIES: Isolation = {
  roots: [
    { at: 'shop', name: 'shop', workspace: 'w', instance: 'i', directory: '/shop', writable: true },
  ],
  without: [],
  notes: [],
  copies: { kind: 'unlaid' },
  kept: null,
}
const ACCEPTED: Dispatch = {
  id: `dsp_${'a'.repeat(64)}` as DispatchId,
  tenant: 'alice' as TenantId,
  dispatcher: 'parent' as SessionRef,
  call: 'call',
  callId: null,
  mode: 'delegate',
  agent: 'helper',
  name: 'fee',
  instruction: 'do it',
  expectation: null,
  shape: null,
  context: null,
  place: 'here',
  isolation: null,
  allow: [],
  session: 'child' as SessionRef,
  state: 'accepted',
  report: null,
  failure: null,
  landing: null,
  stop: null,
  delivery: null,
  notice: null,
  loop: null,
  model: null,
  interrupted: null,
  acceptedAt: AT,
  changedAt: AT,
}

export type Plan = Readonly<{
  mode: 'delegate' | 'workflow'
  isInCopies?: true
  /** How often an answer may get lost, or the one who drives it be stopped. */
  losses: number
  move?: typeof transition
  /** A session that is not there now is taken for one that was never made. */
  isAbsenceTrusted?: true
  /** A refusal given before it was looked for the session is taken for one given after. */
  isDenialTrusted?: true
  /** It is said that it never started before the session that holds its identity is put away. */
  isSaidFirst?: true
}>

type Step = 'archive' | 'lay' | 'create' | 'follow' | 'drop' | 'tell' | 'hand' | 'find out' | 'stop'
/** What the one who drives it read, and what came of what it did; not on record before it is written. */
type Drive = Readonly<{ step: Step; came: DispatchEvent | Came | null }>
type Came =
  | Readonly<{ kind: 'dropped' | 'told' | 'taken' | 'closed' | 'sent' | 'not yet' }>
  | Readonly<{ kind: 'stopped'; landing: Landing | null }>

export type World = Readonly<{
  dispatch: Dispatch
  drive: Drive | null
  /** The session it is for, wherever it got: nobody but it knows. */
  work: WorkNow['kind'] | 'none'
  /** Its creation was asked for, no answer came, and it can still be carried out. */
  isOnItsWay: boolean
  /** Its identity is held by a session without the work, so its creation makes nothing any more. */
  isTaken: boolean
  isPutAway: boolean
  isAskedToStop: boolean
  copies: 'none' | 'laid' | 'gone'
  landing: 'none' | 'landing' | 'landed' | 'stopped'
  parent: 'there' | 'archived'
  wait: 'open' | 'taken' | 'closed'
  /** What the dispatching work was told of it, the wait and the inputs together. */
  told: readonly string[]
  losses: number
  broken: string
}>

export const startOf = ({ mode, isInCopies }: Plan): World => ({
  dispatch: { ...ACCEPTED, mode, isolation: isInCopies === true ? COPIES : null },
  drive: null,
  work: 'none',
  isOnItsWay: false,
  isTaken: false,
  isPutAway: false,
  isAskedToStop: false,
  copies: 'none',
  landing: 'none',
  parent: 'there',
  wait: 'open',
  told: [],
  losses: 0,
  broken: '',
})

export type OfDriver =
  | 'reads it'
  | 'acts'
  | 'fails'
  | 'gets no answer'
  | 'stops halfway'
  | 'writes'
  | 'loses it'
export type OfWork =
  | 'is made late'
  | 'is never made'
  | 'ends'
  | 'fails'
  | 'has more to do'
  | 'stops'
  | 'reports'
  | 'its changes are in'
  | 'its changes stay out'
export type OfOthers = 'withdraw' | 'archive the parent' | 'close the wait'

const NOT_KNOWN = 'it is not known whether it started'
const outcomeOf = (dispatch: Dispatch): string => {
  const { state, report, failure, landing, interrupted, stop } = dispatch
  if (stop === 'start-not-known') return NOT_KNOWN
  const isUnstarted = stop === 'not-needed'
  return JSON.stringify([state, isUnstarted, report, failure?.cause, landing?.kind, interrupted])
}

export function dispatchModel(plan: Plan) {
  const move = plan.move ?? transition

  const apply = (world: World, event: DispatchEvent): World => {
    const result = move(world.dispatch, event, AT)
    if (result.kind === 'refused' && result.reason === 'unreachable')
      return { ...world, broken: `${event.kind} in ${world.dispatch.state}` }
    return result.kind === 'changed' ? { ...world, dispatch: result.next } : world
  }

  const workOf = ({ work }: World): WorkNow => {
    if (work === 'none' || work === 'going') return { kind: 'going' }
    if (work === 'between') return { kind: work }
    return work === 'ended' ? { kind: work, reply: 'done' } : { kind: work, detail: work }
  }
  const landingOf = ({ landing }: World): LandingNow =>
    landing === 'landing'
      ? { kind: landing }
      : { kind: landing === 'none' ? 'no-changes' : landing, reason: null, parts: [] }

  function endOf(world: World): DispatchEvent | null {
    const work = workOf(world)
    const { isolation } = world.dispatch
    if (isolation === null) return workEnd(work)
    return mayHaveLanded(work, isolation) ? landedEnd(work, landingOf(world)) : null
  }

  /** What is due for it, as whoever drives it finds that out. */
  function stepOf({ dispatch, parent }: World): Step | null {
    if (dispatch.state === 'accepted') {
      if (parent === 'archived') return 'archive'
      return dispatch.isolation?.copies.kind === 'unlaid' ? 'lay' : 'create'
    }
    if (dispatch.state === 'started') return 'follow'
    if (dispatch.isolation?.copies.kind === 'dropping') return 'drop'
    if (noticeDue(dispatch)) return 'tell'
    if (deliveryDue(dispatch)) return 'hand'
    if (dispatch.stop === 'start-not-known') return 'find out'
    return dispatch.stop === 'requested' ? 'stop' : null
  }

  function acts(world: World, step: Step): World {
    const came = (next: Drive['came'], more: Partial<World> = {}): World => ({
      ...world,
      ...more,
      drive: { step, came: next },
    })
    switch (step) {
      case 'archive':
        return came({ kind: 'dispatcher-archived' })
      case 'lay':
        return came({ kind: 'copies-laid', roots: [], place: 'in the copies' }, { copies: 'laid' })
      case 'create':
        return came(
          { kind: 'session-created' },
          world.work === 'none' ? { work: 'going', isOnItsWay: false } : {},
        )
      case 'follow': {
        const event = endOf(world)
        if (event?.kind === 'run-ended') return came(event)
        if (world.parent === 'archived') return came({ kind: 'dispatcher-archived' })
        return came(event ?? { kind: 'not yet' })
      }
      case 'drop':
        return came({ kind: 'dropped' }, { copies: 'gone' })
      case 'tell':
        return came({ kind: 'told' })
      case 'hand': {
        const outcome = outcomeOf(world.dispatch)
        const told = world.told.includes(outcome) ? world.told : [...world.told, outcome]
        if (world.wait === 'taken') return came({ kind: 'taken' })
        if (world.wait === 'open') return came({ kind: 'taken' }, { wait: 'taken', told })
        if (settleWait(world.dispatch, 'closed').kind !== 'send-input')
          return came({ kind: 'closed' })
        // An input sent again by the same name is the same input.
        return came({ kind: 'sent' }, world.told.length > 0 ? {} : { told })
      }
      case 'find out':
        if (world.work !== 'none') return came({ kind: 'session-created' })
        return came(
          { kind: 'session-failed', detail: 'never made' },
          plan.isAbsenceTrusted === true ? {} : { isTaken: true, isPutAway: true },
        )
      case 'stop': {
        if (['going', 'between'].includes(world.work))
          return came({ kind: 'not yet' }, { isAskedToStop: true })
        const landing = world.dispatch.isolation === null ? null : landingOf(world)
        return landing?.kind === 'landing'
          ? came({ kind: 'not yet' })
          : came({ kind: 'stopped', landing })
      }
    }
  }

  function writes(world: World, came: NonNullable<Drive['came']>): World {
    const now: World = { ...world, drive: null }
    const { dispatch } = now
    const record = (step: ReturnType<typeof settleSend>): World =>
      step.kind === 'record' && dispatch.delivery?.kind === 'pending'
        ? { ...now, dispatch: { ...dispatch, delivery: step.delivery } }
        : now
    switch (came.kind) {
      case 'not yet':
        return now
      case 'dropped':
        return { ...now, dispatch: copiesDropped(dispatch, AT) ?? dispatch }
      case 'told': {
        const notice = settleNotice({ kind: 'taken' })
        return notice !== null && dispatch.notice === 'pending'
          ? { ...now, dispatch: { ...dispatch, notice } }
          : now
      }
      case 'taken':
        return record(settleWait(dispatch, 'delivered'))
      case 'closed':
        return record(settleWait(dispatch, 'closed'))
      case 'sent':
        return record(settleSend('arrived'))
      case 'stopped': {
        const nodes = { done: [], stopped: [] }
        return { ...now, dispatch: stopConfirmed(dispatch, nodes, AT, came.landing) ?? dispatch }
      }
      default:
        return apply(now, came)
    }
  }

  function ofDriver(world: World, act: OfDriver): World {
    const { drive } = world
    if (world.broken !== '') return world
    if (act === 'reads it') {
      const step = drive === null ? stepOf(world) : null
      return step === null ? world : { ...world, drive: { step, came: null } }
    }
    if (drive === null) return world
    if (act === 'loses it')
      return world.losses >= plan.losses
        ? world
        : { ...world, drive: null, losses: world.losses + 1 }
    if (act === 'writes') return drive.came === null ? world : writes(world, drive.came)
    if (drive.came !== null) return world
    if (act === 'acts') return acts(world, drive.step)
    if (act === 'stops halfway') {
      if (drive.step !== 'find out' || world.work !== 'none' || world.losses >= plan.losses)
        return world
      const taken = { ...world, isTaken: true, losses: world.losses + 1 }
      const came = { kind: 'session-failed', detail: 'never made' } as const
      return { ...taken, drive: plan.isSaidFirst === true ? { ...drive, came } : null }
    }
    if (act === 'gets no answer') {
      if (drive.step === 'create' && !world.isOnItsWay && world.losses < plan.losses)
        return { ...world, drive: null, isOnItsWay: true, losses: world.losses + 1 }
      if (drive.step === 'find out' && plan.isDenialTrusted === true)
        return { ...world, drive: { ...drive, came: { kind: 'session-failed', detail: 'no' } } }
      return drive.step === 'find out' && world.dispatch.delivery === null
        ? { ...world, drive: { ...drive, came: { kind: 'start-still-not-known' } } }
        : world
    }
    const cause = drive.step === 'lay' ? { cause: 'copies-not-laid' as const } : {}
    return drive.step === 'lay' ||
      (drive.step === 'create' && world.work === 'none' && !world.isOnItsWay)
      ? {
          ...world,
          drive: { ...drive, came: { kind: 'session-failed', ...cause, detail: 'no' } },
        }
      : world
  }

  function ofWork(world: World, act: OfWork): World {
    const { work, dispatch, landing } = world
    if (world.broken !== '') return world
    if (act === 'is made late')
      return world.isOnItsWay && !world.isTaken && work === 'none'
        ? { ...world, work: 'going', isOnItsWay: false }
        : world
    if (act === 'is never made') return world.isOnItsWay ? { ...world, isOnItsWay: false } : world
    if (work === 'none') return world
    const lands = dispatch.isolation !== null && landing === 'none'
    switch (act) {
      case 'ends':
        if (landing === 'landing') return world
        if (work === 'between') return { ...world, work: 'ended' }
        return work === 'going'
          ? { ...world, work: 'ended', ...(lands && { landing: 'landing' as const }) }
          : world
      case 'has more to do':
        return work === 'going' && plan.mode === 'delegate' ? { ...world, work: 'between' } : world
      case 'fails':
        return work === 'going' ? { ...world, work: 'failed' } : world
      case 'stops':
        return work === 'going' || work === 'between'
          ? world.isAskedToStop
            ? { ...world, work: 'cancelled' }
            : world
          : world
      case 'reports':
        return work === 'going' ? apply(world, { kind: 'report', text: 'my report' }) : world
      case 'its changes are in':
        return landing === 'landing' ? { ...world, landing: 'landed' } : world
      case 'its changes stay out':
        return landing === 'landing' ? { ...world, landing: 'stopped' } : world
    }
  }

  function ofOthers(world: World, act: OfOthers): World {
    if (world.broken !== '') return world
    switch (act) {
      case 'withdraw':
        return isOpen(world.dispatch) ? apply(world, { kind: 'withdraw', by: 'dispatcher' }) : world
      case 'archive the parent':
        return world.parent === 'there' ? { ...world, parent: 'archived', wait: 'closed' } : world
      case 'close the wait':
        return world.wait === 'open' ? { ...world, wait: 'closed' } : world
    }
  }

  function broken(world: World): string {
    const { dispatch, told, work, drive } = world
    if (world.broken !== '') return world.broken
    if (dispatch.report !== null && dispatch.state !== 'reported')
      return 'a report stands beside another end'
    const isOver = drive === null && dispatch.stop === 'not-needed'
    const mayStart = work !== 'none' || (world.isOnItsWay && !world.isTaken)
    if (isOver && mayStart) return 'it is said that it never started, and it did or still can'
    if (isOver && world.isTaken && !world.isPutAway) return 'a session with nothing to do is left'
    if (world.copies === 'gone' && mayStart) return 'the copies went from under the work'
    if (told.length > 1) return 'the outcome was told in two ways'
    if (
      told.length === 1 &&
      dispatch.delivery !== null &&
      told[0] !== NOT_KNOWN &&
      told[0] !== outcomeOf(dispatch)
    )
      return 'another outcome was told than it has'
    if (told.length === 1 && told[0] !== NOT_KNOWN && world.landing === 'landing')
      return 'the outcome was told before it was known what is in the source'
    const isLeft = drive === null && dispatch.state === 'withdrawn' && !stopDue(dispatch)
    if (isLeft && work === 'going') return 'what was taken back goes on and nobody stops it'
    return ''
  }

  const isAtRest = ({ dispatch, drive, work, copies }: World): boolean =>
    drive === null &&
    !isOpen(dispatch) &&
    dispatch.notice !== 'pending' &&
    !stopDue(dispatch) &&
    (dispatch.delivery === null ? false : dispatch.delivery.kind !== 'pending') &&
    dispatch.isolation?.copies.kind !== 'dropping' &&
    (work !== 'none' || copies !== 'laid')

  return { ofDriver, ofWork, ofOthers, broken, isAtRest }
}
