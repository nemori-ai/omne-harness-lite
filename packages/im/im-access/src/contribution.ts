import {
  createChangeObservation,
  type AccessContribution,
  type AnswerOf,
} from '@omne-harness/access-cordis-contract'
import type { Exchange, ImOutcome } from '@omne-harness/im-contract'
import { imProtocol } from '@omne-harness/im-protocol'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { findsWhom, readsBriefs, removesBrief, writesBrief } from './briefs.ts'
import { readsServices } from './looks.ts'
import {
  IM_CHANGES,
  type AccountMaking,
  type ImEntrance,
  type ImFace,
  type ImFeed,
  type ShowingPlace,
} from './ports.ts'
import { accountOf, exchangeOf, messagesOf } from './view.ts'

export type ImContributionInput = Readonly<{
  im: () => ImFace | undefined
  entrance: ImEntrance
  making: AccountMaking
  showing: ShowingPlace
  changes: () => ImFeed | undefined
}>

type ImProtocol = typeof imProtocol
type Answer<K extends keyof ImProtocol['operations']> = AnswerOf<ImProtocol['operations'][K]>
type Login = Parameters<ImEntrance['admit']>[0]
type Admitted = Readonly<{ tenant: string; subject: unknown; im: ImFace }>

const DENIED = Object.freeze({ outcome: 'denied' as const })
const UNAVAILABLE = Object.freeze({ outcome: 'basis-unavailable' as const })
const UNKNOWN = Object.freeze({ outcome: 'unknown' as const })
const NOT_FOUND = Object.freeze({ outcome: 'not-found' as const, body: {} })
const PAGE = 50

const textOf = (tenant: TenantId): string | undefined => {
  const encoded = tenantCodec.encode(tenant)
  return encoded.ok ? encoded.value : undefined
}

