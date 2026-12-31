import { digestOf } from './operations.ts'
import type { ConsumptionId, InputId, SessionOperationId } from './identity.ts'
import type { ProducerRef } from './values.ts'

type ToolProducer = Extract<ProducerRef, { kind: 'tool' }>

/** How a person and the model recognise a call; Session keeps it as Tool gave it. */
export type BackgroundCallLabel = Readonly<{
  intent: string | null
  tool: string
  command: string | null
  preview: string
}>
export type BackgroundCallSource = 'launched' | 'control' | 'threshold' | 'foreground-limit'

export type StopInitiator = 'user' | 'agent' | 'system'

export type BackgroundCallStop = Readonly<{
  initiator: StopInitiator
  reason: string | null
  operation: SessionOperationId
}>

/** A call in the background: its short number orders the calls of the work thread; `startedIn`: which session of it that was. */
export type BackgroundCallRecord = Readonly<{
  consumption: ConsumptionId
  producer: ToolProducer
  ordinal: number
  startedIn: number
  label: BackgroundCallLabel
  source: BackgroundCallSource
  stop?: BackgroundCallStop
  settled?: 'input' | 'kept'
  input?: InputId
  ended?: string
}>

/** What a short number of the session names, settled or not. */
export type BackgroundCallResolution = Readonly<{
  producer: ToolProducer
  settled: 'input' | 'kept' | null
}>

export type OpenedIn = Readonly<{ workspace: string; instance: string }>

/** What Tool answers about one call now; Session keeps none of it. `openedIn`: the workspace it started its command in, as told when it was accepted; left out where it cannot be told. */
export type BackgroundCallState = Readonly<{
  phase: 'queued' | 'running' | 'settled'
  stop: 'pending' | 'accepted' | 'stopped' | null
  lastLine: string | null
  note?: string
  openedIn?: OpenedIn
}>

/** A call that a call of the session made and left: it goes on, and Session holds no record of it. */
export type ForwardedCall = Readonly<{
  producer: ToolProducer
  label: BackgroundCallLabel
  state: BackgroundCallState
}>

export type BackgroundCallStatus = 'queued' | 'running' | 'ended-pending' | 'stopping' | 'unknown'

/** How far a stop got: asked, taken by Tool, or proven by Tool. Never one merged "stopped". */
export type StopView = Readonly<{
  initiator: StopInitiator
  reason: string | null
  progress: 'requested' | 'accepted' | 'proven'
}>

export type BackgroundCallView = Readonly<{
  id: string
  producer: ToolProducer
  label: BackgroundCallLabel
  source: BackgroundCallSource
  status: BackgroundCallStatus
  stop: StopView | null
  lastLine: string | null
  note?: string
  openedIn?: OpenedIn
}>

export function shortCallId(ordinal: number): string {
  return `b${ordinal}`
}

/** A call that was left has no number in the log; its reference gives it a name that stays. */
export function forwardedCallId({ call }: ToolProducer): string {
  return `t${digestOf({ kind: 'forwarded-call', call }).slice(0, 8)}`
}

/** It went on once the wait of the call that made it was over, and who asked it to stop is told with its outcome. */
export function forwardedCallView({ producer, label, state }: ForwardedCall): BackgroundCallView {
  const { lastLine, note, openedIn } = state
  return {
    id: forwardedCallId(producer),
    producer,
    label,
    source: 'threshold',
    status: statusOf(state),
    stop: null,
    lastLine,
    ...(note === undefined ? {} : { note }),
    ...(openedIn === undefined ? {} : { openedIn }),
  }
}

function stopOf(record: BackgroundCallRecord, state: BackgroundCallState | null): StopView | null {
  if (record.stop === undefined) return null
  const { initiator, reason } = record.stop
  const progress =
    state?.stop === 'stopped' ? 'proven' : state?.stop === 'accepted' ? 'accepted' : 'requested'
  return { initiator, reason, progress }
}

function statusOf(state: BackgroundCallState | null): BackgroundCallStatus {
  if (state === null) return 'unknown'
  if (state.phase === 'settled') return 'ended-pending'
  if (state.stop === 'pending' || state.stop === 'accepted') return 'stopping'
  return state.phase
}

/** One call as every reader sees it; a state Tool cannot give is unknown, the rest stays. */
export function backgroundCallView(
  record: BackgroundCallRecord,
  state: BackgroundCallState | null,
): BackgroundCallView {
  return {
    id: shortCallId(record.ordinal),
    producer: record.producer,
    label: record.label,
    source: record.source,
    status: statusOf(state),
    stop: stopOf(record, state),
    lastLine: state?.lastLine ?? null,
    ...(state?.note === undefined ? {} : { note: state.note }),
    ...(state?.openedIn === undefined ? {} : { openedIn: state.openedIn }),
  }
}
