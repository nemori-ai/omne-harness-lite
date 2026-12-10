import type { Context } from '@deepseek-ai/cordis'
import type { ToolAvailabilityRead, ToolLookup } from '@omne-harness/agent-context'
import type { SourceRead } from '@omne-harness/request-context-contract'
import type { ToolConsumerProfile, ToolFailure } from '@omne-harness/tool-contract'
import { ToolCatalogService, toolCatalogKey } from '@omne-harness/tool-cordis-contract/cordis'
import { releaseOf } from '../../entry/tool-release.ts'

type NoValue = Exclude<SourceRead<never>, { kind: 'value' }>

const unavailable = (diagnostic: string): NoValue => ({ kind: 'unavailable', diagnostic })

function readOfFailure(failure: ToolFailure): NoValue {
  switch (failure.kind) {
    case 'denied':
      return { kind: 'denied' }
    case 'invalid':
      return unavailable(`tool-invalid: ${failure.field}: ${failure.reason}`)
    case 'unavailable':
      return unavailable(`tool-unavailable: ${failure.dependency}: ${failure.diagnostic}`)
    default:
      return unavailable(`tool-catalog: ${failure.kind}`)
  }
}

function readOfPosition(failure: ToolFailure, name: string): NoValue {
  return failure.kind === 'invalid' && failure.field === 'name' && failure.reason === 'unknown-tool'
    ? unavailable(`tool-unknown: ${name}`)
    : readOfFailure(failure)
}

function consumerOf(ctx: Context): ToolConsumerProfile | NoValue {
  const release = releaseOf(ctx)
  if (release.kind !== 'trusted') return unavailable(`tool-consumer: ${release.diagnostic}`)
  const { consumer } = release.manifest
  return {
    capabilities: consumer.capabilities,
    conversion: consumer.conversion,
    attachmentAccess: consumer.attachmentAccess,
  }
}

export function catalogToolLookup(ctx: Context): ToolLookup<unknown> {
  return async ({ access, bindings }): Promise<SourceRead<readonly ToolAvailabilityRead[]>> => {
    const service: unknown = ctx.get(toolCatalogKey, false)
    if (!(service instanceof ToolCatalogService)) return unavailable('tool-catalog-absent')
    const catalog = service as ToolCatalogService<unknown>
    const consumer = consumerOf(ctx)
    if ('kind' in consumer) return consumer
    const names = bindings.map(binding => binding.name)
    let answer
    try {
      answer = await catalog.inspectEach({ ...access, names, consumer })
    } catch {
      return unavailable('tool-catalog-failed')
    }
    if (!('ok' in answer)) return readOfFailure(answer.failure)
    // The model is given every command whatever holds in the session: a call is judged when it arrives.
    const offered: ToolAvailabilityRead[] = []
    for (const [index, one] of answer.ok.entries()) {
      if ('failure' in one) return readOfPosition(one.failure, names[index]!)
      offered.push(one.ok)
    }
    return { kind: 'value', value: offered }
  }
}
