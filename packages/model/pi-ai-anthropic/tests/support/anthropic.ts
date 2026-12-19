import { afterAll } from 'vitest'
import { testExecutor } from './executor.ts'
import type { JsonValue } from '@omne-harness/json-text'
import { jsonTree } from '@omne-harness/pi-ai-transport/testing'
import {
  decodeRevision,
  type Adoption,
  type AssembledModelInput,
  type LlmModelRequest,
  type ModelProfile,
  type ReplayDeclaration,
  type Supplier,
} from '@omne-harness/model-contract'
import {
  judgeModelRequest,
  judgeReplayDeclaration,
  projectReplay,
  type TransportDispatch,
} from '@omne-harness/model-contract/provider'
import { composeFamilies, recordAdoption, recordProvider } from '@omne-harness/pi-ai-transport'
import type { PiChatBinding } from '@omne-harness/pi-ai-transport'
import {
  createAnthropicFamily,
  officialAnthropicProfiles,
  ANTHROPIC_OWNER,
  anthropicTokenizerResources,
  type AnthropicFamilyConfig,
  type AnthropicRecord,
} from '@omne-harness/pi-ai-anthropic'
import { defineAnthropicFamily } from '@omne-harness/pi-ai-anthropic/testing'
import { componentAdoption, officialProfilesOf } from '@omne-harness/pi-ai-transport/family-kit'
import { LAB_OWNER, LAB_RECORDS, labEfforts } from './lab.ts'

export function adoption(name: string): Adoption {
  return { owner: 'pi-ai-anthropic-tests', name, revision: '1', digest: 'a'.repeat(64) }
}

export const SOURCE = adoption('source')
export const PROFILE = adoption('profile')
export const RETRY = adoption('retry')
export const MARGIN_SOURCE = adoption('margin-policy')

export const EXECUTOR = await testExecutor([anthropicTokenizerResources()])
const tokenLease = EXECUTOR.acquire(
  anthropicTokenizerResources().definition,
  new AbortController().signal,
)
if ('failure' in tokenLease) throw new Error(JSON.stringify(tokenLease.failure))
export const TOKENIZER = tokenLease.ok.tokenizer
afterAll(async () => {
  const released = await tokenLease.ok.release()
  if ('failure' in released) throw new Error(JSON.stringify(released.failure))
})

export const CONFIG: AnthropicFamilyConfig = {
  tokenizer: anthropicTokenizerResources(),
  executor: EXECUTOR,
  limits: {
    toolArguments: {
      maxDepth: 32,
      maxItems: 1_024,
      maxMembers: 256,
      maxNumberLength: 64,
    },
  },
  margin: { percent: '10', source: MARGIN_SOURCE },
}

export const FAMILY = createAnthropicFamily(CONFIG)
export const LAB_FAMILY = defineAnthropicFamily(LAB_OWNER, LAB_RECORDS, CONFIG, labEfforts)

const LAB_NAMES: ReadonlySet<string> = new Set(LAB_RECORDS.map(record => record.name))

/** The owner a record is published under: the product family, or the records of these tests. */
export function ownerOf(record: AnthropicRecord): string {
  return LAB_NAMES.has(record.name) ? LAB_OWNER : ANTHROPIC_OWNER
}

export function supplierOf(record: AnthropicRecord): Supplier {
  return {
    adoption: recordAdoption(ownerOf(record), record),
    provider: recordProvider(record),
    model: record.route.model,
    credential: { layer: 'official' },
  }
}

export async function bindingOf(record: AnthropicRecord): Promise<PiChatBinding> {
  const acquired = await composeFamilies([FAMILY, LAB_FAMILY]).acquire(
    supplierOf(record),
    new AbortController().signal,
  )
  if (!('ok' in acquired)) throw new Error(`acquire: ${JSON.stringify(acquired.failure)}`)
  return acquired.ok
}

const SHOWN = { toHuman: true, toModel: true }

export function textBlock(id: string, text: string): unknown {
  return { kind: 'text', id, visibility: SHOWN, text }
}

export function thinkingBlock(id: string, text: string): unknown {
  return { kind: 'thinking', id, visibility: SHOWN, text }
}

export function imageBlock(id: string, mediaType = 'image/png'): unknown {
  return { kind: 'image', id, visibility: SHOWN, mediaType, inline: 'iVBORw0KGgo=' }
}

/** A reasoning state whose residue is the native items written as JSON text, each text kept as it came. */
export function stateBlock(id: string, payload: string, pairs: readonly string[] = []): unknown {
  return {
    kind: 'reasoning_state',
    id,
    visibility: { toHuman: false, toModel: true },
    payload: jsonTree(payload),
    pairs,
  }
}

/** The signed thinking blocks of one reply on the Messages interface, each with its members in key order. */
export function thinkingPayload(
  blocks: readonly Readonly<{ thinking: string; signature: string }>[],
): string {
  return JSON.stringify(
    blocks.map(block => ({
      signature: block.signature,
      thinking: block.thinking,
      type: 'thinking',
    })),
  )
}

