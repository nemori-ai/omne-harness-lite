import type { ContentBlock } from '@omne-harness/content-block'
import {
  CALL_RECORD_KEY,
  hostKey,
  type LedgerRecord,
  type ToolLedgerStore,
} from '@omne-harness/tool'
import {
  decodeToolCallId,
  resolveToolInvocationRef,
  type Access,
  type ConsumerRef,
  type ControlRecord,
  type ToolCallId,
  type ToolDelivery,
  type ToolTerminal,
} from '@omne-harness/tool-contract'
import type { ToolMessageContentBlock } from '@omne-harness/tool-contract/provider'
import { isDismissed } from './forwarded-ends.ts'
import type { StoredForward } from './invocation-forwarding.ts'
import {
  endingControl,
  endOf,
  isStopAsked,
  isWaking,
  outcomeRequest,
  savingOf,
  type AskerEnd,
} from './late-outcome-judgments.ts'
import { sourceDomain, sourceKey } from './source-identities.ts'

/** What came of a call after the call that had asked for it stopped waiting. One `request` is one outcome, however often it is told. */
export type LateOutcome<P> = Access<P> &
  Readonly<{
    parent: ToolCallId
    request: string
    said: string
    content: readonly ToolMessageContentBlock[]
    readBack: string
    wake: boolean
  }>
/** Answers false when it could not be told now: the outcome is then told again. */
export type TellLateOutcome<P> = (outcome: LateOutcome<P>) => Promise<boolean>

type Original = Extract<ToolDelivery<ContentBlock>, { kind: 'result' }>

const isMessageBlock = (block: ContentBlock): block is ToolMessageContentBlock =>
  block.kind !== 'thinking'

export const leftKey = (consumer: ConsumerRef): string => `${sourceKey(consumer)}/left`

/** Put where a registration goes: only one of the two is ever written. */
export const sealRecord = (consumer: ConsumerRef): LedgerRecord => ({
  kind: 'host',
  host: { key: sourceKey(consumer), value: { kind: 'forwarding-sealed' } },
})

/** The mark keeps whether the asker was stopped: its own records may be deleted before the outcome comes. */
export const leftRecord = (consumer: ConsumerRef, asker: AskerEnd): LedgerRecord => ({
  kind: 'host',
  host: { key: leftKey(consumer), value: { kind: 'forwarding-left', asker } },
})

const isStoppedMark = (record: LedgerRecord | null): boolean =>
  record?.kind === 'host' &&
  typeof record.host.value === 'object' &&
  record.host.value !== null &&
  'asker' in record.host.value &&
  record.host.value.asker === 'stopped'

function readBackOf({ key }: Original): string {
  const params = { kind: 'invocation', reference: key.reference, after: null }
  return `read it with Tools ${JSON.stringify({ command: 'read_result', params })}.`
}

function headOf(stored: StoredForward, delivery: Original): string {
  const { definition } = stored.request.availability
  const name = [definition.name, stored.request.command].filter(Boolean).join(' ')
  return [
    `The ${name} call you made through Tools has ended.`,
    ...(delivery.value.original.kind === 'offloaded'
      ? [`Its whole output is kept and is not shown here: ${readBackOf(delivery)}`]
      : []),
    'What came of it:',
  ].join(' ')
}

type Tellers<P> = Readonly<{
  store: ToolLedgerStore
  outcomes?: () => TellLateOutcome<P> | undefined
}>
type At = Readonly<{ marked: boolean; asker: AskerEnd }>

const causeOf = (terminal: ToolTerminal) =>
  terminal.kind === 'interrupted' ? terminal.cause : undefined

export type EndingControl = Pick<ControlRecord, 'operation' | 'intent'>

export function controlThatEnded(
  terminal: ToolTerminal,
  controls: readonly ControlRecord[],
): EndingControl | null {
  const cause = causeOf(terminal)
  const ended = endingControl(cause, controls)
  if (ended !== undefined || cause?.kind !== 'control') return ended ?? null
  const unread = cause.withdrawn
    ? ({ kind: 'withdraw', reach: 'foreground-and-unadmitted' } as const)
    : ({ kind: 'stop' } as const)
  return { operation: cause.operation, intent: unread }
}

