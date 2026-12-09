import { createTiktokenExecutor, type TiktokenResources } from '@omne-harness/tokenizer-tiktoken'
import { createHash } from 'node:crypto'
import {
  decodeRevision,
  type Adoption,
  type LlmModelRequest,
  type ModelBlock,
  type ModelProfile,
  type ModelProfileDefinition,
  type Parameter,
  type ReplayDeclaration,
  type Supplier,
} from '@omne-harness/model-contract'
import {
  judgeModelRequest,
  judgeReplayDeclaration,
  type IndependentModelFact,
  type TransportFact,
} from '@omne-harness/model-contract/provider'
import { parseMessageId, type Message } from '@omne-harness/message'
import { executeModel } from '@omne-harness/model'
import {
  composeFamilies,
  createNetworkResources,
  createPiTransport,
  type NetworkResources,
  type PiChatBinding,
  type PiFamily,
  type PiTransport,
  type ProxyConfig,
} from '@omne-harness/pi-ai-transport'
import { assembleStream } from '@omne-harness/stream-arrival'

const OPENROUTER_CHAT = 'https://openrouter.ai/api/v1/chat/completions'
const END_MARKER = '[DONE]'
const OPENROUTER_MESSAGES = 'https://openrouter.ai/api/v1/messages'

export function proxyFromEnvironment(): ProxyConfig {
  const url = process.env.HTTPS_PROXY
  if (url === undefined || url === '')
    throw new Error(
      'HTTPS_PROXY is not set: the examples send through a proxy that adds the credential',
    )
  const bypass = (process.env.NO_PROXY ?? '')
    .split(',')
    .map(entry => entry.trim())
    .filter(entry => entry !== '')
  return { url, bypass }
}

export function exampleAdoption(name: string): Adoption {
  return {
    owner: 'pi-ai-examples',
    name,
    revision: '1',
    digest: createHash('sha256').update(name).digest('hex'),
  }
}

export const SOURCE = exampleAdoption('source')
export const RETRY_POLICY = exampleAdoption('retry-policy')

export function profileOf(
  definitions: readonly ModelProfileDefinition<'llm'>[],
  model: string,
): ModelProfile<'llm'> {
  const definition = definitions.find(item => item.suppliers[0].model === model)
  if (definition === undefined) throw new Error(`no official profile for ${model}`)
  const revision = decodeRevision('1')
  if (!('ok' in revision)) throw new Error('the profile revision does not decode')
  return {
    identity: { kind: 'llm', scope: { kind: 'factory' }, route: model },
    adoption: exampleAdoption(`profile ${model}`),
    revision: revision.ok,
    updatedAt: '2026-10-22T00:00:00Z',
    availability: 'active',
    definition,
  }
}

export function supplierOf(profile: ModelProfile<'llm'>): Supplier {
  const declared = profile.definition.suppliers[0]
  return {
    adoption: declared.adoption,
    provider: declared.provider,
    model: declared.model,
    credential: { layer: 'official' },
  }
}

export function declarationOf(profile: ModelProfile<'llm'>): ReplayDeclaration {
  const declared = judgeReplayDeclaration(profile.definition.suppliers[0], 0)
  if (!('ok' in declared)) throw new Error(`replay declaration: ${declared.failure.reason}`)
  return declared.ok
}

export type RoundInput = Readonly<{
  system: readonly unknown[]
  messages: readonly unknown[]
  tools: readonly unknown[]
  toolChoice: 'none' | 'auto'
  parameters: readonly Parameter[]
}>

function judged(value: unknown): LlmModelRequest {
  const request = judgeModelRequest('llm', value)
  if (!('ok' in request))
    throw new Error(`the request is refused: ${JSON.stringify(request.failure)}`)
  return request.ok
}

