import {
  createAgentModelReceiver,
  createAgentToolReceiver,
  type ToolReceiverDependencies,
  type ToolReceiverState,
  type ModelReceiverDependencies,
  type ModelReceiverState,
} from '@omne-harness/agent'

export {
  agentPortrait,
  drawAgentPortrait,
  type AgentPortraitFacts,
  type AgentPortraitPorts,
  type AgentTexts,
  type HeldReference,
} from './portrait.ts'
export { createModelReceiverState } from '@omne-harness/agent'
export { createToolReceiverState } from '@omne-harness/agent'
export type {
  AgentToolReceiver,
  ToolReceiverDependencies,
  ToolReceiverState,
} from '@omne-harness/agent'
export type {
  AgentModelReceiver,
  ModelReceiverDependencies,
  ModelReceiverState,
} from '@omne-harness/agent'

export function createLocalModelReceiver<P>(
  dependencies: ModelReceiverDependencies<P>,
  state: ModelReceiverState<P>,
): ReturnType<typeof createAgentModelReceiver<P>> {
  return createAgentModelReceiver(dependencies, state)
}

export function createLocalToolReceiver<P>(
  dependencies: ToolReceiverDependencies<P>,
  state: ToolReceiverState<P>,
): ReturnType<typeof createAgentToolReceiver<P>> {
  return createAgentToolReceiver(dependencies, state)
}
export { createLoopNamedCalls, type LoopNamedCallsInput } from './named-calls.ts'
export { RECEPTION_BUFFER_BYTES } from './reception-bound.ts'
export {
  cacheWarmthItems,
  cacheWarmthSettings,
  warmthWishOf,
  RUNNING_WARMTH_MS,
} from './warmth-settings.ts'
