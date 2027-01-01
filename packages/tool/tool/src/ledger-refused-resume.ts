import type { DurableEvidence, ResponseRecord, ToolState } from '@omne-harness/tool-contract'
import { succeed } from '@omne-harness/operation-result'
import { invalid } from './boundary.ts'
import { backgroundTiming, currentWait } from './ledger-background.ts'
import { endedBy, endedControls, standingEnd } from './ledger-control-ends.ts'
import { recall, reply, type Mint, type Snapshot } from './ledger-decider.ts'
import type { PreparedSynthetic, SyntheticDecision } from './ledger-result-preparation.ts'
import { gate, stateOf, withReceipt, wrongPhase, type WriteCommand } from './ledger-start.ts'
import type { CallRecord } from './ledger-store.ts'
import { committedAt, endAtCheckpoint } from './ledger-suspended-end.ts'

/** `exclusion` proves the recorded start of the segment was not and will not be taken; none was recorded when it is null. */
export type ResumeRefusal = Readonly<{ reason: string; exclusion: DurableEvidence | null }>

const UNUSED = 'The answer it waited for had arrived, but it was not used. '

function wordsOf(reason: string, { response }: ResponseRecord): string {
  const isAnswered = response.kind !== 'decision' || response.value.kind !== 'no-answer'
  return `This call did not go on after its wait: ${reason}. Nobody turned it down or stopped it. ${isAnswered ? UNUSED : ''}What ran before the wait may have had effects; nothing ran after it. Make the call again if it is still needed.`
}

/** A segment refused for good after its decision was accepted: the call ends here, and a stop it had already taken ends it by name. */
export function refusedResumeWrites(
  snapshot: Snapshot,
  call: CallRecord,
  command: WriteCommand,
  { reason, exclusion }: ResumeRefusal,
  prepared: PreparedSynthetic | null,
  mint: Mint,
): SyntheticDecision<ToolState> {
  const { state, start } = call
  const checkpoint =
    state.phase === 'suspended'
      ? state.checkpoint
      : start?.kind === 'resume'
        ? start.checkpoint
        : null
  if (checkpoint === null) return reply(invalid('call', 'no-resume'))
  const wait = currentWait(snapshot)?.record
  if (wait?.phase !== 'responding') return reply(invalid('wait', 'no-accepted-decision'))
  const committed = committedAt(snapshot, checkpoint)
  if ('failure' in committed) return reply(committed)
  const evidence = exclusion ?? committed.ok.exclusion
  const standing = standingEnd(state.controls)
  const end =
    standing === undefined
      ? {
          terminal: {
            kind: 'interrupted',
            cause: { kind: 'resume-rejected', exclusion: evidence },
          } as const,
          closedResult: wordsOf(reason, wait.response),
        }
      : { terminal: endedBy(standing), closedResult: committed.ok.closedResult }
  return endAtCheckpoint(
    snapshot,
    call,
    command,
    committed.ok,
    {
      ...end,
      controls: endedControls(state.controls, evidence),
      timing: backgroundTiming(state.timing, undefined, 'withdrawn'),
      closedBy: null,
    },
    prepared,
    mint,
  )
}

export type RefusedResumeCommand = WriteCommand & Readonly<{ reason: string }>

/** Refuses the segment before its start was recorded: no permit was ever asked for it, so nothing is left to exclude. */
export function decideRefusedResume(
  snapshot: Snapshot,
  command: RefusedResumeCommand,
  prepared: PreparedSynthetic | null,
  mint: Mint,
): SyntheticDecision<ToolState> {
  const known = recall(snapshot, command.operation, command.inputDigest, 'refused-resume')
  if ('failure' in known) return reply(known)
  if (known.ok !== undefined) return reply(succeed(stateOf(known.ok.receipt)))
  const gated = gate(snapshot, command)
  if ('failure' in gated) return reply(gated)
  if (gated.ok.state.phase !== 'suspended') return reply(wrongPhase(gated.ok.state.phase))
  const refusal = { reason: command.reason, exclusion: null }
  const ended = refusedResumeWrites(snapshot, gated.ok, command, refusal, prepared, mint)
  return withReceipt(ended, command, 'refused-resume', mint)
}
