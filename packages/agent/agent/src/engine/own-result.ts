import type { ContentBlock } from '@omne-harness/content-block'
import type {
  Action,
  ActionId,
  LoopSlot,
  LoopRecordRead,
  PendingCall,
  ReceivedEntry,
} from '@omne-harness/agent-contract'
import { agentEvidence } from '../identities.ts'
import { factsOf, toolResultCandidate } from '../tool-messages.ts'
import { readToolDeliveryMaterial } from '../tool-receiving-material.ts'
import type { LoopDrive, Step } from './drive.ts'
import type { LoopToolCall } from './requests.ts'
import { toolResultOf } from './result-steps.ts'

type Associated = Extract<PendingCall, { kind: 'tool'; association: 'associated' }>

/** A tool call that no model made, by its action. `slot`: where among the actions of its call it is, when it is one of several. */
export type OwnCall = Readonly<{
  call: number
  action: ActionId
  tool: LoopToolCall
  slot: number | null
}>

function associatedOf(read: LoopRecordRead, { call, action }: OwnCall): Associated {
  const pending = read.effects.find(item => item.action === action)?.pending
  if (pending?.kind !== 'tool' || pending.association !== 'associated')
    throw new TypeError(`call ${call} has a delivery but no associated tool effect`)
  return pending
}

/** Its result, once the pass after the action is over: no message of it goes into history. */
export async function ownResult<P, B extends ContentBlock>(
  host: LoopDrive<P, B>,
  read: LoopRecordRead,
  own: OwnCall,
  arrived: ReceivedEntry,
): Promise<Step> {
  const { call, action, tool, slot } = own
  const pending = associatedOf(read, own)
  const { material: source, ...expected } = arrived
  const material = await host.deps.materials.read({ ...host.access, source })
  if ('failure' in material) return host.unless(material.failure)
  const delivery = readToolDeliveryMaterial(host.access, material.ok, expected)
  if (delivery?.kind !== 'result') throw new TypeError(`the result of call ${call} is not readable`)
  const result = toolResultOf(host.access.tenant, pending.reference, delivery)
  const act: Action = {
    id: action,
    original: tool.original,
    effectiveArguments: tool.effectiveArguments,
    judgment: {
      kind: 'allowed',
      evidence: agentEvidence(`${host.execution}/loop/call-${call}/issued`),
      request: pending.fixed,
    },
    call: null,
  }
  const candidate = toolResultCandidate(host.execution, act, {
    content: delivery.value.content,
    terminal: delivery.terminal,
    ...factsOf(delivery.value),
  })
  const passed = await host.pass(
    read,
    call,
    slot === null ? null : action,
    {
      id: `${action}/after_action`,
      action,
      position: 'after_action',
      dimension: { scope: 'each' },
      purpose: null,
    },
    { action, candidate, outcome: { kind: 'executed', result, terminal: delivery.terminal } },
  )
  if (typeof passed !== 'object' || !('effect' in passed)) return passed
  const { consumption } = arrived
  const filled: LoopSlot = { kind: 'received', consumption }
  return host.results.present(
    read,
    call,
    consumption,
    result,
    null,
    slot === null
      ? {}
      : { slot: { entry: { kind: 'slot', call, action, slot: filled }, index: slot } },
  )
}
