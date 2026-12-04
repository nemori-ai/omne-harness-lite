// What a followed job needs: where its queue is, how to speak to it, what its result is taken for, and how it is accounted.
import type { Supplier } from '@omne-harness/model-contract'
import type { CallAccountReport, SentFact } from '@omne-harness/model-contract/provider'
import { plainDecimal } from './chat-completions/decimal.ts'
import type { CheckedConfig, RouteAccounting } from './config.ts'
import { unreportedCost } from './cost-lookup.ts'
import { isBindingOf, type GenerationUsage } from './family.ts'
import type { JobRoute } from './job-follow.ts'

const ACCOUNT_EVENT = 'usage'
const BILLED = 'billable'
const BODY_BYTES = 1_048_576
const DEFAULT_TIMEOUT_MS = 30_000

export type JobRouteOutcome = Readonly<{ route: JobRoute }> | Readonly<{ refused: string }>

/** The account of a followed job: the units its result billed, in the unit its record names, and a cost nothing looks up. */
function accountOf(
  accounting: RouteAccounting,
  usage: GenerationUsage | undefined,
  units: string | null,
): readonly SentFact[] {
  const lexeme = units === null ? null : plainDecimal(units)
  const items: CallAccountReport['usage'] =
    usage === undefined
      ? []
      : [
          lexeme === null
            ? { name: BILLED, state: 'unknown', unit: usage.unit }
            : { name: BILLED, state: 'known', lexeme, unit: usage.unit },
        ]
  const report: CallAccountReport = {
    usage: items,
    cost: unreportedCost(accounting),
    trimmed: { state: 'unknown', unit: usage?.unit ?? BILLED },
    place: accounting.place,
    duration: { state: 'unknown' },
    revision: '1',
  }
  return [{ kind: 'account', event: ACCOUNT_EVENT, value: report }]
}

/** The route a job is followed on: the queue its supplier is served at, with the credential at hand. */
export async function jobRouteOf(
  config: CheckedConfig,
  supplier: Supplier,
  signal: AbortSignal,
): Promise<JobRouteOutcome> {
  const provider = config.routes.get(supplier.provider)
  const queue = provider?.endpoints.get('queue')
  if (provider === undefined || queue === undefined) return { refused: 'queue-endpoint-absent' }
  const secret =
    provider.auth === null ? undefined : config.credential.read()?.get(provider.auth.item)
  if (secret === undefined) return { refused: 'credential-missing' }
  const { maxProductBytes, connectTimeoutMs } = config.limits
  if (maxProductBytes === undefined) return { refused: 'limits.generation' }
  const acquired = await config.families.acquire(supplier, signal)
  if (!('ok' in acquired)) return { refused: 'family-unavailable' }
  const binding = acquired.ok
  await binding.release()
  if (!isBindingOf(binding, 'generation')) return { refused: 'not-a-generation-model' }
  const { output, usage } = binding
  return {
    route: {
      submission: queue.url,
      authorization: `${provider.auth?.kind === 'key' ? 'Key' : 'Bearer'} ${secret}`,
      productHosts: provider.productHosts,
      output,
      unitsHeader: usage?.header ?? null,
      timeoutMs: connectTimeoutMs ?? DEFAULT_TIMEOUT_MS,
      maxBodyBytes: BODY_BYTES,
      maxProductBytes,
      account: units => accountOf(provider.accounting, usage, units),
    },
  }
}
