import { afterAll } from 'vitest'
import { testExecutor } from './executor.ts'
import { readJsonText, type JsonValue } from '@omne-harness/json-text'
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
  type TransportDispatch,
} from '@omne-harness/model-contract/provider'
import { composeFamilies, recordAdoption, recordProvider } from '@omne-harness/pi-ai-transport'
import type { PiChatBinding } from '@omne-harness/pi-ai-transport'
import {
  createOpenAiFamily,
  officialOpenAiProfiles,
  OPENAI_OWNER,
  OPENAI_RECORDS,
  openAiTokenizerResources,
  type OpenAiChatRecord,
  type OpenAiFamilyConfig,
  type OpenAiRecord,
} from '@omne-harness/pi-ai-openai'
import { defineOpenAiFamily } from '@omne-harness/pi-ai-openai/testing'
import { componentAdoption, officialProfilesOf } from '@omne-harness/pi-ai-transport/family-kit'
import { LAB_OWNER, LAB_RECORDS, labEfforts } from './lab.ts'

export function adoption(name: string): Adoption {
  return { owner: 'pi-ai-openai-tests', name, revision: '1', digest: 'a'.repeat(64) }
}

export const SOURCE = adoption('source')
export const PROFILE = adoption('profile')
export const RETRY = adoption('retry')
export const MARGIN_SOURCE = adoption('margin-policy')

export const EXECUTOR = await testExecutor([openAiTokenizerResources()])
const tokenLease = EXECUTOR.acquire(
  openAiTokenizerResources().definition,
  new AbortController().signal,
)
if ('failure' in tokenLease) throw new Error(JSON.stringify(tokenLease.failure))
export const TOKENIZER = tokenLease.ok.tokenizer
afterAll(async () => {
  const released = await tokenLease.ok.release()
  if ('failure' in released) throw new Error(JSON.stringify(released.failure))
})

export const CONFIG: OpenAiFamilyConfig = {
  tokenizer: openAiTokenizerResources(),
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
  reader: { tool: 'Files', command: 'open' },
}

export const FAMILY = createOpenAiFamily(CONFIG)
export const LAB_FAMILY = defineOpenAiFamily(LAB_OWNER, LAB_RECORDS, CONFIG, labEfforts)

const LAB_NAMES: ReadonlySet<string> = new Set(LAB_RECORDS.map(record => record.name))

/** The owner a record is published under: the product family, or the records of these tests. */
export function ownerOf(record: OpenAiRecord): string {
  return LAB_NAMES.has(record.name) ? LAB_OWNER : OPENAI_OWNER
}

export function recordNamed(name: string): OpenAiRecord {
  const records: readonly OpenAiRecord[] = [...OPENAI_RECORDS, ...LAB_RECORDS]
  const record = records.find(item => item.name === name)
  if (record === undefined) throw new Error(`no record ${name}`)
  return record
}

export function chatRecordNamed(name: string): OpenAiChatRecord {
  const record = recordNamed(name)
  if ('engine' in record) throw new Error(`${name} is not a chat-completions record`)
  return record
}

export function supplierOf(record: OpenAiRecord): Supplier {
  return {
    adoption: recordAdoption(ownerOf(record), record),
    provider: recordProvider(record),
    model: record.route.model,
    credential: { layer: 'official' },
  }
}

export async function bindingOf(record: OpenAiRecord): Promise<PiChatBinding> {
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

/** The JSON value a test writes as JSON text. */
export function tree(text: string): JsonValue {
  const bound = Math.max(1, Buffer.byteLength(text))
  const read = readJsonText(text, {
    maxBytes: bound,
    maxDepth: bound,
    maxItems: bound,
    maxMembers: bound,
    maxStringLength: bound,
    maxNumberLength: bound,
  })
  if (read.kind !== 'ok') throw new Error(`not JSON: ${text}`)
  return read.value
}

export function stateBlock(id: string, payload: JsonValue, pairs: readonly string[] = []): unknown {
  return {
    kind: 'reasoning_state',
    id,
    visibility: { toHuman: false, toModel: true },
    payload,
    pairs,
  }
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
}>

export function declarationOf(record: OpenAiRecord): ReplayDeclaration {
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

export function requestJson(record: OpenAiRecord, parts: RequestParts = {}): unknown {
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
    parameterAdoptions: parameters.map(requested => ({
      supplier: supplier.adoption,
      applied: requested,
      origin: { kind: 'explicit', requested, source: SOURCE },
    })),
    source: SOURCE,
  }
}

export function fixedRequest(record: OpenAiRecord, parts: RequestParts = {}): LlmModelRequest {
  const judged = judgeModelRequest('llm', requestJson(record, parts))
  if (!('ok' in judged)) throw new Error(`test request refused: ${JSON.stringify(judged.failure)}`)
  return judged.ok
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

export function officialProfile(record: OpenAiRecord): ModelProfile<'llm'> {
  const revision = decodeRevision('1')
  if (!('ok' in revision)) throw new Error('revision')
  const input = { retryPolicy: RETRY, compactionTriggerPercent: '80' }
  const { adoption } = supplierOf(record)
  const definition = [
    ...officialOpenAiProfiles(input),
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
