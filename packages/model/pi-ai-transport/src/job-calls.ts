import type { FixedModelRequest, Supplier } from '@omne-harness/model-contract'
import type {
  CostLookupAnswer,
  JobAnswer,
  JobCancelAnswer,
  JobDropAnswer,
  JobHandle,
  SentFact,
} from '@omne-harness/model-contract/provider'
import { cancelBatch, costOfBatch, dropBatch, followBatch, readingOf } from './batch/follow.ts'
import type { CheckedConfig } from './config.ts'
import { lookupGenerationCost } from './cost-lookup.ts'
import { cancelJob as cancelQueuedJob, followJob } from './job-follow.ts'
import { jobRouteOf, type JobRouteOutcome } from './job-route.ts'

/** An earlier request by the upstream's identity of it, with the job it became, when it became one. */
export type EarlierRequest = Readonly<{ request: string; job: JobHandle | null }>
export type JobCalls = ReturnType<typeof createJobCalls>

/** What is asked of a provider about a request it already took: how its job is doing, to stop or forget it, what it cost. */
export function createJobCalls(checked: CheckedConfig, isOpen: () => boolean) {
  function generationOf(supplier: Supplier) {
    const provider = checked.routes.get(supplier.provider)
    if (provider?.accounting.generation === undefined) return undefined
    const [endpoint] = provider.endpoints.values()
    if (endpoint === undefined) return undefined
    return { provider, url: new URL(provider.accounting.generation.path, endpoint.url.origin) }
  }

  async function lookupCost(
    supplier: Supplier,
    { request, job }: EarlierRequest,
    signal: AbortSignal,
  ): Promise<CostLookupAnswer> {
    const taken = job === null ? null : await askedAt(supplier, signal)
    if (job !== null && taken !== null && 'batch' in taken)
      return costOfBatch(checked.network, taken.batch, job, checked.limits.json, signal)
    const asked = generationOf(supplier)
    if (asked === undefined) return { kind: 'unsupported' }
    const { provider, url } = asked
    const secret =
      provider.auth === null ? undefined : checked.credential.read()?.get(provider.auth.item)
    if (!isOpen() || secret === undefined)
      return { kind: 'unavailable', diagnostic: 'credential-missing' }
    const input = {
      url,
      request,
      secret,
      place: provider.accounting.place,
      costUnit: provider.accounting.costUnit,
      timeoutMs: checked.limits.connectTimeoutMs ?? 30_000,
      maxBodyBytes: checked.limits.maxErrorBodyBytes,
    }
    return lookupGenerationCost(checked.network, input, signal)
  }

  function askedAt(supplier: Supplier, signal: AbortSignal): Promise<JobRouteOutcome> {
    return isOpen()
      ? jobRouteOf(checked, supplier, signal)
      : Promise.resolve({ refused: 'transport-closed' })
  }

  async function follow(
    request: FixedModelRequest | undefined,
    supplier: Supplier,
    job: JobHandle,
    signal: AbortSignal,
  ): Promise<JobAnswer<SentFact>> {
    const taken = await askedAt(supplier, signal)
    if ('refused' in taken) return { kind: 'unavailable', diagnostic: taken.refused }
    if ('batch' in taken) {
      const { batch, binding } = taken
      const { json } = checked.limits
      const reading =
        request === undefined ? null : readingOf(binding, request, supplier, json, batch.accounting)
      if (reading === null) return { kind: 'unavailable', diagnostic: 'not-in-request' }
      return followBatch(checked.network, batch, reading, job, signal)
    }
    return followJob(checked.network, taken.route, job, signal)
  }

  async function cancelJob(
    supplier: Supplier,
    job: JobHandle,
    signal: AbortSignal,
  ): Promise<JobCancelAnswer> {
    const taken = await askedAt(supplier, signal)
    if ('refused' in taken) return 'unavailable'
    return 'batch' in taken
      ? cancelBatch(checked.network, taken.batch, job, signal)
      : cancelQueuedJob(checked.network, taken.route, job, signal)
  }

  async function dropJob(
    supplier: Supplier,
    job: JobHandle,
    signal: AbortSignal,
  ): Promise<JobDropAnswer> {
    const taken = await askedAt(supplier, signal)
    if ('refused' in taken) return 'unavailable'
    return 'batch' in taken ? dropBatch(checked.network, taken.batch, job, signal) : 'unsupported'
  }

  return { follow, cancelJob, dropJob, lookupCost }
}
