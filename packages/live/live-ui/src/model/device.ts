import type { LegEndBody } from '@omne-harness/live-protocol'

/** Why the device went back to idle, as data; the words are the view's. */
export type Notice =
  | Readonly<{ kind: 'mic-denied' }>
  | Readonly<{ kind: 'no-microphone' }>
  | Readonly<{ kind: 'offer-timeout' }>
  | Readonly<{ kind: 'conflict'; reason: 'already-in-call' | 'connecting' | 'in-call' }>
  | Readonly<{ kind: 'denied' }>
  | Readonly<{ kind: 'unavailable' }>
  | Readonly<{ kind: 'ended'; reason: LegEndBody }>
  | Readonly<{ kind: 'unreachable' }>
  | Readonly<{ kind: 'media-lost' }>

export type PrepareFailure = Extract<
  Notice,
  { kind: 'mic-denied' | 'no-microphone' | 'offer-timeout' }
>

/** What the answer of an offer, or of asking after it, says. */
export type OfferReply =
  | Readonly<{ kind: 'leg'; leg: string }>
  | Readonly<{ kind: 'ended'; reason: LegEndBody }>
  | Readonly<{ kind: 'refused'; notice: Notice }>
  | Readonly<{ kind: 'unknown' }>

/** Where what the person says goes now: nowhere, kept on this device until the line is up, or sent. */
export type Voice = 'closed' | 'kept' | 'sent'

export type DeviceState =
  | Readonly<{ phase: 'idle' }>
  | Readonly<{ phase: 'preparing'; request: string; voice: Exclude<Voice, 'sent'> }>
  | Readonly<{
      phase: 'awaiting'
      request: string
      leg: string | null
      taken: boolean
      voice: Exclude<Voice, 'sent'>
    }>
  | Readonly<{
      phase: 'in-call'
      request: string
      leg: string
      answer: string
      since: number
      voice: Exclude<Voice, 'closed'>
    }>

/** The events of the table; `prepared` is the column the table leaves to the device's own work. */
export type DeviceEvent =
  | Readonly<{ kind: 'press-call'; request: string }>
  | Readonly<{ kind: 'mic-open'; busy: boolean }>
  | Readonly<{ kind: 'taken' }>
  | Readonly<{ kind: 'media-up' }>
  | Readonly<{ kind: 'offer-reply'; reply: OfferReply }>
  | Readonly<{ kind: 'connected'; answer: string; at: number }>
  | Readonly<{ kind: 'ended'; reason: LegEndBody }>
  | Readonly<{ kind: 'unreachable' }>
  | Readonly<{ kind: 'media-lost' }>
  | Readonly<{ kind: 'hang-up' }>
  | Readonly<{ kind: 'prepared'; offer: string }>
  | Readonly<{ kind: 'not-prepared'; failure: PrepareFailure }>

export type DeviceEffect =
  | Readonly<{ kind: 'prepare' }>
  | Readonly<{ kind: 'give-offer'; request: string; offer: string }>
  | Readonly<{ kind: 'recognize'; request: string }>
  | Readonly<{ kind: 'observe'; leg: string }>
  | Readonly<{ kind: 'apply-answer'; answer: string }>
  | Readonly<{ kind: 'keep-voice' }>
  | Readonly<{ kind: 'release-voice' }>
  | Readonly<{ kind: 'close' }>
  | Readonly<{ kind: 'stop-mic' }>
  | Readonly<{ kind: 'leave'; leg: string }>
  | Readonly<{ kind: 'say'; notice: Notice; unsent: boolean }>

export type DeviceStep =
  | Readonly<{
      kind: 'execute' | 'idempotent'
      state: DeviceState
      effects: readonly DeviceEffect[]
    }>
  | Readonly<{ kind: 'unreachable'; why: string }>

export const IDLE: DeviceState = { phase: 'idle' }

const same = (state: DeviceState): DeviceStep => ({ kind: 'idempotent', state, effects: [] })
const unreachable = (why: string): DeviceStep => ({ kind: 'unreachable', why })
const to = (state: DeviceState, effects: readonly DeviceEffect[]): DeviceStep => ({
  kind: 'execute',
  state,
  effects,
})
const SHUT: readonly DeviceEffect[] = [{ kind: 'close' }, { kind: 'stop-mic' }]
const KEEP: DeviceEffect = { kind: 'keep-voice' }

type Active = Exclude<DeviceState, { phase: 'idle' }>

/** Back to idle; what was kept and never sent is gone, and a notice says that too. */
const down = (state: Active, notice: Notice | null, leg: string | null = null): DeviceStep =>
  to(IDLE, [
    ...(leg === null ? [] : [{ kind: 'leave', leg } as const]),
    ...SHUT,
    ...(notice === null ? [] : [{ kind: 'say', notice, unsent: state.voice === 'kept' } as const]),
  ])

