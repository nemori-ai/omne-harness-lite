import type { Isolation, Landing, LandingNow } from '../src/copies.ts'
import {
  deliveryDue,
  deliveryPlaced,
  isAfterWord,
  settleSend,
  settleWait,
} from '../src/delivery.ts'
import { noticeDue, settleNotice } from '../src/notice.ts'
import { isOpen, stopDue } from '../src/open.ts'
import { copiesDropped, stopConfirmed, transition, type DispatchEvent } from '../src/transition.ts'
import type {
  Delivery,
  Dispatch,
  DispatchId,
  Instant,
  SessionRef,
  TenantId,
} from '../src/values.ts'
import { landedEnd, mayHaveLanded, workEnd, type WorkNow } from '../src/work-end.ts'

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
  isInnerStep: false,
  loop: null,
  model: null,
  interrupted: null,
  acceptedAt: AT,
  changedAt: AT,
}

export type Plan = Readonly<{
  mode: 'delegate' | 'workflow' | 'handoff'
  isInCopies?: true
  /** How often an answer may get lost, or the one who drives it be stopped. */
  losses: number
  move?: typeof transition
  settle?: typeof settleWait
  /** A session that is not there now is taken for one that was never made. */
  isAbsenceTrusted?: true
  /** What is denied is taken for never made. */
  isDenialTrusted?: true
  /** It is said that it never started before the session that holds its identity is put away. */
  isSaidFirst?: true
  /** Nothing about its session is ever answered. */
  isDeaf?: true
  /** It goes on while its call may still take either: that it is not known, or what it came to. */
  isGoingOnUnsaid?: true
  /** That nothing is answered is said to nobody. */
  isMute?: true
}>

type Step = 'archive' | 'lay' | 'create' | 'follow' | 'drop' | 'tell' | 'hand' | 'find out' | 'stop'
/** What the one who drives it read, and what came of what it did; not on record before it is written. */
type Drive = Readonly<{ step: Step; came: DispatchEvent | Came | null; read?: Dispatch }>
type Came =
  | Readonly<{ kind: 'dropped' | 'told' | 'not yet' }>
  | Readonly<{ kind: 'placed'; delivery: Exclude<Delivery, { kind: 'pending' }> }>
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
  wait: 'open' | 'took' | 'closed'
  /** What the call was told of it, and what the dispatching work was told after that. */
  atWait: string | null
  asInput: string | null
  isGranted: boolean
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
  atWait: null,
  asInput: null,
  isGranted: true,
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
  | 'is cancelled where it runs'
export type OfOthers =
  | 'the wait takes it'
  | 'withdraw'
  | 'archive the parent'
  | 'close the wait'
  | 'take the grant away'

/** That it is not known whether its session was made. */
const WORD = 'not known'
const outcomeOf = (dispatch: Dispatch): string => {
  const { state, report, failure, landing, interrupted, stop } = dispatch
  const isUnstarted = stop === 'not-needed'
  return JSON.stringify([state, isUnstarted, report, failure?.cause, landing?.kind, interrupted])
}