export async function fixRequest(
  families: readonly PiFamily<PiChatBinding>[],
  profile: ModelProfile<'llm'>,
  input: RoundInput,
): Promise<LlmModelRequest> {
  const supplier = supplierOf(profile)
  const base = {
    kind: 'llm',
    profile: profile.adoption,
    suppliers: [supplier],
    fallback: false,
    retryPolicy: profile.definition.retryPolicy,
    system: input.system,
    messages: input.messages,
    tools: input.tools,
    toolChoice: input.toolChoice,
    declarations: [declarationOf(profile)],
    source: SOURCE,
  }
  const draft = judged({
    ...base,
    parameters: [],
    representation: profile.definition.representation,
    parameterAdoptions: [],
  })
  const acquired = await composeFamilies(families).acquire(supplier, new AbortController().signal)
  if (!('ok' in acquired)) throw new Error(`acquire: ${JSON.stringify(acquired.failure)}`)
  const binding = acquired.ok
  try {
    const plan = binding.rules.plan({
      profile,
      supplier,
      assembled: {
        system: draft.system,
        messages: draft.messages,
        tools: draft.tools,
        toolChoice: draft.toolChoice,
        parameters: input.parameters,
        representation: profile.definition.representation,
        source: SOURCE,
      },
    })
    if (!('ok' in plan)) throw new Error(`plan: ${JSON.stringify(plan.failure)}`)
    for (const adoption of plan.ok.parameters) {
      const applied = show(adoption.applied)
      const requested =
        adoption.origin.kind === 'explicit' ? show(adoption.origin.requested) : 'a default'
      console.log(
        `parameter: ${applied}${requested === applied ? '' : ` (requested ${requested})`}`,
      )
    }
    return judged({
      ...base,
      parameters: input.parameters,
      representation: plan.ok.representation.adoption,
      parameterAdoptions: plan.ok.parameters,
    })
  } finally {
    await binding.release()
  }
}

function show(parameter: Parameter): string {
  return parameter.kind === 'extension'
    ? `extension ${parameter.definition.name}`
    : `${parameter.kind} ${JSON.stringify(parameter.value)}`
}

export type OpenTransport = Readonly<{ transport: PiTransport; network: NetworkResources }>

export function openTransport(families: readonly PiFamily[]): OpenTransport {
  const network = createNetworkResources({
    maxConnections: 1,
    idleConnectionTimeoutMs: 60_000,
    proxy: proxyFromEnvironment(),
  })
  const transport = createPiTransport({
    now: () =>
      /* wall-clock: clock-source -- an example run has no clock of Model: the system one ages its marks */ Date.now(),
    network,
    families: composeFamilies(families),
    routes: {
      openrouter: {
        endpoints: {
          'chat-completions': { url: OPENROUTER_CHAT, endMarker: END_MARKER },
          messages: { url: OPENROUTER_MESSAGES, endMarker: null },
        },
        accounting: { place: 'openrouter', costUnit: 'openrouter-credit' },
        auth: { kind: 'bearer', item: 'apiKey' },
      },
    },
    credential: { read: () => new Map([['apiKey', 'placeholder']]) },
    limits: {
      connectTimeoutMs: 30_000,
      maxErrorBodyBytes: 4_096,
      maxEventBytes: 1_048_576,
      json: {
        maxBytes: 1_048_576,
        maxDepth: 64,
        maxItems: 4_096,
        maxMembers: 1_024,
        maxStringLength: 1_048_576,
        maxNumberLength: 64,
      },
    },
  })
  return { transport, network }
}

export async function closeTransport(open: OpenTransport): Promise<void> {
  await open.transport.close()
  await open.network.close()
}

export type RoundResult = Readonly<{
  facts: readonly TransportFact[]
  completed: boolean
  states: number
}>

export async function executeOnce(
  open: OpenTransport,
  request: LlmModelRequest,
): Promise<RoundResult> {
  const facts: TransportFact[] = []
  let ending: IndependentModelFact | undefined
  for await (const fact of executeModel(
    request,
    open.transport.transport,
    new AbortController().signal,
  )) {
    if (fact.kind === 'ended' || fact.kind === 'not-started') ending = fact
    if (fact.kind !== 'not-started') facts.push(fact)
  }
  const sealed = sealedBlocks(facts).map(item => item.block)
  const text = sealed.flatMap(block => (block.kind === 'text' ? [block.text] : [])).join('')
  console.log(`text: ${JSON.stringify(text)}`)
  console.log(`thinking blocks: ${sealed.filter(block => block.kind === 'thinking').length}`)
  console.log(`tool calls: ${sealed.filter(block => block.kind === 'tool_call').length}`)
  const states = sealed.filter(block => block.kind === 'reasoning_state').length
  console.log(
    `reasoning state: ${states > 0 ? `yes (${states} part${states === 1 ? '' : 's'})` : 'no'}`,
  )
  for (const fact of facts) {
    if (fact.kind === 'diagnostic') console.log(`diagnostic: ${JSON.stringify(fact.value)}`)
    if (fact.kind === 'account') {
      const usage = fact.value.usage
        .map(item => `${item.name}=${item.state === 'unknown' ? 'unknown' : item.lexeme}`)
        .join(' ')
      const cost = fact.value.cost
        .map(item => `${item.state === 'unknown' ? 'unknown' : item.lexeme} ${item.unit}`)
        .join(' ')
      console.log(`usage: ${usage}`)
      console.log(`cost: ${cost === '' ? 'none reported' : cost}`)
      console.log(`place: ${fact.value.place}`)
    }
  }
  if (ending === undefined) throw new Error('the execution gave no terminal fact')
  console.log(`termination: ${terminationOf(ending)}`)
  const completed = ending.kind === 'ended' && ending.termination.kind === 'completed'
  if (!completed) process.exitCode = 1
  return { facts, completed, states }
}

