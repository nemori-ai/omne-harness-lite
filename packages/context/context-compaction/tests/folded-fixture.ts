import {
  compactionGeneration,
  decodeActionId,
  decodeCompactionTaskId,
  type CompactionInput,
  type CompactionFailure,
  type CompactionOutcome,
  type CompactionRequest,
  type CompactionTaskRef,
  type VisibleHistoryEntry,
} from '@omne-harness/agent-contract'
import { sampleCompactionInput } from '@omne-harness/agent-contract/testing'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  judgeMessage,
  parseMessageId,
  parseRecordEntryRef,
  type Message,
  type RecordEntryRef,
} from '@omne-harness/message'
import {
  judgeToolDeclarations,
  type AssembledModelInput,
  type ModelInputMeter,
  type ModelPreparationResources,
} from '@omne-harness/model-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { createContextCompaction } from '../src/provider.ts'
import type { CompactionRecord, CompactionStore } from '../src/provider.ts'
import { createDefaultCompactionExecutor } from '../src/default-executor.ts'
import type { StateFoldedWzConfiguration } from '../src/default-configuration.ts'
import { compactionRequestDigest } from '../src/evidence.ts'
import { plainJson } from '../src/folded-entries.ts'
import { frozen, inputOf, readFrozen } from './frozen-inputs.ts'

export function ok<T>(value: Outcome<T, unknown>): T {
  if ('failure' in value) throw new Error(JSON.stringify(value.failure))
  return value.ok
}

const parsedTenant = tenantCodec.parse(
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000000"}',
)
if (!parsedTenant.ok) throw new Error('fixture tenant')
export const tenant = parsedTenant.value
export const access = { principal: 'caller', tenant }
export const adoption = { owner: 'test', name: 'rules', revision: '1', digest: 'a'.repeat(64) }

export function refOf(text: string): RecordEntryRef {
  const parsed = parseRecordEntryRef(text)
  if (parsed === null) throw new Error(`bad ref: ${text}`)
  return parsed
}

let messageCounter = 0
export function nextMessageId(): Message['id'] {
  messageCounter += 1
  const parsed = parseMessageId(`msg_${String(messageCounter).padStart(22, '0')}`)
  if (!parsed.ok) throw new Error('message id')
  return parsed.value
}

const visible = { toHuman: true, toModel: true }

function taggedJson(value: unknown): unknown {
  if (value === null || value === undefined) return { kind: 'null' }
  if (typeof value === 'boolean') return { kind: 'boolean', value }
  if (typeof value === 'string') return { kind: 'string', value }
  if (typeof value === 'number') return { kind: 'number', lexeme: String(value) }
  if (Array.isArray(value)) return { kind: 'array', items: value.map(taggedJson) }
  if (typeof value === 'object')
    return {
      kind: 'object',
      entries: Object.entries(value as Record<string, unknown>).map(([key, member]) => ({
        key,
        value: taggedJson(member),
      })),
    }
  return { kind: 'null' }
}

export function userMessage(text: string): Message {
  const judged = judgeMessage({
    id: nextMessageId(),
    role: 'user',
    blocks: [{ kind: 'text', id: `u${messageCounter}`, visibility: visible, text }],
  })
  if ('rejected' in judged) throw new Error(`user message: ${judged.rejected}`)
  return judged.ok
}

export function assistantMessage(
  text: string,
  calls: readonly {
    callId: string
    name: string
    arguments?: unknown
  }[] = [],
): Message {
  const blocks: unknown[] = []
  if (text.length > 0)
    blocks.push({ kind: 'text', id: `a${messageCounter}`, visibility: visible, text })
  calls.forEach((call, index) => {
    blocks.push({
      kind: 'tool_call',
      id: `c${messageCounter}_${index}`,
      visibility: visible,
      callId: call.callId,
      name: call.name,
      arguments: taggedJson(call.arguments),
    })
  })
  const judged = judgeMessage({ id: nextMessageId(), role: 'assistant', blocks })
  if ('rejected' in judged) throw new Error(`assistant message: ${judged.rejected}`)
  return judged.ok
}

export function toolMessage(callId: string, text: string): Message {
  const judged = judgeMessage({
    id: nextMessageId(),
    role: 'tool',
    blocks: [
      { kind: 'tool_result', id: `r${messageCounter}`, visibility: visible, callId },
      { kind: 'text', id: `t${messageCounter}`, visibility: visible, text },
    ],
  })
  if ('rejected' in judged) throw new Error(`tool message: ${judged.rejected}`)
  return judged.ok
}

