import {
  decodeCommandCallText,
  type BackgroundSource,
  type ConsumerRef,
  type DurableEvidence,
  type FixedToolRequest,
  type ForegroundReturn,
  type ToolCallId,
  type ToolOperationId,
  type ToolTiming,
  type WaitIntent,
} from '@omne-harness/tool-contract'
import { programCallRefusal, type ToolTask } from '@omne-harness/tool-contract/provider'
import { backgroundVerdict, type BackgroundRefusal } from './background-verdict.ts'
import { deliveryId, sameFactValue } from './evidence.ts'
import type { Snapshot } from './ledger-decider.ts'
import type { CallRecord, WaitLedgerRecord } from './ledger-store.ts'
import { type StateBody } from './ledger-state.ts'

export const PLACEHOLDER_DELIVERY = deliveryId(0)

export type BackgroundPlaceholder = Readonly<{
  foreground: Extract<ForegroundReturn, { kind: 'background' }>
  task: Extract<ToolTask, { kind: 'placeholder' }>
}>

export function backgroundPlaceholder(
  place: Readonly<{ call: ToolCallId; operation: ToolOperationId; consumer: ConsumerRef }>,
  source: BackgroundSource,
  evidence: DurableEvidence,
): BackgroundPlaceholder {
  const { call, operation, consumer } = place
  const delivery = { kind: 'pending', delivery: PLACEHOLDER_DELIVERY, consumer } as const
  return {
    foreground: { kind: 'background', call, source, delivery },
    task: {
      kind: 'placeholder',
      operation,
      state: 'pending',
      diagnostic: null,
      delivery: PLACEHOLDER_DELIVERY,
      consumer,
      source,
      evidence,
    },
  }
}

export type { BackgroundRefusal }

export type BackgroundCell =
  | Readonly<{ kind: 'ended' }>
  | Readonly<{ kind: 'background' }>
  | Readonly<{ kind: 'refused'; reason: BackgroundRefusal }>
  | Readonly<{ kind: 'movable'; body: StateBody }>

const refused = (reason: BackgroundRefusal): BackgroundCell => ({ kind: 'refused', reason })

type AskedInBackground = Pick<FixedToolRequest, 'availability' | 'command' | 'arguments'>
const NEVER = 'this call cannot run in the background: leave out run_in_background'

/** Why the author does not permit this call in the background, from its tool, command and given parameters. */
export function backgroundRefusal(request: AskedInBackground): string | null {
  const { definition } = request.availability
  if (!definition.backgroundAllowed) return NEVER
  if (definition.kind === 'function') return null
  const declared = definition.commands.find(command => command.name === request.command)
  if (declared?.background === undefined) return NEVER
  const call = decodeCommandCallText(definition, request.arguments.effective)
  if ('failure' in call || call.ok.command !== request.command) return NEVER
  const given = new Set(call.ok.params.entries.map(entry => entry.key))
  const barring = declared.background.unless.filter(name => given.has(name))
  return barring.length === 0
    ? null
    : `with ${barring.join(' and ')} this call cannot run in the background: leave out run_in_background, or leave out ${barring.join(' and ')}`
}
export const backgroundAllowed = (request: AskedInBackground): boolean =>
  backgroundRefusal(request) === null

/** TL-71: why a program may not make this call, read from its definition, command and given parameters. */
export function closedToPrograms(
  request: Pick<FixedToolRequest, 'availability' | 'command' | 'arguments'>,
): string | null {
  const { definition } = request.availability
  const call =
    definition.kind === 'commands'
      ? decodeCommandCallText(definition, request.arguments.effective)
      : null
  const given = call !== null && 'ok' in call ? call.ok.params.entries.map(entry => entry.key) : []
  return programCallRefusal(definition, request.command, given)
}

/** A command that declares `start: 'launch'` is accepted in the background, whatever the request asks. */
export function launchedInBackground(
  request: Pick<FixedToolRequest, 'availability' | 'command'>,
): boolean {
  const { definition } = request.availability
  if (!definition.backgroundAllowed || definition.kind === 'function') return false
  const declared = definition.commands.find(command => command.name === request.command)
  return declared?.background?.start === 'launch'
}

/** The relation a call is accepted in: what the request asks, or the background its command starts in. */
export function acceptedRelation(
  request: Pick<FixedToolRequest, 'availability' | 'command' | 'mode'>,
): 'foreground' | 'background' {
  return request.mode === 'background' || launchedInBackground(request)
    ? 'background'
    : 'foreground'
}

/** Whether a wait needs nobody in front of the call: the contract of an ask declares it. */
export function mayWaitInBackground(wait: Pick<WaitIntent, 'kind' | 'schemas'>): boolean {
  return wait.kind === 'ask' && wait.schemas.background === 'waits'
}

/** The wait a suspended call is on, from its registration on: the state names it only once registered. */
export function currentWait(snapshot: Pick<Snapshot, 'waits'>): WaitLedgerRecord | undefined {
  return [...snapshot.waits.values()].find(wait => wait.record.phase !== 'closed')
}

export function backgroundCell(
  snapshot: Pick<Snapshot, 'waits'>,
  call: CallRecord,
  askingBelow: boolean,
): BackgroundCell {
  const { source: _source, ...body } = call.state
  if (body.phase === 'settled') return { kind: 'ended' }
  const kept = body.wait.kind === 'none' || body.wait.kind === 'ask' ? body.wait : null
  const saved = body.phase === 'suspended' ? currentWait(snapshot) : undefined
  const verdict = backgroundVerdict({
    settled: false,
    relation: body.relation,
    allowed: backgroundAllowed(call.request),
    wait: kept?.kind ?? 'other',
    suspended: body.phase === 'suspended',
    keepsWait: saved !== undefined && mayWaitInBackground(saved.record.intent),
    askingBelow,
  })
  if (verdict === 'ended' || verdict === 'background') return { kind: verdict }
  if (verdict !== 'movable') return refused(verdict)
  return body.phase === 'suspended' && kept !== null
    ? { kind: 'movable', body: { ...body, relation: 'background', wait: kept } }
    : { kind: 'movable', body: { ...body, relation: 'background', wait: { kind: 'none' } } }
}

export type TimingClose = Readonly<{ from: ToolTiming; closed: ToolTiming }>

export function backgroundTiming(
  timing: ToolTiming,
  close: TimingClose | undefined,
  why: 'moved-to-background' | 'withdrawn' = 'moved-to-background',
): ToolTiming {
  if (timing.kind !== 'running') return timing
  if (close !== undefined && sameFactValue(close.from, timing)) return close.closed
  return {
    kind: 'unknown',
    accumulatedMs: timing.accumulatedMs,
    segment: timing.segment,
    diagnostic: why,
  }
}
