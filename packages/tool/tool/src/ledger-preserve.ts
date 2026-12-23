import type { ContentBlock } from '@omne-harness/content-block'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import type { ToolFailure, ToolState } from '@omne-harness/tool-contract'
import type { ToolFinalEnvelope } from '@omne-harness/tool-contract/provider'
import type { Snapshot } from './ledger-decider.ts'
import { rejectedFinal, rejectedReason, type FailureText } from './ledger-kept-facts.ts'
import { activateResultDecision } from './ledger-result-activation.ts'
import type { PreparedBody } from './ledger-result-material.ts'
import { checkSettlement, decidePreserveResult, type PreserveCommand } from './ledger-settlement.ts'
import type { Decide } from './ledger-transactions.ts'

type Clock = Parameters<typeof activateResultDecision>[1]

/** The commit that settles a call with the final it holds. When the store rejects that result for good, the call settles as failed on its result. */
export async function settleWithFinal<B extends ContentBlock>(
  command: PreserveCommand,
  held: Readonly<{ final: ToolFinalEnvelope<B>; body: PreparedBody | null }>,
  ports: Readonly<{
    clock: Clock
    graceMs: number
    text: FailureText<B>
    qualify(): Promise<Outcome<unknown, ToolFailure>>
    transact(decide: Decide<ToolState>): Promise<Outcome<ToolState, ToolFailure>>
  }>,
): Promise<Outcome<ToolState, ToolFailure>> {
  const { clock, graceMs, qualify, text } = ports
  const settle = (final: ToolFinalEnvelope<B>, body: PreparedBody | null) =>
    ports.transact(async (snapshot: Snapshot, mint) => {
      const current = checkSettlement(snapshot, command)
      if ('failure' in current) return { kind: 'reply', outcome: current }
      if (current.ok.kind === 'recalled')
        return { kind: 'reply', outcome: succeed(current.ok.state) }
      return activateResultDecision({ value: final.result, body }, clock, async (value, at) => {
        const qualified = await qualify()
        if ('failure' in qualified) return { kind: 'reply', outcome: qualified }
        const clocked = { settledAt: at, graceMs }
        return decidePreserveResult(snapshot, command, final, value, clocked, mint, held.final)
      })
    })
  const settled = await settle(held.final, held.body)
  const reason = 'failure' in settled ? rejectedReason(settled.failure) : null
  if (reason === null) return settled
  const kept = rejectedFinal(held.final.effect, reason, text)
  return 'failure' in kept ? kept : settle(kept.ok, null)
}
