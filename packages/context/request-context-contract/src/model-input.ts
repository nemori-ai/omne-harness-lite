import type * as M from '@omne-harness/model-contract'
import { replaySourceCall } from '@omne-harness/model-contract'
import { isJudgedModelMessage } from '@omne-harness/model-contract/provider'
import type { Message, MessageId } from '@omne-harness/message'
import { tenantEquals } from '@omne-harness/legal-identity'
import type { Access, DurableEvidence } from './refs.js'
import type {
  AdoptedRequestFact,
  AssemblyFailure,
  ContinuationBasis,
  HistoryEvidence,
  ProjectedMessage,
  SelectedModel,
} from './values.js'
import { canonical, digest, digestOfText } from './internal.js'

export type ModelInputContent = Pick<
  M.AssembledModelInput,
  'system' | 'messages' | 'tools' | 'toolChoice' | 'source' | 'followUp' | 'change' | 'continues'
>
export function buildModelInput(
  selection: Pick<SelectedModel, 'profile' | 'parameters' | 'replay'>,
  content: ModelInputContent,
): M.AssembledModelInput {
  return {
    system: content.system,
    messages: content.messages,
    tools: content.tools,
    toolChoice: content.toolChoice,
    parameters: selection.parameters.map(value => value.applied),
    ...(selection.replay === 'off' ? { replay: 'off' as const } : {}),
    representation: selection.profile.definition.representation,
    source: content.source,
    followUp: content.followUp,
    change: content.change,
    continues: content.continues,
  }
}

function evidenceOf(record: string, value: unknown): DurableEvidence {
  return { owner: 'request-context-contract', record, revision: '1', digest: digest(value) }
}

export type MessageTexts = readonly string[]
const VISIBILITY_START = digestOfText('visibility/2')
const visibilityAfter = new WeakMap<Message, Map<string, string>>()

function nextVisibility(previous: string, message: Message): string {
  if (!isJudgedModelMessage(message)) return digestOfText(`${previous},${canonical(message)}`)
  let after = visibilityAfter.get(message)
  if (after === undefined) {
    after = new Map()
    visibilityAfter.set(message, after)
  }
  const known = after.get(previous)
  if (known !== undefined) return known
  const next = digestOfText(`${previous},${canonical(message)}`)
  after.set(previous, next)
  return next
}

export function messageTexts(messages: readonly Message[]): MessageTexts {
  let previous = VISIBILITY_START
  return messages.map(message => (previous = nextVisibility(previous, message)))
}
const digestOfTexts = (texts: MessageTexts): string => texts.at(-1) ?? VISIBILITY_START

export type ContinuationFacts = Omit<ContinuationBasis, 'call' | 'fixed'>
export function continuationFacts(
  history: HistoryEvidence,
  selection: SelectedModel,
  assembled: M.AssembledModelInput,
  projection: M.Adoption,
  texts: MessageTexts,
): ContinuationFacts {
  return {
    history,
    messagePrefix: assembled.messages.map(message => message.id),
    projection,
    system: evidenceOf('system', assembled.system),
    tools: evidenceOf('tools', assembled.tools),
    parameters: evidenceOf('parameters', selection.parameters),
    replay: evidenceOf('replay', {
      replay: selection.replay,
      profile: selection.profile.adoption,
      revision: selection.profile.revision,
    }),
    visibility: {
      owner: 'request-context-contract',
      record: 'visibility',
      revision: '1',
      digest: digestOfTexts(texts),
    },
  }
}
export type Continuation = Readonly<{
  adopted: AdoptedRequestFact | null
  facts: ContinuationFacts
  texts: MessageTexts
}>
function continues<P>(
  access: Access<P>,
  { adopted, facts, texts }: Continuation,
  messages: readonly Message[],
): M.ModelCallId | null {
  const basis = adopted?.continuation ?? null
  if (adopted === null || basis === null) return null
  const n = basis.messagePrefix.length
  const prefix = messages.slice(0, n)
  const holds =
    tenantEquals(basis.call.tenant, access.tenant) &&
    basis.call.call === adopted.call.call &&
    digest(basis.fixed) === digest(adopted.committed) &&
    basis.history.epoch === facts.history.epoch &&
    n > 0 &&
    prefix.length === n &&
    prefix.every((message, index) => message.id === basis.messagePrefix[index]) &&
    digest(basis.projection) === digest(facts.projection) &&
    basis.system.digest === facts.system.digest &&
    basis.tools.digest === facts.tools.digest &&
    basis.parameters.digest === facts.parameters.digest &&
    basis.replay.digest === facts.replay.digest &&
    basis.visibility.digest === digestOfTexts(texts.slice(0, n))
  return holds ? basis.call.call : null
}

export function lineageFor<P>(
  access: Access<P>,
  projected: readonly ProjectedMessage[],
  messages: readonly Message[],
  continuation: Continuation | null,
): M.PreparationLineage | AssemblyFailure {
  const present = new Set<MessageId>(messages.map(message => message.id))
  const seen = new Map<MessageId, M.ModelCallId>()
  const sources: { message: MessageId; call: M.ModelCallId }[] = []
  for (const item of projected) {
    if (!present.has(item.message.id)) continue
    if (item.sourceCall !== undefined && !tenantEquals(item.sourceCall.tenant, access.tenant))
      return { kind: 'invalid', field: 'history.sourceCall', reason: 'tenant-mismatch' }
    // A reply carries the call that produced it in its replay mark, when the history row names none.
    const call = item.sourceCall?.call ?? replaySourceCall(item.message)
    if (call === null) continue
    const previous = seen.get(item.message.id)
    if (previous !== undefined) {
      if (previous !== call)
        return { kind: 'invalid', field: 'history.sourceCall', reason: 'source-evidence-conflict' }
      continue
    }
    seen.set(item.message.id, call)
    sources.push({ message: item.message.id, call })
  }
  const order = new Map(messages.map((message, index) => [message.id, index]))
  sources.sort((a, b) => (order.get(a.message) ?? 0) - (order.get(b.message) ?? 0))
  const continued = continuation === null ? null : continues(access, continuation, messages)
  return {
    ...(continued === null ? {} : { continues: continued }),
    ...(sources.length ? { sources } : {}),
  }
}