export function reminderMessage(text: string): Message {
  const judged = judgeMessage({
    id: nextMessageId(),
    role: 'system_reminder',
    blocks: [{ kind: 'text', id: `s${messageCounter}`, visibility: visible, text }],
  })
  if ('rejected' in judged) throw new Error(`reminder message: ${judged.rejected}`)
  return judged.ok
}

export function compactionEntryMessage(
  text: string,
  covers: { from: RecordEntryRef; to: RecordEntryRef },
  retained: readonly RecordEntryRef[] = [],
): Message {
  const judged = judgeMessage({
    id: nextMessageId(),
    role: 'compaction',
    blocks: [{ kind: 'text', id: `cm${messageCounter}`, visibility: visible, text }],
    covers,
    retained,
    derivation: { owner: 'test', record: 'compaction', revision: '1', digest: 'd'.repeat(64) },
  })
  if ('rejected' in judged) throw new Error(`compaction message: ${judged.rejected}`)
  return judged.ok
}

export type Entry = Readonly<{
  ref: RecordEntryRef
  sequence: string
  message: Message
  delivered?: true
}>

export function entry(ref: string, sequence: number, message: Message): Entry {
  return { ref: refOf(ref), sequence: String(sequence), message }
}

export function pairingsOf(
  entries: readonly Entry[],
  callOwners: ReadonlyMap<string, RecordEntryRef> = new Map(),
): readonly { result: RecordEntryRef; call: RecordEntryRef | null }[] {
  const owners = new Map(callOwners)
  for (const item of entries) {
    if (item.message.role !== 'assistant') continue
    for (const block of item.message.blocks)
      if (block.kind === 'tool_call' && !owners.has(block.callId))
        owners.set(block.callId, item.ref)
  }
  const pairings: { result: RecordEntryRef; call: RecordEntryRef | null }[] = []
  for (const item of entries) {
    if (item.message.role !== 'tool') continue
    const first = item.message.blocks[0]
    if (first.kind !== 'tool_result') continue
    pairings.push({ result: item.ref, call: owners.get(first.callId) ?? null })
  }
  return pairings
}

export type InputOptions = Readonly<{
  entries: readonly Entry[]
  origin?: RecordEntryRef
  archive?: string | null
  canHandoff?: boolean
  handoffsSpent?: boolean
  protected?: readonly RecordEntryRef[]
  barriers?: readonly RecordEntryRef[]
  base?: CompactionInput['history']['base']
  pairings?: readonly { result: RecordEntryRef; call: RecordEntryRef | null }[]
  window?: number
  goalLimit?: number
  task?: string
  outputId?: Message['id']
  frame?: CompactionInput['frame']
}>

export function makeInput(options: InputOptions): {
  request: CompactionRequest
  input: CompactionInput
} {
  const baseSample = sampleCompactionInput()
  const entries: VisibleHistoryEntry[] = options.entries.map(item => ({
    ref: item.ref,
    sequence: item.sequence,
    message: item.message,
    represented: [item.message],
    ...(item.delivered && { delivered: item.delivered }),
  }))
  const logOrder = entries.map(item => item.ref)
  const origin = options.origin ?? logOrder[0]
  if (origin === undefined) throw new Error('empty input')
  const windowTokens = options.window ?? 100_000
  const profile = baseSample.target.profile
  const definition = profile.profile.definition
  const goalLimit = options.goalLimit ?? Math.floor((windowTokens * 15) / 100)
  const input: CompactionInput = {
    outputMessageId: options.outputId ?? nextMessageId(),
    history: {
      source: { owner: 'test', record: 'visible-history', revision: '1', digest: 'visible' },
      origin,
      upper: logOrder.at(-1) ?? origin,
      epoch: '7',
      base:
        options.base ??
        ({ kind: 'initial', pairings: options.pairings ?? pairingsOf(options.entries) } as const),
      entries,
      logOrder,
      barriers: [...(options.barriers ?? [])],
      protected: [...(options.protected ?? [])],
      ...(options.archive === null || options.archive === undefined
        ? {}
        : { archive: options.archive }),
      ...(options.canHandoff === undefined ? {} : { canHandoff: options.canHandoff }),
      ...(options.handoffsSpent === undefined ? {} : { handoffsSpent: options.handoffsSpent }),
    },
    frame: options.frame ?? { system: [], tools: [] },
    target: {
      profile,
      parameters: [],
      representation: adoption,
      measurement: adoption,
      goals: [{ metric: 'context-tokens', relation: 'at-most', limit: String(goalLimit) }],
    },
  }
  const resolved: CompactionInput = {
    ...input,
    target: {
      ...input.target,
      profile: {
        ...profile,
        profile: {
          ...profile.profile,
          definition: {
            ...definition,
            context: {
              ...definition.context,
              window: { ...definition.context.window, provided: String(windowTokens) },
            },
          },
        },
      },
    },
  }
  const taskId = ok(decodeCompactionTaskId(options.task ?? `task-${nextMessageId().slice(-6)}`))
  const candidate: CompactionRequest = {
    ref: {
      authority: 'compaction/test',
      tenant,
      task: taskId,
      requestDigest: 'pending',
    },
    provider: adoption,
    consumer: {
      owner: 'test',
      work: 'work',
      position: 'prepare',
      purpose: 'compaction',
    },
    preparation: ok(decodeActionId('preparation-1')),
    input: frozen(resolved),
  }
  const request: CompactionRequest = {
    ...candidate,
    ref: { ...candidate.ref, requestDigest: compactionRequestDigest(candidate) },
  }
  return { request, input: resolved }
}

