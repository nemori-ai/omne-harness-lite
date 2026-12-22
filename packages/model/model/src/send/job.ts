// What a job is asked after its submission: how it is doing, whether it will stop, and to be kept no longer.
// Each reads the credential layer the dispatch was sent with and never sends anything again.
import type { CallAccess, DispatchId } from '@omne-harness/model-contract'
import {
  MODEL_SEND,
  type JobAnswer,
  type JobCancelAnswer,
  type JobDropAnswer,
  type SendDemand,
} from '@omne-harness/model-contract/provider'
import type { ModelSendBoundaryOptions, SendResources } from './types.ts'

type Asked<P> = CallAccess<P> & Readonly<{ dispatch: DispatchId }>
type Addressed = Parameters<NonNullable<SendResources<unknown>['cancelJob']>>[0]

const unavailable = (diagnostic: string): JobAnswer => ({ kind: 'unavailable', diagnostic })

export function createJobPorts<P>(options: ModelSendBoundaryOptions<P>) {
  const { resources } = options
  async function addressedOf(input: Asked<P>) {
    const records = await options.commands.dispatches(input)
    if ('failure' in records)
      return { answer: unavailable(`records-${records.failure.kind}`) } as const
    const record = records.ok.find(item => item.dispatch === input.dispatch)
    if (record === undefined || record.job === undefined)
      return { answer: unavailable('job-absent') } as const
    const secrets = options.credentials.resolve({
      provider: record.supplier.provider,
      layer: record.supplier.credential,
      purpose: MODEL_SEND,
      access: { principal: input.principal, tenant: input.tenant },
    })
    if (!('ok' in secrets))
      return { answer: unavailable(`credential-${secrets.failure.kind}`) } as const
    return { record, job: record.job, secrets: secrets.ok } as const
  }
  async function told<A>(
    input: Asked<P>,
    port: ((job: Addressed, signal: AbortSignal) => Promise<A>) | undefined,
    signal: AbortSignal,
  ): Promise<A | 'unavailable'> {
    if (port === undefined) return 'unavailable'
    const addressed = await addressedOf(input)
    if ('answer' in addressed) return 'unavailable'
    const { record, job, secrets } = addressed
    try {
      return await port({ supplier: record.supplier, job, secrets }, signal)
    } catch {
      return 'unavailable'
    }
  }
  return {
    async follow(input: SendDemand<P>, signal: AbortSignal): Promise<JobAnswer> {
      const port = resources.follow?.bind(resources)
      if (port === undefined) return unavailable('job-port-absent')
      const addressed = await addressedOf(input)
      if ('answer' in addressed) return addressed.answer
      try {
        return await port(
          {
            supplier: addressed.record.supplier,
            job: addressed.job,
            secrets: addressed.secrets,
            demand: input,
          },
          signal,
        )
      } catch {
        return unavailable('follow-threw')
      }
    },
    cancelJob: (input: Asked<P>, signal: AbortSignal): Promise<JobCancelAnswer> =>
      told(input, resources.cancelJob?.bind(resources), signal),
    dropJob: (input: Asked<P>, signal: AbortSignal): Promise<JobDropAnswer> =>
      told(input, resources.dropJob?.bind(resources), signal),
  }
}
