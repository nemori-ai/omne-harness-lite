import type { GoalCaller } from '@omne-harness/goal-contract'
import { refused, UNAVAILABLE, type Answer } from './answers.ts'
import { ask, type GoalAction, type GoalAuthority } from './ports.ts'

export type Barred = Exclude<Answer<never>, { kind: 'done' }>

/** The one entrance of an operation: what the authority bars it with, or null when it lets it through. */
export async function barredFrom(
  authority: GoalAuthority,
  caller: GoalCaller,
  session: string,
  action: GoalAction,
): Promise<Barred | null> {
  const answer = await ask(authority, caller, session, action)
  if (answer === 'unavailable') return UNAVAILABLE
  return answer === 'denied' ? refused({ kind: 'denied' }) : null
}
