import type { ActionId, LoopRecordEntry, LoopSlot, PendingCall } from '@omne-harness/agent-contract'
import type { CallBinding } from '@omne-harness/session-contract'
import type { CommonRoot } from './root.ts'
import type { LoopExecution } from './journal.ts'
import { registration } from './call-registration.ts'
import { canonical } from './canonical.ts'

/** A Tool call the record settled for Session's control: handed to the background, or its result received. */
export type CallSettlement = Readonly<{
  kind: 'background' | 'result'
  revision: number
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

// The action this entry settles: handed to the background, or its result received.
function settledBy(entries: readonly LoopRecordEntry[], entry: LoopRecordEntry): Settled | null {
  if (entry.kind === 'slot') {
    const kind = SLOT_SETTLES[entry.slot.kind]
    return kind === undefined ? null : [kind, entry.action]
  }
  const background = entry.kind === 'custody' && entry.why === 'background'
  if (!background && !(entry.kind === 'fed' && entry.answer.kind === 'received')) return null
  const action = (background ? entry.action : null) ?? toolActionOf(entries, entry.call)
  return action === null ? null : [background ? 'background' : 'result', action]
}

/** The settlements the loop record holds through a revision: each once per kind and binding, at the revision of the commit that brought it. */
export function callSettlements(
  root: CommonRoot,
  execution: LoopExecution,
  through: number,
): readonly CallSettlement[] {
  const { entries, revisions } = execution.loop
  const seen = new Set<string>()
  const settlements: CallSettlement[] = []
  entries.forEach((entry, index) => {
    const revision = revisions[index]!
    const settled = revision <= through ? settledBy(entries, entry) : null
    if (settled === null) return
    const [kind, action] = settled
    const pending = execution.effects.find(effect => effect.action === action)?.pending
    if (pending?.kind !== 'tool') return
    const value = registration(root, execution, pending as PendingCall)
    if (value.kind !== 'associated') return
    const key = canonical([kind, value.binding])
    if (seen.has(key)) return
    seen.add(key)
    settlements.push({ kind, revision, binding: value.binding })
  })
  return settlements
}
