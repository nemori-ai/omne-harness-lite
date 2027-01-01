import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { FixedToolRequest, ToolFailure } from '@omne-harness/tool-contract'
import type { StartVerdict, ToolStartGuard } from './ledger-guards.ts'

type Refused = Extract<StartVerdict, { kind: 'refused' }>
type Asking<P> = Omit<Parameters<ToolStartGuard<P>['qualifyStart']>[0], 'request'>

const IN_THE_WAY: Readonly<Record<NonNullable<Refused['of']> | 'unsaid', string>> = {
  target:
    'while it waited, its tool changed to another version or stopped being offered here as it was',
  principal: 'while it waited, the one who made it lost the right to do so',
  unsaid: 'it is not permitted any more',
}

const WORDS: Readonly<Record<'start' | 'resume', (refused: Refused) => string>> = {
  start: ({ reason }) => `the start is not permitted now: ${reason}`,
  // The call was permitted to start once: what stands in its way came while it waited.
  resume: ({ reason, of }) => `${IN_THE_WAY[of ?? 'unsaid']} (${reason})`,
}

const unanswered = (diagnostic: string): Outcome<never, ToolFailure> =>
  fail({ kind: 'unavailable', dependency: 'start-guard', diagnostic })

/** Whether a run of the call may start now; a refusal is worded by which run it is. */
export function startQualifier<P>(guard: ToolStartGuard<P>) {
  return async (
    { principal, tenant, call }: Asking<P>,
    request: FixedToolRequest,
    run: keyof typeof WORDS,
  ): Promise<Outcome<void, ToolFailure>> => {
    let verdict: StartVerdict
    try {
      verdict = await guard.qualifyStart({ principal, tenant, call, request })
    } catch {
      return unanswered('start-guard threw an exception; its message is not reported')
    }
    if (verdict.kind === 'allowed') return succeed(undefined)
    if (verdict.kind === 'unavailable') return unanswered(verdict.diagnostic)
    const { adoption } = request.availability.definition
    return fail({ kind: 'unsupported', adoption, reason: WORDS[run](verdict) })
  }
}
