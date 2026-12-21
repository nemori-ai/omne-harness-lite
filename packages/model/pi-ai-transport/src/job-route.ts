// What a followed job needs: where its queue is, how to speak to it, what its result is taken for, and how it is accounted.
import type { Supplier } from '@omne-harness/model-contract'
import type { CallAccountReport, SentFact } from '@omne-harness/model-contract/provider'
import { plainDecimal } from './chat-completions/decimal.ts'
import type { CheckedConfig, RouteAccounting } from './config.ts'
import { unreportedCost } from './cost-lookup.ts'
import { isBindingOf, type GenerationUsage } from './family.ts'
import type { JobRoute, ListedPrice } from './job-follow.ts'

const ACCOUNT_EVENT = 'usage'
const BILLED = 'billable'
const BODY_BYTES = 1_048_576
const DEFAULT_TIMEOUT_MS = 30_000

export type JobRouteOutcome = Readonly<{ route: JobRoute }> | Readonly<{ refused: string }>

/** The exact product of two decimal lexemes. */
function multiplied(a: string, b: string): string {
  const [aw = '0', af = ''] = a.split('.')
  const [bw = '0', bf = ''] = b.split('.')
  const places = af.length + bf.length
  const digits = String(BigInt(aw + af) * BigInt(bw + bf)).padStart(places + 1, '0')
  if (places === 0) return digits
  const whole = digits.slice(0, -places)
  const fraction = digits.slice(-places).replace(/0+$/, '')
  return fraction === '' ? whole : `${whole}.${fraction}`
}

/** Units times a listed price of the same unit and currency: an estimate, never what was billed. */
function estimateOf(
  accounting: RouteAccounting,
  usage: GenerationUsage | undefined,
  units: string | null,
  price: ListedPrice | null,
): CallAccountReport['cost'] | null {
  if (usage === undefined || units === null || price === null) return null
  if (price.unit !== usage.unit) return null
  if (price.currency.toLowerCase() !== accounting.costUnit.toLowerCase()) return null
  const lexeme = multiplied(units, price.lexeme)
  return [{ state: 'provisional', lexeme, unit: accounting.costUnit, source: 'billable' }]
}

/** The account of a followed job: the units its result billed, in the unit its record names, and the cost it reported, estimated or nothing. */
export function accountOf(
  accounting: RouteAccounting,
  usage: GenerationUsage | undefined,
  units: string | null,
  reported: number | null,
  price: ListedPrice | null,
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
  const spent = reported === null ? null : plainDecimal(String(reported))
  const report: CallAccountReport = {
    usage: items,
    cost:
      reported === null
        ? (estimateOf(accounting, usage, lexeme, price) ?? unreportedCost(accounting))
        : spent === null
          ? [{ state: 'unknown', unit: accounting.costUnit, source: 'billable' }]
          : [{ state: 'known', lexeme: spent, unit: accounting.costUnit, source: 'billable' }],
    trimmed: { state: 'unknown', unit: usage?.unit ?? BILLED },
    place: accounting.place,
    duration: { state: 'unknown' },
    revision: '1',
  }
  return [{ kind: 'account', event: ACCOUNT_EVENT, value: report }]
}

function pricesOf(accounting: RouteAccounting, model: string): URL | null {
  if (accounting.prices === undefined) return null
  const url = new URL(accounting.prices.url)
  url.searchParams.set(accounting.prices.query, model)
  return url
}

/** The route a job is followed on: the queue its supplier is served at, with the credential at hand. */
export async function jobRouteOf(
  config: CheckedConfig,
  supplier: Supplier,
  signal: AbortSignal,
): Promise<JobRouteOutcome> {
  const provider = config.routes.get(supplier.provider)
  if (provider === undefined) return { refused: 'queue-endpoint-absent' }
  const secret =
    provider.auth === null ? undefined : config.credential.read()?.get(provider.auth.item)
  if (secret === undefined) return { refused: 'credential-missing' }
  const { maxProductBytes, maxDownloadBytes, connectTimeoutMs } = config.limits
  if (maxProductBytes === undefined) return { refused: 'limits.generation' }
  const acquired = await config.families.acquire(supplier, signal)
  if (!('ok' in acquired)) return { refused: 'family-unavailable' }
  const binding = acquired.ok
  await binding.release()
  if (!isBindingOf(binding, 'generation')) return { refused: 'not-a-generation-model' }
  const endpoint = provider.endpoints.get(binding.endpoint)
  if (endpoint === undefined) return { refused: 'queue-endpoint-absent' }
  const { output, usage } = binding
  return {
    route: {
      submission: endpoint.url,
      authorization: `${provider.auth?.kind === 'key' ? 'Key' : 'Bearer'} ${secret}`,
      productHosts: provider.productHosts,
      output,
      unitsHeader: usage?.header ?? null,
      timeoutMs: connectTimeoutMs ?? DEFAULT_TIMEOUT_MS,
      maxBodyBytes: BODY_BYTES,
      maxProductBytes: maxDownloadBytes ?? maxProductBytes,
      prices: pricesOf(provider.accounting, supplier.model),
      account: (units, cost, price) => accountOf(provider.accounting, usage, units, cost, price),
    },
  }
}
