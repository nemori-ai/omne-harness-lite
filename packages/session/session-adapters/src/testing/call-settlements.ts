import type {
  ActionId,
  CommandReceipt,
  LoopRecordEntry,
  LoopSlot,
  PendingCall,
} from '@omne-harness/agent-contract'
import type { CallBinding } from '@omne-harness/session-contract'
import type { CommonRoot } from './root.ts'
import type { LoopExecution } from './journal.ts'
import { registration } from './history.ts'
import { canonical } from './canonical.ts'

/** A Tool call the record settled for Session's control: handed to the background, or its result received. */
export type CallSettlement = Readonly<{
  kind: 'background' | 'result'
  receipt: CommandReceipt
  binding: CallBinding
}>

function toolActionOf(entries: readonly LoopRecordEntry[], call: number): ActionId | null {
  for (const entry of entries)
    if (entry.kind === 'issued' && entry.call === call && entry.target.kind === 'tool')
      return entry.target.action
  return null
}

type Settled = readonly [CallSettlement['kind'], ActionId]

const SLOT_SETTLES: Partial<Record<LoopSlot['kind'], CallSettlement['kind']>> = {
  background: 'background',
  received: 'result',
}

// A call of the record this entry settles: handed to the background, or its result received.
function callSettled(
  entry: LoopRecordEntry,
): Readonly<{ kind: CallSettlement['kind']; call: number; action: ActionId | null }> | null {
  if (entry.kind === 'custody' && entry.why === 'background')
    return { kind: 'background', call: entry.call, action: entry.action }
  if (entry.kind === 'fed' && entry.answer.kind === 'received')
    return { kind: 'result', call: entry.call, action: null }
  return null
}

function settledActions(
  entries: readonly LoopRecordEntry[],
  append: readonly LoopRecordEntry[],
): readonly Settled[] {
  return append.flatMap((entry): Settled[] => {
    if (entry.kind === 'slot') {
      const kind = SLOT_SETTLES[entry.slot.kind]
      return kind === undefined ? [] : [[kind, entry.action]]
    }
    const settled = callSettled(entry)
    const action = settled && (settled.action ?? toolActionOf(entries, settled.call))
    return settled === null || action === null ? [] : [[settled.kind, action]]
  })
}

/** The settlements one loop commit brings: each once per kind and binding, at the revision of that commit. */
export function captureCallSettlements(
  root: CommonRoot,
  execution: LoopExecution,
  receipt: CommandReceipt,
  append: readonly LoopRecordEntry[],
): readonly CallSettlement[] {
  const prior = root.agent.callSettlements.get(execution.id) ?? []
  const seen = new Set(prior.map(item => canonical([item.kind, item.binding])))
  const captured: CallSettlement[] = []
  for (const [kind, action] of settledActions(execution.loop.entries, append)) {
    const pending = execution.effects.find(effect => effect.action === action)?.pending
    if (pending?.kind !== 'tool') continue
    const value = registration(root, execution, pending as PendingCall)
    if (value.kind !== 'associated') continue
    const key = canonical([kind, value.binding])
    if (seen.has(key)) continue
    seen.add(key)
    captured.push(structuredClone({ kind, receipt, binding: value.binding }))
  }
  return captured
}
