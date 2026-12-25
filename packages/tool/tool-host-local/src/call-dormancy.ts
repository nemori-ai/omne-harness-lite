import type { ToolRecovery } from '@omne-harness/tool-contract/provider'

export type CallWork = Pick<ToolRecovery, 'state' | 'waits' | 'tasks'>

const LIVE_WAIT: ReadonlySet<string> = new Set(['opening', 'open', 'responding'])

type Owed = Pick<ToolRecovery, 'tasks'>

export const owesTelling = ({ tasks }: Owed): boolean =>
  tasks.some(({ kind }) => kind === 'file-changes')

/** What was changed is told from the ledger, by the host itself: for that no call is kept. */
export const hasPendingTask = ({ tasks }: Owed): boolean =>
  tasks.some(({ state, kind }) => state === 'pending' && kind !== 'file-changes')

export function owesWork(work: CallWork): boolean {
  return (
    hasPendingTask(work) ||
    (work.state.phase === 'suspended' && work.waits.some(wait => LIVE_WAIT.has(wait.phase)))
  )
}

export function waitsForPerson(work: CallWork): boolean {
  const { state, waits } = work
  if (state.phase !== 'suspended' || state.wait.kind !== 'ask') return false
  const asked = state.wait.wait
  return (
    !hasPendingTask(work) && waits.some(wait => wait.phase === 'open' && wait.intent.wait === asked)
  )
}