function terminationOf(fact: IndependentModelFact): string {
  if (fact.kind === 'not-started')
    return fact.reason === 'rejected'
      ? `not-started rejected ${JSON.stringify(fact.failure)}`
      : 'not-started cancelled'
  if (fact.kind !== 'ended') return fact.kind
  const termination = fact.termination
  switch (termination.kind) {
    case 'completed':
      return `completed ${termination.reason}`
    case 'failed':
      return `failed ${termination.fault.cause} ${termination.fault.diagnostic}`
    case 'interrupted':
      return 'interrupted'
    default:
      return JSON.stringify(termination)
  }
}

type Sealed = Readonly<{ index: bigint; block: ModelBlock }>

function sealedBlocks(facts: readonly TransportFact[]): readonly Sealed[] {
  return facts
    .flatMap(fact =>
      fact.kind === 'block-seal' ? [{ index: BigInt(fact.index), block: fact.block }] : [],
    )
    .toSorted((left, right) => (left.index < right.index ? -1 : left.index > right.index ? 1 : 0))
}

function headOf(block: ModelBlock): object {
  switch (block.kind) {
    case 'text':
    case 'thinking': {
      const { text: _text, ...head } = block
      return head
    }
    case 'tool_call': {
      const { arguments: _arguments, ...head } = block
      return head
    }
    default: {
      if ('inline' in block) {
        const { inline: _inline, ...head } = block
        return head
      }
      return { kind: block.kind, id: block.id, visibility: block.visibility }
    }
  }
}

export function assembleReply(
  id: string,
  facts: readonly TransportFact[],
  replay: Readonly<{ scope: string; format: string; prefix: string }>,
): Message {
  const target = parseMessageId(id)
  if (!target.ok) throw new Error(`message id ${id}: ${target.error}`)
  const sealed = sealedBlocks(facts)
  const steps: unknown[] = []
  for (const { index, block } of sealed) {
    const at = String(index)
    steps.push({ step: 'open', index: at, mode: 'replace', head: headOf(block) })
    if (block.kind === 'text' || block.kind === 'thinking')
      steps.push({ step: 'fill', index: at, seq: '0', chunk: block.text })
    steps.push({ step: 'close', index: at, block })
  }
  const next = sealed.length === 0 ? 0n : (sealed.at(-1)?.index ?? 0n) + 1n
  const reasons = sealed.some(
    item => item.block.kind === 'reasoning_state' || item.block.kind === 'thinking',
  )
  steps.push({ step: 'finish', index: String(next), ...(reasons ? { replay } : {}) })
  const result = assembleStream({ target: { id: target.value, role: 'assistant' }, steps })
  if ('rejected' in result)
    throw new Error(
      `assembly refused at step ${result.at}: ${result.rejected} ${result.detail ?? ''}`,
    )
  const assembly = result.ok
  if (assembly.phase !== 'ended' || assembly.terminal.kind !== 'complete')
    throw new Error('the assembly did not complete')
  return assembly.terminal.message
}

export async function openTokenizerExecutor(resources: readonly TiktokenResources[]) {
  const created = await createTiktokenExecutor({
    resources,
    limits: {
      workers: 1,
      maxLeases: 256,
      maxQueuedJobs: 32,
      maxQueuedBytes: 32 * 1024 * 1024,
      maxInputBytes: 8 * 1024 * 1024,
      maxLeaseQueuedJobs: 4,
      maxCacheBytes: 2 * 1024 * 1024,
      maxCacheEntries: 8192,
      maxLeaseCacheBytes: 256 * 1024,
      maxLeaseCacheEntries: 2048,
      maxPieceBytes: 4096,
      jobTimeoutMs: 10000,
      maxWorkerOldSpaceMb: 128,
      maxReplacementsPerMinute: 2,
      cancellationGraceMs: 25,
    },
  })
  if ('failure' in created) throw new Error(JSON.stringify(created.failure))
  return created.ok
}
