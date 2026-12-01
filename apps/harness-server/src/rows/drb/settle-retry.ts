import type { Actor } from '@omne-harness/drb-contract'
import type { ScheduleProgram } from '@omne-harness/schedule-contract'
import { sweepFeature, tenantSweep, type SweepReads } from './sweep.ts'

export const DRB_SETTLE = 'drb.settle'
const SYSTEM: Actor = { kind: 'system', component: DRB_SETTLE }

/** Each tenant's settles not finished are asked again; one a kind still cannot finish stays a standing item, not a failed run. */
export function settleRetryProgram(reads: SweepReads): ScheduleProgram {
  return tenantSweep(DRB_SETTLE, reads, async (services, asker) => {
    const answer = await services.close.retry(asker, SYSTEM)
    return answer.kind === 'done' ? null : answer.kind
  })
}

export const DRB_SETTLE_FEATURE = sweepFeature({
  name: DRB_SETTLE,
  title: 'DRB 收尾重试',
  description:
    '每五分钟把 DRB 释放、删除、睡与醒时没收完的收尾再做一遍：那一种资源收完了，这一件就清掉，「收尾没收完」的事项跟着了结；还没收完的留着，写明这一次的原因。',
  policy: 'drb-settle-1',
})