/** An end that tells the person nothing new: they left, the call ended as it should, or another press took its place. */
export function quietEnd(reason: LegEndBody): boolean {
  if (reason.kind === 'left' || reason.kind === 'superseded') return true
  return reason.kind === 'call-closed' && reason.outcome !== 'failed'
}

const ended = (state: Active, reason: LegEndBody): DeviceStep =>
  down(state, quietEnd(reason) ? null : { kind: 'ended', reason })

function idle(state: DeviceState, event: DeviceEvent): DeviceStep {
  switch (event.kind) {
    case 'press-call':
      return to({ phase: 'preparing', request: event.request, voice: 'closed' }, [
        { kind: 'prepare' },
      ])
    case 'offer-reply':
      return unreachable('no offer was given')
    case 'media-up':
    case 'media-lost':
      return unreachable('there is no connection')
    case 'mic-open':
    case 'prepared':
    case 'not-prepared':
      return unreachable('nothing is being prepared')
    default:
      return same(state)
  }
}

function preparing(state: Extract<DeviceState, { phase: 'preparing' }>, event: DeviceEvent) {
  switch (event.kind) {
    case 'press-call':
    case 'unreachable':
      return same(state)
    case 'mic-open':
      return event.busy || state.voice === 'kept'
        ? same(state)
        : to({ ...state, voice: 'kept' }, [KEEP])
    case 'hang-up':
      return down(state, null)
    case 'media-lost':
      return down(state, { kind: 'media-lost' })
    case 'prepared':
      return to(
        {
          phase: 'awaiting',
          request: state.request,
          leg: null,
          taken: false,
          voice: state.voice,
        },
        [{ kind: 'give-offer', request: state.request, offer: event.offer }],
      )
    case 'not-prepared':
      return down(state, event.failure)
    default:
      return unreachable('no offer was given yet')
  }
}

function replied(state: Extract<DeviceState, { phase: 'awaiting' }>, reply: OfferReply) {
  switch (reply.kind) {
    case 'leg':
      return state.leg === reply.leg
        ? same(state)
        : to({ ...state, leg: reply.leg }, [{ kind: 'observe', leg: reply.leg }])
    case 'ended':
      return down(state, { kind: 'ended', reason: reply.reason })
    case 'refused':
      return down(state, reply.notice)
    case 'unknown':
      return to(state, [{ kind: 'recognize', request: state.request }])
  }
}

function awaiting(state: Extract<DeviceState, { phase: 'awaiting' }>, event: DeviceEvent) {
  switch (event.kind) {
    case 'press-call':
      return same(state)
    case 'offer-reply':
      return replied(state, event.reply)
    case 'taken':
      if (state.taken) return same(state)
      return to({ ...state, taken: true, voice: 'kept' }, state.voice === 'kept' ? [] : [KEEP])
    case 'connected':
      if (state.leg === null) return unreachable('a leg is watched only after its number came')
      return to(
        {
          phase: 'in-call',
          request: state.request,
          leg: state.leg,
          answer: event.answer,
          since: event.at,
          voice: 'kept',
        },
        [...(state.voice === 'kept' ? [] : [KEEP]), { kind: 'apply-answer', answer: event.answer }],
      )
    case 'media-up':
      return unreachable('the line is up only after the answer is applied')
    case 'ended':
      return ended(state, event.reason)
    case 'unreachable':
      return down(state, { kind: 'unreachable' })
    case 'media-lost':
      return down(state, { kind: 'media-lost' }, state.leg)
    case 'hang-up':
      return down(state, null, state.leg)
    default:
      return unreachable('the offer was prepared already')
  }
}

function inCall(state: Extract<DeviceState, { phase: 'in-call' }>, event: DeviceEvent) {
  switch (event.kind) {
    case 'press-call':
    case 'connected':
    case 'taken':
      return same(state)
    case 'media-up':
      return state.voice === 'sent'
        ? same(state)
        : to({ ...state, voice: 'sent' }, [{ kind: 'release-voice' }])
    case 'offer-reply':
      return unreachable('the offer was answered already')
    case 'ended':
      return ended(state, event.reason)
    case 'unreachable':
      return down(state, { kind: 'unreachable' })
    case 'media-lost':
      return down(state, { kind: 'media-lost' }, state.leg)
    case 'hang-up':
      return down(state, null, state.leg)
    default:
      return unreachable('the offer was prepared already')
  }
}

/** The device table: every state by every event has an answer (LV-4: back to idle always closes and stops). */
export function step(state: DeviceState, event: DeviceEvent): DeviceStep {
  switch (state.phase) {
    case 'idle':
      return idle(state, event)
    case 'preparing':
      return preparing(state, event)
    case 'awaiting':
      return awaiting(state, event)
    case 'in-call':
      return inCall(state, event)
  }
}
