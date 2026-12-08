import type { LoopClosing } from '@omne-harness/agent-contract'
import { cancelInterrupt, withdrawalInterrupt } from '../call-interrupts.ts'
import type { Stance, Standing } from './call-life.ts'

/** The two closing dispositions differ only in what a cancel tells each call still out and how its end stands toward it. */
export type ClosingWay = Readonly<{
  recordsCause: boolean
  stance: Extract<Stance, 'closing' | 'withdrawing'>
  interrupt: typeof cancelInterrupt
}>

export const CLOSING: Readonly<Record<LoopClosing, ClosingWay>> = {
  custody: { recordsCause: false, stance: 'closing', interrupt: cancelInterrupt },
  withdraw: { recordsCause: true, stance: 'withdrawing', interrupt: withdrawalInterrupt },
}

export const through = (
  way: ClosingWay,
  standing: Extract<Standing, { kind: 'arrived' | 'placeholder' | 'held' }>,
): boolean =>
  way.stance === 'closing' ||
  standing.kind === 'arrived' ||
  (standing.kind === 'placeholder' && standing.result !== null)
