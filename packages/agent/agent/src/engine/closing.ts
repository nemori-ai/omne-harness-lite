import type { LoopClosing } from '@omne-harness/agent-contract'
import { cancelInterrupt, withdrawalInterrupt } from '../call-interrupts.ts'
import type { Standing } from './call-life.ts'

type Out = Extract<Standing, { kind: 'arrived' | 'placeholder' | 'held' }>

/** The two closing dispositions differ only in what a cancel tells each call still out and when that call is through. */
export type ClosingWay = Readonly<{
  /** The call is recorded as stopped before its control is sent (AG-54). */
  recordsCause: boolean
  interrupt: typeof cancelInterrupt
  through: (standing: Out) => boolean
}>

export const CLOSING: Readonly<Record<LoopClosing, ClosingWay>> = {
  custody: { recordsCause: false, interrupt: cancelInterrupt, through: () => true },
  withdraw: {
    recordsCause: true,
    interrupt: withdrawalInterrupt,
    through: standing =>
      standing.kind === 'arrived' || (standing.kind === 'placeholder' && standing.result !== null),
  },
}
