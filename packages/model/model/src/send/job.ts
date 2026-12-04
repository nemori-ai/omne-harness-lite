// The two questions a job answers after its submission: how it is doing, and whether it will stop.
// Both read the credential layer the dispatch was sent with and never send anything again.
import type { CallAccess, DispatchId } from '@omne-harness/model-contract'
import {
  MODEL_SEND,
  type JobAnswer,
  type JobCancelAnswer,
  type SendDemand,
} from '@omne-harness/model-contract/provider'
import type { ModelSendBoundaryOptions } from './types.ts'

const unavailable = (diagnostic: string): JobAnswer => ({ kind: 'unavailable', diagnostic })

export function createJobPorts<P>(options: ModelSendBoundaryOptions<P>) {
  async function addressedOf(input: CallAccess<P> & Readonly<{ dispatch: DispatchId }>) {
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
  return {
    async follow(input: SendDemand<P>, signal: AbortSignal): Promise<JobAnswer> {
      const port = options.resources.follow?.bind(options.resources)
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
    async cancelJob(
      input: CallAccess<P> & Readonly<{ dispatch: DispatchId }>,
      signal: AbortSignal,
    ): Promise<JobCancelAnswer> {
      const port = options.resources.cancelJob?.bind(options.resources)
      if (port === undefined) return 'unavailable'
      const addressed = await addressedOf(input)
      if ('answer' in addressed) return 'unavailable'
      try {
        return await port(
          { supplier: addressed.record.supplier, job: addressed.job, secrets: addressed.secrets },
          signal,
        )
      } catch {
        return 'unavailable'
      }
    },
  }
}