export function dispatchModel(plan: Plan) {
  const move = plan.move ?? transition
  const settle = plan.settle ?? settleWait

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
  function stepOf(world: World): Step | null {
    const { dispatch, parent } = world
    if (dispatch.state === 'accepted') {
      if (deliveryDue(dispatch) && plan.isGoingOnUnsaid !== true) return 'hand'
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

  /** What is denied is looked up in its turn after whatever was sent before. */
  function denied(world: World): World {
    const { drive, work, isTaken, isOnItsWay } = world
    const failed = { kind: 'session-failed', detail: 'denied' } as const
    if (plan.isDenialTrusted === true) return { ...world, drive: { ...drive!, came: failed } }
    if (isOnItsWay && !isTaken) return world
    if (work !== 'none')
      return { ...world, drive: { ...drive!, came: { kind: 'session-created' } } }
    return { ...world, isPutAway: isTaken, drive: { ...drive!, came: failed } }
  }

  function hands(world: World, read: Dispatch): World {
    const { wait, parent } = world
    const isPast = isAfterWord(read)
    if (wait === 'open' && !isPast) return { ...world, drive: null }
    const step = settle(read, wait === 'took' && !isPast ? 'delivered' : 'closed')
    const isSent = step.kind === 'send-input'
    const isThere = parent === 'there'
    const placed = isSent ? settleSend(isThere ? 'arrived' : 'gone') : step
    if (placed.kind !== 'record') return { ...world, drive: null }
    return {
      ...world,
      asInput: world.asInput ?? (isSent && isThere ? outcomeOf(read) : null),
      drive: { ...world.drive!, came: { kind: 'placed', delivery: placed.delivery } },
    }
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
        if (plan.isDeaf === true) return world
        if (!world.isGranted) return denied(world)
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
      case 'hand':
        return hands(world, world.drive?.read ?? world.dispatch)
      case 'find out':
        if (plan.isDeaf === true) return world
        if (!world.isGranted) return denied(world)
        if (world.work !== 'none') return came({ kind: 'session-created' })
        return came(
          { kind: 'session-failed', detail: 'never made' },
          plan.isAbsenceTrusted === true ? {} : { isTaken: true, isPutAway: true },
        )
      case 'stop': {
        if (plan.isDeaf === true) return world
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
      case 'placed': {
        const handed = world.drive?.read?.state ?? dispatch.state
        return { ...now, dispatch: deliveryPlaced(dispatch, handed, came.delivery) ?? dispatch }
      }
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
      const read = step === 'hand' ? { read: world.dispatch } : {}
      return step === null ? world : { ...world, drive: { step, came: null, ...read } }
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
      const isLost = drive.step === 'create' && world.work === 'none' && world.isGranted
      if (isLost && !world.isOnItsWay && world.losses < plan.losses)
        return { ...world, drive: null, isOnItsWay: true, losses: world.losses + 1 }
      const isAsked = drive.step === 'create' || drive.step === 'find out'
      if (!isAsked) return drive.step === 'stop' ? { ...world, drive: null } : world
      if (plan.isMute === true || world.dispatch.delivery !== null) return { ...world, drive: null }
      return { ...world, drive: { ...drive, came: { kind: 'start-still-not-known' } } }
    }
    const cause = drive.step === 'lay' ? { cause: 'copies-not-laid' as const } : {}
    return drive.step === 'lay' ||
      (drive.step === 'create' &&
        world.work === 'none' &&
        !world.isOnItsWay &&
        plan.isDeaf !== true)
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
      case 'is cancelled where it runs':
        return work === 'going' ? { ...world, work: 'cancelled' } : world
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
      case 'the wait takes it': {
        const { dispatch, wait } = world
        if (wait !== 'open' || !deliveryDue(dispatch)) return world
        const isWord = isOpen(dispatch) || dispatch.stop === 'start-not-known'
        return { ...world, wait: 'took', atWait: isWord ? WORD : outcomeOf(dispatch) }
      }
      case 'withdraw':
        return isOpen(world.dispatch) ? apply(world, { kind: 'withdraw', by: 'dispatcher' }) : world
      case 'archive the parent':
        return world.parent === 'there' ? { ...world, parent: 'archived', wait: 'closed' } : world
      case 'take the grant away':
        return world.isGranted ? { ...world, isGranted: false } : world
      case 'close the wait':
        return world.wait === 'open' ? { ...world, wait: 'closed' } : world
    }
  }

  /** A call that waits no more was told that a report comes, or that there is none; a stopped workflow, that nothing does. */
  const owes = ({ state, mode, interrupted }: Dispatch, isWarned: boolean): boolean =>
    state === 'reported' ||
    (state === 'failed' && (isWarned || mode !== 'workflow')) ||
    (isWarned && interrupted?.by === 'carrier')

  function broken(world: World): string {
    const { dispatch, atWait, asInput, work, drive } = world
    if (world.broken !== '') return world.broken
    if (dispatch.report !== null && dispatch.state !== 'reported')
      return 'a report stands beside another end'
    const isNoSession = dispatch.failure?.cause === 'session-not-created'
    const isOver = drive === null && (dispatch.stop === 'not-needed' || isNoSession)
    const mayStart = work !== 'none' || (world.isOnItsWay && !world.isTaken)
    if (isOver && mayStart) return 'it is said that it never started, and it did or still can'
    if (isOver && world.isTaken && !world.isPutAway) return 'a session with nothing to do is left'
    if (world.copies === 'gone' && mayStart) return 'the copies went from under the work'
    const isWarned = atWait === WORD
    const told = isWarned ? asInput : (atWait ?? asInput)
    if (atWait !== null && !isWarned && asInput !== null) return 'the outcome was told twice'
    if (told !== null && dispatch.delivery !== null && told !== outcomeOf(dispatch))
      return 'another outcome was told than it has'
    if (told !== null && world.landing === 'landing')
      return 'the outcome was told before it was known what is in the source'
    const isOwed = owes(dispatch, isWarned)
    if (asInput !== null && !isOwed) return 'more is told than was said to come'
    const isPlaced = drive === null && dispatch.delivery !== null && !deliveryDue(dispatch)
    const isHeld = dispatch.delivery?.kind === 'pending'
    const mayHear = world.parent === 'there'
    if (isPlaced && !isHeld && isOwed && mayHear && told === null)
      return 'what it came to reached nobody'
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

  /** The one who dispatched it heard something of it, or waits no longer. */
  const isHeard = ({ wait }: World): boolean => wait !== 'open'

  return { ofDriver, ofWork, ofOthers, broken, isAtRest, isHeard }
}