/** A frame shaped as a release hands it on: its schemas are value trees, several times the JSON a model reads. */
export function releaseFrame(tools = 25): CompactionInput['frame'] {
  const field = { type: 'string', description: 'What the command works on, relative to the root.' }
  const properties = Object.fromEntries(
    Array.from({ length: 40 }, (_, index) => [`field_${index}`, field]),
  )
  const judged = judgeToolDeclarations(
    Array.from({ length: tools }, (_, index) => ({
      name: `Tool${index}`,
      description: 'Reads, writes and lists what the command names. '.repeat(12),
      argumentsSchema: taggedJson({ type: 'object', required: ['field_0'], properties }),
    })),
  )
  return { system: [], tools: ok(judged) }
}

type CountableAssembled = Pick<AssembledModelInput, 'system' | 'tools' | 'messages'>

export function countPlainTokens(assembled: CountableAssembled): number {
  let total = 0
  const add = (text: string) => {
    let ascii = 0
    let spaces = 0
    let tokens = 0
    const flushAscii = () => {
      tokens += Math.ceil(ascii / 4)
      ascii = 0
    }
    const flushSpaces = () => {
      tokens += Math.ceil(spaces / 8)
      spaces = 0
    }
    for (const char of text) {
      const code = char.codePointAt(0) ?? 0
      if (code < 128) {
        if (/[A-Za-z0-9_]/.test(char)) {
          flushSpaces()
          ascii += 1
        } else if (/\s/.test(char)) {
          flushAscii()
          spaces += 1
        } else {
          flushAscii()
          flushSpaces()
          tokens += 1
        }
      } else {
        flushAscii()
        flushSpaces()
        tokens += 1
      }
    }
    flushAscii()
    flushSpaces()
    total += tokens
  }
  for (const block of assembled.system) if (block.kind === 'text') add(block.text)
  for (const { name, description, argumentsSchema } of assembled.tools)
    add(JSON.stringify({ name, description, parameters: plainJson(argumentsSchema) }))
  for (const message of assembled.messages) {
    total += 4
    for (const block of message.blocks) {
      if (block.kind === 'text') add(block.text)
      else if (block.kind === 'tool_call') {
        add(block.name)
        add(JSON.stringify(block.arguments))
      }
    }
  }
  return Math.max(1, total)
}

export type MeterOptions = Readonly<{
  inflation?: number
  failure?: 'invalid' | 'unsupported' | 'unavailable'
  onMeasure?: (assembled: CountableAssembled) => void
  count?: (assembled: CountableAssembled) => number
}>