/** Every operation reads who asks, then the register as it is at that moment. */
export function createImContribution(input: ImContributionInput): AccessContribution<ImProtocol> {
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
    const im = input.im()
    if (entry.kind !== 'admitted' || text === undefined || im === undefined) return UNAVAILABLE
    return { tenant: text, subject: entry.subject, im }
  }

  async function moved(
    login: Login,
    tenant: TenantId,
    move: (admitted: Admitted) => Promise<ImOutcome<Exchange>>,
  ): Promise<Answer<'take-over'>> {
    const admitted = await admit(login, tenant)
    if ('outcome' in admitted) return admitted
    const outcome = await move(admitted).catch(() => null)
    if (outcome === null) return UNKNOWN
    if (outcome.kind === 'done')
      return { outcome: 'succeeded', body: { exchange: exchangeOf(outcome.value) } }
    if (outcome.kind === 'unavailable') return UNAVAILABLE
    const { reason } = outcome
    if (reason.kind === 'no-such-exchange') return NOT_FOUND
    if (reason.kind !== 'barred') return UNAVAILABLE
    return reason.why === 'no-brief' || reason.why === 'cause-stands'
      ? { outcome: 'conflict', body: { reason: reason.why } }
      : UNAVAILABLE
  }

  return {
    protocol: imProtocol,
    operations: {
      async 'read-accounts'(call, { tenant }): Promise<Answer<'read-accounts'>> {
        const admitted = await admit(call.principal, tenant)
        if ('outcome' in admitted) return admitted
        const { accounts } = admitted.im
        const read = await accounts.list(admitted.tenant).catch(() => null)
        if (read?.kind !== 'read') return UNAVAILABLE
        const platforms = accounts
          .platforms(admitted.tenant)
          .map(({ platform, form, hearsUnaddressed }) => ({
            platform,
            ...form,
            ...(hearsUnaddressed ? {} : { deaf: true }),
          }))
        return { outcome: 'succeeded', body: { accounts: read.value.map(accountOf), platforms } }
      },
      async 'connect-platform'(
        call,
        { tenant, platform, operation },
      ): Promise<Answer<'connect-platform'>> {
        const admitted = await admit(call.principal, tenant)
        if ('outcome' in admitted) return admitted
        const { accounts } = admitted.im
        if (!accounts.platforms(admitted.tenant).some(each => each.platform === platform))
          return NOT_FOUND
        const { subject } = admitted
        const made = await input.making
          .make({ tenant, subject, platform, operation })
          .catch(() => ({ kind: 'unknown' }) as const)
        if (made.kind === 'made') return { outcome: 'succeeded', body: { account: made.account } }
        if (made.kind === 'denied') return DENIED
        return made.kind === 'unknown' ? UNKNOWN : UNAVAILABLE
      },
      async 'list-exchanges'(call, { tenant, before }): Promise<Answer<'list-exchanges'>> {
        const admitted = await admit(call.principal, tenant)
        if ('outcome' in admitted) return admitted
        const page = await admitted.im.exchanges
          .page(admitted.tenant, before, PAGE)
          .catch(() => null)
        if (page?.kind !== 'done') return UNAVAILABLE
        return {
          outcome: 'succeeded',
          body: { exchanges: page.value.exchanges.map(exchangeOf), before: page.value.before },
        }
      },
      async 'read-exchange'(call, { tenant, exchange, before }): Promise<Answer<'read-exchange'>> {
        const admitted = await admit(call.principal, tenant)
        if ('outcome' in admitted) return admitted
        const back = await admitted.im.exchanges
          .read(admitted.tenant, exchange, { before, limit: PAGE, by: null })
          .catch(() => null)
        if (back?.kind === 'refused' && back.reason.kind === 'no-such-exchange') return NOT_FOUND
        if (back?.kind !== 'done' || back.value.history.kind !== 'read') return UNAVAILABLE
        return {
          outcome: 'succeeded',
          body: { messages: messagesOf(back.value), before: back.value.history.more },
        }
      },
      'take-over': (call, { tenant, exchange }) =>
        moved(call.principal, tenant, ({ im, tenant: text }) =>
          im.exchanges.takeOver(text, exchange),
        ),
      'hand-back': (call, { tenant, exchange }) =>
        moved(call.principal, tenant, ({ im, tenant: text }) =>
          im.exchanges.handBack(text, exchange),
        ),
      async 'read-briefs'(call, { tenant }): Promise<Answer<'read-briefs'>> {
        const admitted = await admit(call.principal, tenant)
        return 'outcome' in admitted
          ? admitted
          : readsBriefs(admitted, () => input.showing.goesTo(tenant))
      },
      async 'write-brief'(call, asked): Promise<Answer<'write-brief'>> {
        const admitted = await admit(call.principal, asked.tenant)
        if ('outcome' in admitted) return admitted
        return writesBrief({ ...admitted, showing: input.showing }, asked).catch(() => UNKNOWN)
      },
      async 'remove-brief'(call, asked): Promise<Answer<'remove-brief'>> {
        const admitted = await admit(call.principal, asked.tenant)
        return 'outcome' in admitted ? admitted : removesBrief(admitted, asked).catch(() => UNKNOWN)
      },
      async 'read-services'(call, { tenant }): Promise<Answer<'read-services'>> {
        const admitted = await admit(call.principal, tenant)
        return 'outcome' in admitted ? admitted : readsServices(admitted)
      },
      async 'find-whom'(call, { tenant, name }): Promise<Answer<'find-whom'>> {
        const admitted = await admit(call.principal, tenant)
        return 'outcome' in admitted ? admitted : findsWhom(admitted, name)
      },
    },
    observations: {
      'observe-im': createChangeObservation<ImProtocol['observations']['observe-im']>({
        admits: async (login, { tenant }) => (await entryOf(login, tenant)).kind,
        subscribe(open, listener) {
          const tenant = textOf(open.tenant)
          return tenant === undefined
            ? undefined
            : input.changes()?.subscribe(tenant, IM_CHANGES, listener)
        },
        frame: Object.freeze({ kind: 'changed' }),
      }),
    },
  }
}
