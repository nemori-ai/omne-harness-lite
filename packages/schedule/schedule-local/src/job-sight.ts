import type { ScheduleReadAuthorizer } from '@omne-harness/schedule'
import type {
  ScheduleCallContext,
  ScheduleDomainError,
  ScheduleJobDetail,
  ScheduleOwner,
  ScheduleQueries,
} from '@omne-harness/schedule-contract'
import { domainError, equal } from './storage/encoding.ts'

export type SightPorts = Readonly<{
  owner: ScheduleOwner
  queries: Pick<ScheduleQueries, 'get'>
  authorizer: ScheduleReadAuthorizer
}>

/** Not seen: it is not there or may not be seen, which are told apart to no one; or a failure keeps either from being told. */
export type NotSeen =
  | Readonly<{ kind: 'unseen' }>
  | Readonly<{ kind: 'untold'; error: ScheduleDomainError }>
export type Sight = Readonly<{ kind: 'seen' }> | NotSeen

const SEEN = { kind: 'seen' } as const
const UNSEEN = { kind: 'unseen' } as const
const SAYS_UNSEEN: readonly ScheduleDomainError['code'][] = [
  'unauthenticated',
  'forbidden',
  'not_found',
]
const notSeenFor = (error: ScheduleDomainError): NotSeen =>
  SAYS_UNSEEN.includes(error.code) ? UNSEEN : { kind: 'untold', error }

/** Whether a caller sees the Jobs of an owner: a Job of a schedule by whether it sees the schedule, one of none by whether it reads for the owner. */
export function createJobSight({ owner, queries, authorizer }: SightPorts) {
  const ofOwner = async (ctx: ScheduleCallContext): Promise<Sight> => {
    const access = await Promise.resolve()
      .then(() => authorizer.observe({ context: ctx, action: 'executions' }))
      .catch(() => ({ kind: 'changed' }) as const)
    switch (access.kind) {
      case 'ok':
        return equal(access.value.owner, owner) ? SEEN : UNSEEN
      case 'absent':
        return UNSEEN
      case 'changed':
        return {
          kind: 'untold',
          error: {
            ...domainError('authority_unavailable', ctx.requestId, 'who may read is not known'),
            retryable: true,
          },
        }
      case 'unavailable':
        return notSeenFor(access.error)
    }
  }
  return {
    ofOwner,
    async ofJob(ctx: ScheduleCallContext, detail: ScheduleJobDetail): Promise<Sight> {
      if (detail.scheduleId === null) return ofOwner(ctx)
      const found = await queries.get(ctx, { scheduleId: detail.scheduleId })
      return found.kind === 'ok' ? SEEN : notSeenFor(found.error)
    },
  }
}
