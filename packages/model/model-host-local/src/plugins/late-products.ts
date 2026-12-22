// The deadline ends a generation call, not the job upstream, which goes on and is billed. The job is asked
// again after the call settled; what it finishes is kept in media, written on the dispatch, and delivered.
import type { TenantId } from '@omne-harness/legal-identity'
import {
  lateProductsOf,
  type AccountClosure,
  type DispatchId,
  type DispatchRecord,
  type ModelBlock,
  type ModelCallId,
  type ModelDelivery,
  type ModelOperationId,
} from '@omne-harness/model-contract'
import type {
  LateDispatchFact,
  ModelCommands,
  ModelSendBoundary,
  TransportFact,
} from '@omne-harness/model-contract/provider'
import { lookupSource } from './cost-lookups.ts'
import type { ResultPushRecord, RuntimeEvent } from './runtime.ts'

type Access = Readonly<{ principal: unknown; tenant: TenantId }>
type Follow = NonNullable<ModelSendBoundary<unknown>['follow']>
type RecordLateFact = ModelCommands<unknown>['recordLateFact']
type Origin = NonNullable<ResultPushRecord['origin']>

export type ProductsDelivery = Extract<ModelDelivery, { kind: 'products' }>

/** A running job is asked again after a tenth of the time since its call ended, so what it gives is at most
 *  that much late, and the number of questions grows with the logarithm of the wait. */
const WAIT_SHARE = 10

export type LateProductsInput = Readonly<{
  commands: Pick<ModelCommands<unknown>, 'dispatches'>
  follow?: Follow | undefined
  /** The last time of the cost schedule is also how long an unfinished job is followed. */
  limits: Readonly<{ costLookupAfterMs: readonly number[] }>
  clock: Readonly<{ now(): string }>
  report(event: RuntimeEvent): void
  operation(): ModelOperationId
}>

type Round = Readonly<{
  call: ModelCallId
  access: Access
  origin: Origin
  recordLateFact: RecordLateFact
  deliver(delivery: ProductsDelivery): Promise<AccountClosure | null>
  stopping: AbortSignal
}>

type Ended = Readonly<{
  products: readonly ModelBlock[]
  account: Extract<TransportFact, { kind: 'account' }> | null
  /** Media could not keep a product now: the job still has it, and is asked again. */
  unkept: boolean
}>

async function endOf(facts: AsyncIterable<TransportFact>): Promise<Ended> {
  const products: ModelBlock[] = []
  let account: Ended['account'] = null
  let unkept = false
  for await (const fact of facts) {
    if (fact.kind === 'block-seal') products.push(fact.block)
    else if (fact.kind === 'account') account = fact
    else if (fact.kind === 'ended' && fact.termination.kind === 'failed')
      unkept = /^(store-|product-store-absent$)/u.test(fact.termination.fault.diagnostic)
  }
  return { products, account, unkept }
}

export function createLateProducts(input: LateProductsInput) {
  const horizon = input.limits.costLookupAfterMs.at(-1) ?? 0
  const pending = (reason: string): number => {
    input.report({ kind: 'late-products-pending', reason })
    return 0
  }
  /** How long since the dispatch ended; a moment that was not kept counts as past the horizon. */
  function sinceEnd(record: DispatchRecord): number {
    const ended = Date.parse(record.instants?.ended ?? '')
    const since = Date.parse(input.clock.now()) - ended
    return Number.isFinite(since) ? Math.max(0, since) : horizon
  }
  async function write(
    round: Round,
    record: DispatchRecord,
    fact: LateDispatchFact,
  ): Promise<boolean> {
    const written = await round.recordLateFact({
      ...round.access,
      call: round.call,
      dispatch: record.dispatch,
      operation: input.operation(),
      source: lookupSource(record.request ?? ''),
      fact,
    })
    return 'ok' in written
  }
  const kept = (round: Round, record: DispatchRecord, products: readonly ModelBlock[]) =>
    write(round, record, { kind: 'products', event: 'job', products })

  async function ask(round: Round, record: DispatchRecord, follow: Follow): Promise<number | null> {
    const { access, call, origin, stopping } = round
    const answer = await follow(
      { ...access, call, dispatch: record.dispatch, consumer: origin.consumer },
      stopping,
    )
    if (stopping.aborted) return 0
    const ended = answer.kind === 'finished' ? await endOf(answer.facts) : null
    const since = sinceEnd(record)
    if ((ended === null || ended.unkept) && since < horizon) return Math.ceil(since / WAIT_SHARE)
    if (ended?.account && record.account === null)
      await write(round, record, { ...ended.account, event: 'late-job' })
    const products = ended === null || ended.unkept ? [] : ended.products
    if (!(await kept(round, record, products))) return pending('unrecorded')
    return products.length === 0 ? null : hand(round, record.dispatch, products)
  }

  async function hand(
    round: Round,
    dispatch: DispatchId,
    products: readonly ModelBlock[],
  ): Promise<number | null> {
    const { reference, consumer } = round.origin
    const key = { kind: 'products', reference, dispatch } as const
    const closure = await round.deliver({ kind: 'products', key, consumer, products })
    if (closure === null) return pending('undelivered')
    const records = await input.commands.dispatches({ ...round.access, call: round.call })
    const record = 'ok' in records ? records.ok.find(item => item.dispatch === dispatch) : undefined
    if (record === undefined) return pending('unread')
    const closed = await write(round, record, { kind: 'products-delivered', event: 'consumer' })
    return closed ? null : pending('unconfirmed')
  }

  /** One step for each dispatch whose job outlived its call; the wait until the next, or null when none is owed. */
  async function step(round: Round): Promise<number | null> {
    const records = await input.commands.dispatches({ ...round.access, call: round.call })
    if ('failure' in records) return 0
    let wait: number | null = null
    for (const record of records.ok) {
      const state = lateProductsOf(record)
      if (state !== 'following' && state !== 'undelivered') continue
      if (round.stopping.aborted) return 0
      if (state === 'following' && input.follow === undefined) continue
      const left =
        state === 'undelivered'
          ? await hand(round, record.dispatch, record.late?.products ?? [])
          : await ask(round, record, input.follow as Follow)
      if (left !== null) wait = wait === null ? left : Math.min(wait, left)
    }
    return wait
  }
  return { step }
}