/** Read after the place the outcome is saved in: a mark written since moves that place on. */
async function standingOf(
  store: ToolLedgerStore,
  tenant: Access<unknown>['tenant'],
  stored: StoredForward,
): Promise<At | null> {
  const { consumer } = stored.request
  const id = decodeToolCallId(String(stored.origin.parent))
  if ('failure' in id) return null
  const [mark, parent] = await Promise.all([
    store.readRecord(sourceDomain(tenant, consumer), hostKey(leftKey(consumer))),
    store.read({ kind: 'call', tenant, call: id.ok }),
  ])
  if (mark.kind !== 'complete' || parent.kind !== 'complete') return null
  const marked = mark.record !== null
  const row = parent.records.find(record => record.kind === 'call')
  if (row?.kind !== 'call')
    return { marked, asker: isStoppedMark(mark.record) ? 'stopped' : 'broke-off' }
  const { state } = row.call
  if (state.phase !== 'settled') return { marked, asker: 'runs' }
  const { terminal, controls } = state
  return { marked, asker: endOf(terminal.kind, controlThatEnded(terminal, controls)?.intent.kind) }
}

async function wasAnswered(
  store: ToolLedgerStore,
  tenant: Access<unknown>['tenant'],
  call: ToolCallId,
): Promise<boolean | null> {
  const read = await store.read({ kind: 'call', tenant, call })
  if (read.kind !== 'complete') return null
  return read.records.some(
    row =>
      row.kind === 'wait' &&
      row.wait.record.phase === 'closed' &&
      row.wait.record.cause === 'continued',
  )
}

export const isOriginal = (delivery: ToolDelivery<ContentBlock>): delivery is Original =>
  delivery.kind === 'result' && delivery.relation === 'original'

export async function tellOutcome<P>(
  store: ToolLedgerStore,
  tell: TellLateOutcome<P>,
  { principal, tenant }: Access<P>,
  outcome: Readonly<{ delivery: Original; stored: StoredForward; asker: AskerEnd }>,
): Promise<boolean> {
  const { delivery, stored, asker } = outcome
  const parent = decodeToolCallId(String(stored.origin.parent))
  const target = resolveToolInvocationRef(delivery.key.reference, tenant)
  if ('failure' in parent || 'failure' in target) return false
  const { call } = target.ok
  const record = await store.readRecord({ kind: 'call', tenant, call }, CALL_RECORD_KEY)
  if (record.kind !== 'complete') return false
  const controls = record.record?.kind === 'call' ? record.record.call.state.controls : []
  if (isDismissed(controls)) return true
  const answered = asker === 'stopped' ? await wasAnswered(store, tenant, call) : true
  if (answered === null) return false
  const targetStopped =
    isStopAsked(controls) || controlThatEnded(delivery.terminal, controls) !== null
  return tell({
    principal,
    tenant,
    parent: parent.ok,
    request: outcomeRequest(call, delivery.key.result),
    said: headOf(stored, delivery),
    content: delivery.value.content.filter(isMessageBlock),
    readBack: readBackOf(delivery),
    wake: isWaking({ asker, answered, targetStopped }),
  }).catch(() => false)
}

/** Tells the outcome when the call that asked for it is past bringing it back. False: not now, so nothing is saved yet. */
export async function toldOfOutcome<P>(
  { store, outcomes }: Tellers<P>,
  access: Access<P>,
  delivery: ToolDelivery<ContentBlock>,
  stored: StoredForward,
): Promise<boolean> {
  if (outcomes === undefined || !isOriginal(delivery)) return true
  const at = await standingOf(store, access.tenant, stored)
  if (at === null) return false
  const tell = outcomes()
  const saving = savingOf({ ...at, teller: tell !== undefined })
  if (saving !== 'tell-first' || tell === undefined) return saving === 'save'
  return tellOutcome(store, tell, access, { delivery, stored, asker: at.asker })
}
