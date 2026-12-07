import type { Actor } from '@omne-harness/drb-contract'
import type { ScheduleProgram } from '@omne-harness/schedule-contract'
import { sweepFeature, tenantSweep, type SweepReads } from './sweep.ts'

export const DRB_IDLE_CHECK = 'drb.idle-check'
const SYSTEM: Actor = { kind: 'system', component: DRB_IDLE_CHECK }

/** Each tenant takes one step of the idle table; a DRB it could not read is named and left for the next pass. */
export function idleCheckProgram(reads: SweepReads): ScheduleProgram {
  return tenantSweep(DRB_IDLE_CHECK, reads, async (services, asker) => {
    const answer = await services.close.idle(asker, SYSTEM)
    if (answer.kind !== 'done') return answer.kind
    const left = answer.value.unread.map(({ drb, reason }) => `${drb} (${reason})`)
    return left.length === 0 ? null : `left as they were ${left.join(', ')}`
  })
}

export const DRB_IDLE_FEATURE = sweepFeature({
  name: DRB_IDLE_CHECK,
  title: 'DRB 闲置检查',
  description:
    '每五分钟看一遍闲置后睡的 DRB：用它的会话都闲满策略写的分钟数，或没有会话用它、最后一条经手（睡与醒不算）过了这么久，就让它睡下；睡着的再被用到时醒来。也对一遍哪些会话在用哪份 DRB，经手里漏记的补上。',
  policy: 'drb-idle-1',
})
