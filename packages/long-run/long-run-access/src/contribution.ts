import {
  createChangeObservation,
  type AccessContribution,
  type AnswerOf,
} from '@omne-harness/access-cordis-contract'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { LongRunCaller, LongRunOutcome, LongRunRefusal } from '@omne-harness/long-run-contract'
import { longRunProtocol } from '@omne-harness/long-run-protocol'
import type { LongRunEntrance, LongRunFace, LongRunFeed } from './ports.ts'
import { lineOf, saidOf } from './view.ts'

export type LongRunContributionInput = Readonly<{
  longRuns: () => LongRunFace | undefined
  entrance: LongRunEntrance
  changes: () => LongRunFeed | undefined
}>

type LongRunProtocol = typeof longRunProtocol
type Answer<K extends keyof LongRunProtocol['operations']> = AnswerOf<
  LongRunProtocol['operations'][K]
>
type Login = Parameters<LongRunEntrance['admit']>[0]
type Admitted = Readonly<{ caller: LongRunCaller; longRuns: LongRunFace }>

const DENIED = Object.freeze({ outcome: 'denied' as const })
const UNAVAILABLE = Object.freeze({ outcome: 'basis-unavailable' as const })
const UNKNOWN = Object.freeze({ outcome: 'unknown' as const })

const textOf = (tenant: TenantId): string | undefined => {
  const encoded = tenantCodec.encode(tenant)
  return encoded.ok ? encoded.value : undefined
}
/** A refusal every operation can meet; any other one is no basis, not a made-up answer. */
const barOf = ({ kind }: LongRunRefusal) => (kind === 'denied' ? DENIED : UNAVAILABLE)

/** Every operation reads who asks, then the book. Opening leaves no trace here: it is the same book however often it is opened. */
export function createLongRunContribution(
  input: LongRunContributionInput,
): AccessContribution<LongRunProtocol> {
  const entryOf = (login: Login, tenant: TenantId) =>
    Promise.resolve()
      .then(() => input.entrance.admit(login, tenant))
      .catch(() => ({ kind: 'basis-unavailable' as const }))

  async function admit(
    login: Login,
    tenant: TenantId,
  ): Promise<Admitted | typeof DENIED | typeof UNAVAILABLE> {
    const entry = await entryOf(login, tenant)
    if (entry.kind === 'denied') return DENIED
    const text = textOf(tenant)
    const longRuns = input.longRuns()
    if (entry.kind !== 'admitted' || text === undefined || longRuns === undefined)
      return UNAVAILABLE
    return { caller: { tenant: text, subject: entry.subject }, longRuns }
  }

  const answered = <T>(
    ask: () => Promise<LongRunOutcome<T>>,
    failed: 'basis-unavailable' | 'unknown',
  ): Promise<LongRunOutcome<T>> =>
    Promise.resolve()
      .then(ask)
      .catch(() => ({ kind: failed }))

  return {
    protocol: longRunProtocol,
    operations: {
      async 'read-line'(call, { tenant, session }): Promise<Answer<'read-line'>> {
        const admitted = await admit(call.principal, tenant)
        if ('outcome' in admitted) return admitted
        const { caller, longRuns } = admitted
        const page = await answered(() => longRuns.page(caller, session), 'basis-unavailable')
        if (page.kind === 'refused')
          return page.reason.kind === 'not-open'
            ? { outcome: 'succeeded', body: { line: null } }
            : barOf(page.reason)
        if (page.kind !== 'done') return UNAVAILABLE
        return { outcome: 'succeeded', body: { line: lineOf(page.value) } }
      },
      async 'list-said'(call, { tenant, session, before }): Promise<Answer<'list-said'>> {
        const admitted = await admit(call.principal, tenant)
        if ('outcome' in admitted) return admitted
        const { caller, longRuns } = admitted
        const page = await answered(
          () => longRuns.said(caller, { session, before }),
          'basis-unavailable',
        )
        if (page.kind === 'refused')
          return page.reason.kind === 'not-open'
            ? { outcome: 'not-found', body: {} }
            : barOf(page.reason)
        if (page.kind !== 'done') return UNAVAILABLE
        return {
          outcome: 'succeeded',
          body: { said: saidOf(page.value), before: page.value.before },
        }
      },
      async 'open-line'(call, { tenant, session, operation }): Promise<Answer<'open-line'>> {
        const admitted = await admit(call.principal, tenant)
        if ('outcome' in admitted) return admitted
        const { caller, longRuns } = admitted
        const opened = await answered(
          () =>
            longRuns.open(caller, {
              session,
              operation: `person/${operation}`,
              call: null,
              asks: [],
            }),
          'unknown',
        )
        if (opened.kind === 'refused') {
          const { kind } = opened.reason
          return kind === 'archived' || kind === 'not-a-conversation'
            ? { outcome: 'conflict', body: { reason: kind } }
            : barOf(opened.reason)
        }
        if (opened.kind === 'unknown') return UNKNOWN
        if (opened.kind !== 'done') return UNAVAILABLE
        return { outcome: 'succeeded', body: { handoffs: opened.value.lifted ?? 'unknown' } }
      },
    },
    observations: {
      'observe-line': createChangeObservation<LongRunProtocol['observations']['observe-line']>({
        admits: async (login, { tenant }) => (await entryOf(login, tenant)).kind,
        subscribe(open, listener) {
          const tenant = textOf(open.tenant)
          return tenant === undefined
            ? undefined
            : input.changes()?.subscribe(tenant, open.session, listener)
        },
        frame: Object.freeze({ kind: 'changed' }),
      }),
    },
  }
}