export function callBlock(id: string, callId: string, name = 'lookup'): unknown {
  return {
    kind: 'tool_call',
    id,
    visibility: SHOWN,
    callId,
    name,
    arguments: { kind: 'object', entries: [{ key: 'q', value: { kind: 'string', value: 'x' } }] },
  }
}

export function resultBlock(id: string, callId: string): unknown {
  return { kind: 'tool_result', id, visibility: SHOWN, callId }
}

export function message(
  id: string,
  role: string,
  blocks: readonly unknown[],
  extra: object = {},
): unknown {
  return { id: `msg_${id.padEnd(22, '0')}`, role, blocks, ...extra }
}

export function tool(name: string, schema?: JsonValue): unknown {
  return {
    name,
    description: `${name} tool`,
    argumentsSchema: schema ?? {
      kind: 'object',
      entries: [{ key: 'type', value: { kind: 'string', value: 'object' } }],
    },
  }
}

export type RequestParts = Readonly<{
  system?: readonly unknown[]
  messages?: readonly unknown[]
  tools?: readonly unknown[]
  toolChoice?: unknown
  parameters?: readonly unknown[]
  declaration?: ReplayDeclaration
  parameterAdoptions?: readonly unknown[]
}>

export function declarationOf(record: AnthropicRecord): ReplayDeclaration {
  const judged = judgeReplayDeclaration(
    {
      provider: recordProvider(record),
      model: record.route.model,
      replay: record.replay.declaration,
    },
    0,
  )
  if (!('ok' in judged)) throw new Error(`declaration of ${record.name}: ${judged.failure.reason}`)
  return judged.ok
}

export function requestJson(record: AnthropicRecord, parts: RequestParts = {}): unknown {
  const supplier = supplierOf(record)
  const parameters = parts.parameters ?? []
  return {
    kind: 'llm',
    profile: PROFILE,
    suppliers: [supplier],
    fallback: false,
    retryPolicy: RETRY,
    parameters,
    system: parts.system ?? [],
    messages: parts.messages ?? [message('u1', 'user', [textBlock('b1', 'hello')])],
    tools: parts.tools ?? [],
    toolChoice: parts.toolChoice ?? 'auto',
    declarations: [parts.declaration ?? declarationOf(record)],
    representation: componentAdoption(ownerOf(record), record, 'representation'),
    parameterAdoptions:
      parts.parameterAdoptions ??
      parameters.map(requested => ({
        supplier: supplier.adoption,
        applied: requested,
        origin: { kind: 'explicit', requested, source: SOURCE },
      })),
    source: SOURCE,
  }
}

export function fixedRequest(record: AnthropicRecord, parts: RequestParts = {}): LlmModelRequest {
  const judged = judgeModelRequest('llm', requestJson(record, parts))
  if (!('ok' in judged)) throw new Error(`test request refused: ${JSON.stringify(judged.failure)}`)
  return judged.ok
}

/**
 * The prefix of the request that produced the reply at `index`: the request of the messages before
 * it, with the same system and tools. A model that binds its reasoning to the prefix carries the
 * reply's reasoning state back only when its replay mark records this.
 */
export function prefixBefore(record: AnthropicRecord, parts: RequestParts, index: number): string {
  const request = fixedRequest(record, parts)
  return projectReplay({
    messages: request.messages.slice(0, index),
    declaration: request.declarations[0],
    formats: new Set(record.replay.formats.accepts),
    off: false,
    unaccepted: new Set(),
    system: request.system,
    tools: request.tools,
    binding: record.replay.binding,
  }).prefix
}

export function encodeInput(
  request: LlmModelRequest,
  unaccepted: TransportDispatch['unaccepted'] = [],
): Parameters<PiChatBinding['encode']>[0] {
  return { request, media: [], declaration: request.declarations[0], unaccepted }
}

export function assembledOf(request: LlmModelRequest): AssembledModelInput {
  return {
    followUp: 'expected',
    change: 'none',
    continues: null,
    system: request.system,
    messages: request.messages,
    tools: request.tools,
    toolChoice: request.toolChoice,
    parameters: request.parameters,
    representation: request.representation,
    source: request.source,
  }
}

export function officialProfile(record: AnthropicRecord): ModelProfile<'llm'> {
  const revision = decodeRevision('1')
  if (!('ok' in revision)) throw new Error('revision')
  const input = { retryPolicy: RETRY, compactionTriggerPercent: '80' }
  const { adoption } = supplierOf(record)
  const definition = [
    ...officialAnthropicProfiles(input),
    ...officialProfilesOf(LAB_OWNER, LAB_RECORDS, input, labEfforts),
  ].find(
    item =>
      item.suppliers[0].adoption.owner === adoption.owner &&
      item.suppliers[0].adoption.name === adoption.name,
  )
  if (definition === undefined) throw new Error(`no official profile of ${record.name}`)
  return {
    identity: { kind: 'llm', scope: { kind: 'factory' }, route: record.name },
    adoption: PROFILE,
    revision: revision.ok,
    updatedAt: '2026-10-22T00:00:00Z',
    availability: 'active',
    definition,
  }
}
