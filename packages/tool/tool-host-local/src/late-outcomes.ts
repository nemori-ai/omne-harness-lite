import type { ContentBlock } from '@omne-harness/content-block'
import { hostKey, type LedgerRecord, type ToolLedgerStore } from '@omne-harness/tool'
import {
  decodeToolCallId,
  resolveToolInvocationRef,
  type Access,
  type ConsumerRef,
  type ToolCallId,
  type ToolDelivery,
} from '@omne-harness/tool-contract'
import type { StoredForward } from './invocation-forwarding.ts'
import { sourceDomain, sourceKey } from './source-identities.ts'

/** What came of a call after the call that had asked for it stopped waiting. One `request` is one outcome, however often it is told. */
export type LateOutcome<P> = Access<P> &
  Readonly<{ parent: ToolCallId; request: string; text: string; wake: boolean }>
/** Answers false when it could not be told now: the outcome is then told again. */
export type TellLateOutcome<P> = (outcome: LateOutcome<P>) => Promise<boolean>

type Original = Extract<ToolDelivery<ContentBlock>, { kind: 'result' }>

const TEXT_MAX_BYTES = 32_768

export const leftKey = (consumer: ConsumerRef): string => `${sourceKey(consumer)}/left`

export const leftRecord = (consumer: ConsumerRef): LedgerRecord => ({
  kind: 'host',
  host: { key: leftKey(consumer), value: { kind: 'forwarding-left' } },
})

function fitted(text: string): string {
  const bytes = Buffer.from(text)
  if (bytes.byteLength <= TEXT_MAX_BYTES) return text
  let end = TEXT_MAX_BYTES
  while (((bytes[end] ?? 0) & 0xc0) === 0x80) end--
  return bytes.subarray(0, end).toString()
}

function textOf(stored: StoredForward, { key, value }: Original): string {
  const { definition } = stored.request.availability
  const name = [definition.name, stored.request.command].filter(Boolean).join(' ')
  const whole = value.content
    .flatMap(block => ('text' in block && typeof block.text === 'string' ? [block.text] : []))
    .join('\n')
  const said = fitted(whole)
  const all =
    said === whole &&
    value.original.kind === 'none' &&
    value.content.every(block => block.kind === 'text')
  const rest = `This is not all of it: read the whole with Tools ${JSON.stringify({
    command: 'read_result',
    params: { kind: 'invocation', reference: key.reference, after: null },
  })}`
  return [
    `The ${name} call you made through Tools has ended. What came of it:`,
    said,
    ...(all ? [] : [rest]),
  ].join('\n')
}

type Standing = 'brings-it' | 'left' | 'lost' | 'stopped' | 'unknown'

/** Where the call that asked for this outcome stands. It brings the outcome back itself unless it said it leaves or broke off. The mark is read after the place the outcome is saved in: one written since moves that place on. */
async function standingOf(
  store: ToolLedgerStore,
  tenant: Access<unknown>['tenant'],
  stored: StoredForward,
): Promise<Standing> {
  const { consumer } = stored.request
  const id = decodeToolCallId(String(stored.origin.parent))
  if ('failure' in id) return 'unknown'
  const [mark, parent] = await Promise.all([
    store.readRecord(sourceDomain(tenant, consumer), hostKey(leftKey(consumer))),
    store.read({ kind: 'call', tenant, call: id.ok }),
  ])
  if (mark.kind !== 'complete' || parent.kind !== 'complete') return 'unknown'
  if (mark.record !== null) return 'left'
  const row = parent.records.find(record => record.kind === 'call')
  if (row?.kind !== 'call') return 'lost'
  const { state } = row.call
  if (state.phase !== 'settled' || state.terminal.kind === 'completed') return 'brings-it'
  return state.terminal.kind === 'interrupted' ? 'stopped' : 'lost'
}

/** A person, or the work it waited for, answered the call. */
async function wasAnswered(
  store: ToolLedgerStore,
  tenant: Access<unknown>['tenant'],
  call: ToolCallId,
): Promise<boolean | 'unknown'> {
  const read = await store.read({ kind: 'call', tenant, call })
  if (read.kind !== 'complete') return 'unknown'
  return read.records.some(
    row =>
      row.kind === 'wait' &&
      row.wait.record.phase === 'closed' &&
      row.wait.record.cause === 'continued',
  )
}

/** Tells the outcome when the call that asked for it is past bringing it back. False: not now, so nothing is saved yet. */
export async function toldOfOutcome<P>(
  {
    store,
    outcomes,
  }: Readonly<{
    store: ToolLedgerStore
    outcomes?: () => TellLateOutcome<P> | undefined
  }>,
  access: Access<P>,
  delivery: ToolDelivery<ContentBlock>,
  stored: StoredForward,
): Promise<boolean> {
  if (outcomes === undefined || delivery.kind !== 'result' || delivery.relation !== 'original')
    return true
  const { principal, tenant } = access
  const standing = await standingOf(store, tenant, stored)
  if (standing === 'unknown') return false
  if (standing === 'brings-it') return true
  const tell = outcomes()
  if (tell === undefined) return standing !== 'left'
  const parent = decodeToolCallId(String(stored.origin.parent))
  const target = resolveToolInvocationRef(delivery.key.reference, tenant)
  if ('failure' in parent || 'failure' in target) return false
  const answered = standing === 'stopped' ? await wasAnswered(store, tenant, target.ok.call) : true
  if (answered === 'unknown') return false
  return tell({
    principal,
    tenant,
    parent: parent.ok,
    request: `tool-outcome/${target.ok.call}/${delivery.key.result}`,
    text: textOf(stored, delivery),
    wake: answered && delivery.terminal.kind !== 'interrupted',
  }).catch(() => false)
}
