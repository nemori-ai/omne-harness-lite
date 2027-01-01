import { createForwardedCalls } from './forwarded-calls.ts'
import { TOOL_FORWARDING_OWNER } from './invocation-forwarding.ts'
import { TOOL_PROGRAM_OWNER } from './program-source.ts'
import type { Context } from '@deepseek-ai/cordis'
import { fail, succeed } from '@omne-harness/operation-result'
import { createToolRuntimeFacade, type ToolDependencies } from '@omne-harness/tool'
import { encodeToolInvocationRef } from '@omne-harness/tool-contract'
import type { ToolMessageContentBlock } from '@omne-harness/tool-contract/provider'
import { ToolRuntimeService } from '@omne-harness/tool-cordis-contract/cordis'
import { invocationSourceIdentities } from './source-identities.ts'
import type { DeliveryPosition } from './result-delivery.ts'
import type { CrossingLocal, LocalToolRuntimeInput } from './runtime-composition.ts'
import type { ToolEnvironmentValue } from './author-environment.ts'

const foretoldReference: CrossingLocal['referenceOf'] = (tenant, consumer) => {
  try {
    const { call, admission } = invocationSourceIdentities(tenant, consumer)
    const reference = encodeToolInvocationRef({ tenant, call, admission })
    return 'ok' in reference ? reference.ok : undefined
  } catch {
    return undefined
  }
}

export function publishRuntimeFacade(
  ctx: Context,
  input: LocalToolRuntimeInput,
  dependencies: ToolDependencies<unknown, ToolMessageContentBlock, ToolEnvironmentValue>,
  receivers: { current: DeliveryPosition<unknown, ToolMessageContentBlock>['receiver'] },
  standing: CrossingLocal['standing'],
): void {
  const forwarded = createForwardedCalls(input.store, input.access.guard)
  const runtime = { ...createToolRuntimeFacade(dependencies, input.configuration), forwarded }
  let registered: CrossingLocal['receiverOf'] = () => undefined
  const between =
    input.crossing?.({
      tools: runtime,
      receiverOf: owner => registered(owner),
      referenceOf: foretoldReference,
      standing,
      placementOf: ({ principal, tenant, request }) =>
        input.sources.placementOf({ principal, tenant }, request.availability),
    }) ?? {}
  class Runtime extends ToolRuntimeService<unknown, ToolMessageContentBlock> {
    invoke = between.tools?.invoke ?? runtime.invoke
    inspect = runtime.inspect
    queries = between.tools?.queries ?? runtime.queries
    commands = between.tools?.commands ?? runtime.commands
    instances = runtime.instances
    observation = runtime.observation
    content = between.tools?.content ?? runtime.content
    body = runtime.body
    catalog = runtime.catalog
    registeredFor: CrossingLocal['receiverOf'] = owner => this.resultReceiver(owner)
    receiver: DeliveryPosition<unknown, ToolMessageContentBlock>['receiver'] = async consumer => {
      const here = this.resultReceiver(consumer.owner)
      const receiver = between.receiver === undefined ? here : between.receiver(consumer, here)
      return receiver === undefined
        ? fail({
            kind: 'unavailable',
            dependency: 'tool-result-receiver',
            diagnostic: 'The original consumer is absent.',
          })
        : succeed(receiver)
    }
  }
  const service = new Runtime(ctx)
  const placing = between.tools?.placing
  if (placing !== undefined) service.placing = placing
  service.forwarded = between.tools?.forwarded ?? forwarded
  registered = service.registeredFor
  service.registerResultReceiver(TOOL_FORWARDING_OWNER, input.sources.receiver)
  service.registerResultReceiver(TOOL_PROGRAM_OWNER, input.sources.programs.receiver)
  receivers.current = consumer => service.receiver(consumer)
  ctx.effect(() => () => {
    between.close?.()
    receivers.current = async () =>
      fail({
        kind: 'unavailable',
        dependency: 'toolRuntime',
        diagnostic: 'The receiver registry is retired.',
      })
  })
}
