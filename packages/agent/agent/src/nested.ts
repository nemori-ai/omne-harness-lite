import type {
  ActionId,
  NestedActionTarget,
  NestedActionVerdict,
} from '@omne-harness/agent-contract'

/** One position a program asked about and has no answer for yet. The run does not keep it. */
export type NestedRequest = Readonly<{
  parent: ActionId
  ordinal: number
  target: NestedActionTarget
  asking: boolean
  withdrawn(): boolean
  answer(verdict: NestedActionVerdict): void
}>