export function createMeter(input: CompactionInput, options: MeterOptions = {}) {
  const supplier = input.target.profile.profile.definition.suppliers[0]
  if (supplier === undefined) throw new Error('supplier')
  const basis = {
    supplier,
    meter: adoption,
    tokenization: { kind: 'not-used' as const, method: adoption },
    prompt: { kind: 'provider-private' as const, estimation: adoption },
    projection: adoption,
    mediaTransform: adoption,
    replay: adoption,
    evidence: adoption,
  }
  let measurements = 0
  const resources: ModelPreparationResources<string> = {
    acquire: async () =>
      succeed({
        release: async () => ({}),
        bindings: [
          {
            supplier: { ...supplier, credential: { layer: 'official' as const } },
            rules: {
              plan: () =>
                succeed({
                  parameters: [],
                  representation: {
                    kind: 'materialized' as const,
                    requestBytes: '100',
                    adoption,
                    tokenInput: { kind: 'null' as const },
                    media: [],
                  },
                }),
            },
            meter: {
              basis,
              measure: async (given: Parameters<ModelInputMeter['measure']>[0]) => {
                measurements += 1
                options.onMeasure?.(given.assembled)
                if (options.failure !== undefined)
                  return options.failure === 'unavailable'
                    ? fail({
                        kind: 'unavailable' as const,
                        dependency: 'meter',
                        diagnostic: 'meter away',
                      })
                    : options.failure === 'invalid'
                      ? fail({ kind: 'invalid' as const, field: 'tokenInput', reason: 'schema' })
                      : fail({
                          kind: 'unsupported' as const,
                          field: 'representation',
                          adapter: adoption,
                        })
                const raw = (options.count ?? countPlainTokens)(given.assembled)
                const amount = Math.ceil(raw * (options.inflation ?? 1))
                return succeed({
                  kind: 'complete' as const,
                  inputDigest: 'fixture',
                  counting: [basis],
                  checks: [
                    {
                      supplier: supplier.adoption,
                      metric: 'input-tokens' as const,
                      subject: 'request' as const,
                      measurement: {
                        kind: 'exact' as const,
                        amount: String(amount),
                        method: adoption,
                      },
                      limit: String(1_000_000_000),
                      constraint: { profile: adoption, upstream: { kind: 'unknown' as const } },
                    },
                  ],
                })
              },
            },
          },
        ],
      }),
  }
  return { resources, measurements: () => measurements }
}

export type RunOptions = Readonly<{
  configuration?: StateFoldedWzConfiguration
  inflation?: number
  meterFailure?: 'invalid' | 'unsupported' | 'unavailable'
  onMeasure?: (assembled: CountableAssembled) => void
  count?: (assembled: CountableAssembled) => number
  existing?: Map<string, CompactionRecord>
}>

export async function runCompaction(
  request: CompactionRequest,
  options: RunOptions = {},
): Promise<{
  outcome: CompactionOutcome | null
  failure: CompactionFailure | null
  measurements: number
}> {
  const records = options.existing ?? new Map<string, CompactionRecord>()
  const store: CompactionStore = {
    read: async ref =>
      succeed(records.get(JSON.stringify([ref.authority, ref.tenant, ref.task])) ?? null),
    async change(ref, decide) {
      const k = JSON.stringify([ref.authority, ref.tenant, ref.task])
      const result = decide(records.get(k) ?? null)
      if ('failure' in result) return result
      if (result.ok.record !== null) records.set(k, result.ok.record)
      return succeed(result.ok.value)
    },
    pending: async () => succeed({ refs: [], next: null }),
  }
  const meter = createMeter(inputOf(request), {
    ...(options.inflation === undefined ? {} : { inflation: options.inflation }),
    ...(options.meterFailure === undefined ? {} : { failure: options.meterFailure }),
    ...(options.onMeasure === undefined ? {} : { onMeasure: options.onMeasure }),
    ...(options.count === undefined ? {} : { count: options.count }),
  })
  const executor = createDefaultCompactionExecutor({
    store,
    resources: meter.resources,
    access: async () => succeed(access),
    ...(options.configuration === undefined ? {} : { configuration: options.configuration }),
  })
  const provider = createContextCompaction({
    authority: request.ref.authority,
    adoption: request.provider,
    store,
    executor,
    input: readFrozen,
    authorize: async () => succeed(undefined),
    custody: async () => succeed(undefined),
  })
  ok(await provider.service.admit({ ...access, request }))
  for (let step = 0; step < 20; step += 1) {
    const result = await provider.reconcile(request.ref)
    if ('failure' in result)
      return {
        outcome: null,
        failure: result.failure,
        measurements: meter.measurements(),
      }
    if (result.ok.phase === 'terminal')
      return {
        outcome: result.ok.outcome,
        failure: null,
        measurements: meter.measurements(),
      }
  }
  throw new Error('compaction did not settle')
}

export function generationOf(request: CompactionRequest) {
  return compactionGeneration(request.ref)
}

export const keyOf = (ref: CompactionTaskRef) =>
  JSON.stringify([ref.authority, ref.tenant, ref.task])
