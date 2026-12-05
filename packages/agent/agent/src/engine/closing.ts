import type { LoopClosing } from '@omne-harness/agent-contract'
import { cancelInterrupt, withdrawalInterrupt } from '../call-interrupts.ts'
import type { Standing } from './call-life.ts'

/** The two closing dispositions differ only in what a cancel tells each call still out and whether it waits for its result. */
export type ClosingWay = Readonly<{
  recordsCause: boolean
  awaitsOutcome: boolean
  interrupt: typeof cancelInterrupt
}>

export const CLOSING: Readonly<Record<LoopClosing, ClosingWay>> = {
  custody: { recordsCause: false, awaitsOutcome: false, interrupt: cancelInterrupt },
  withdraw: { recordsCause: true, awaitsOutcome: true, interrupt: withdrawalInterrupt },
}

export const through = (
  way: ClosingWay,
  standing: Extract<Standing, { kind: 'arrived' | 'placeholder' | 'held' }>,
): boolean =>
  !way.awaitsOutcome ||
  standing.kind === 'arrived' ||
  (standing.kind === 'placeholder' && standing.result !== null)
