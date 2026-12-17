import { describe, expect, it } from 'vitest'
import {
  judgeMessage,
  parseMessageId,
  parseRecordEntryRef,
  type Message,
} from '@omne-harness/message'
import {
  decodeModelCallId,
  type AssembledModelInput,
  type DeclaredChange,
  type LlmModelRequest,
  type WireLayer,
} from '@omne-harness/model-contract'
import { judgeModelRequest, judgeReplayDeclaration } from '@omne-harness/model-contract/provider'
import { officialProfiles } from '@omne-harness/model-host-local'
import {
  decodeCommitOrder,
  decodeHistorySequence,
  type AdoptedRequestFact,
  type HistoryRow,
  type RequestCandidate,
} from '@omne-harness/request-context-contract'
import {
  createAssemblyFixture,
  type MemoryAdoptedSource,
} from '@omne-harness/request-context-contract/testing'
import {
  relate,
  wireBlocks,
  type PiChatBinding,
  type WireBlocks,
} from '@omne-harness/pi-ai-transport'
import { releaseFamilies } from '../../src/model/families.ts'

// One real assembly per step, encoded by the three engines of the release, each through a model it serves.
const MODELS = ['anthropic/claude-haiku-5.5', 'openai/gpt-6.2-sol', 'deepseek/deepseek-v4-flash']
const ADOPTION = { owner: 'wire-prefix-chain', name: 'test', revision: '1', digest: '0'.repeat(64) }
const FAMILY = {
  limits: {
    toolArguments: {
      maxBytes: 65_536,
      maxDepth: 32,
      maxItems: 1_024,
      maxMembers: 256,
      maxStringLength: 65_536,
      maxNumberLength: 64,
    },
    maxReasoningText: 65_536,
  },
  margin: { percent: '10', source: ADOPTION },
}
const PROFILES = {
  retryPolicy: ADOPTION,
  compactionTriggerPercent: '80',
  updatedAt: '2026-12-08T00:00:00Z',
}
// Encoding reads no tokens: the tokenizer a binding leases is never used here.
const EXECUTOR = {
  acquire: () => ({
    ok: { tokenizer: {} as never, release: async () => ({ ok: undefined }) },
  }),
} as never
const families = releaseFamilies(
  {
    openai: FAMILY,
    anthropic: FAMILY,
    qwen: FAMILY,
    kimi: FAMILY,
    deepseek: FAMILY,
    glm: FAMILY,
    minimax: FAMILY,
    xiaomi: FAMILY,
    google: FAMILY,
    xai: FAMILY,
  },
  EXECUTOR,
)

type Engine = Readonly<{
  model: string
  binding: PiChatBinding
  fix(assembled: AssembledModelInput): LlmModelRequest
}>

async function engineOf(model: string): Promise<Engine> {
  const definition = officialProfiles(PROFILES).find(
    each => each.kind === 'llm' && each.suppliers[0].model === model,
  )
  if (definition?.kind !== 'llm') throw new Error(`the release has no profile of ${model}`)
  const [declared] = definition.suppliers
  const { replay, ...route } = declared
  const supplier = { ...route, credential: { layer: 'official' as const } }
  const acquired = await families.acquire(supplier, new AbortController().signal)
  if (!('ok' in acquired) || !('encode' in acquired.ok))
    throw new Error(`no chat binding of ${model}: ${JSON.stringify(acquired)}`)
  const declaration = judgeReplayDeclaration({ ...supplier, replay: replay ?? {} }, 0)
  if (!('ok' in declaration)) throw new Error(`declaration of ${model}`)
  const fix = (assembled: AssembledModelInput): LlmModelRequest => {
    const { system, messages, tools, toolChoice, followUp, change, continues } = assembled
    const judged = judgeModelRequest('llm', {
      kind: 'llm',
      profile: ADOPTION,
      suppliers: [supplier],
      fallback: false,
      retryPolicy: ADOPTION,
      parameters: [],
      system,
      messages,
      tools,
      toolChoice,
      declarations: [declaration.ok],
      representation: definition.representation,
      parameterAdoptions: [],
      source: ADOPTION,
      chain:
        continues === null
          ? { followUp, change }
          : { followUp, change, continues, basis: { kind: 'unreadable' } },
    })
    if (!('ok' in judged))
      throw new Error(`fixed request of ${model}: ${JSON.stringify(judged.failure)}`)
    if (judged.ok.kind !== 'llm') throw new Error('a chat request')
    return judged.ok
  }
  return { model, binding: acquired.ok, fix }
}

function wireOf(engine: Engine, request: LlmModelRequest): WireBlocks {
  const encoded = engine.binding.encode({
    request,
    media: [],
    declaration: request.declarations[0],
    unaccepted: [],
  })
  if (!('ok' in encoded)) throw new Error(`${engine.model}: ${JSON.stringify(encoded.failure)}`)
  const wire = wireBlocks(encoded.ok.body)
  if (wire === null) throw new Error(`${engine.model}: the body has no conversation`)
  return wire
}

const LAYERS_OF: Readonly<Record<DeclaredChange, readonly WireLayer[]>> = {
  none: [],
  'tool-set': ['tools', 'system', 'history'],
  'system-prompt': ['system', 'history'],
  compaction: ['history'],
  extension: ['history'],
  withdrawn: ['history'],
}

function next(seed: { value: number }, below: number): number {
  seed.value = (Math.imul(seed.value, 1664525) + 1013904223) >>> 0
  return seed.value % below
}

function messageOf(role: 'user' | 'assistant' | 'system_reminder', index: number, text: string) {
  const id = parseMessageId(`msg_${String(index).padStart(22, 'm')}`)
  if (!id.ok) throw new Error('message id')
  const judged = judgeMessage({
    role,
    id: id.value,
    blocks: [
      { kind: 'text', id: `b${String(index)}`, visibility: { toHuman: true, toModel: true }, text },
    ],
  })
  if ('rejected' in judged) throw new Error(judged.rejected)
  return judged.ok as Message
}

function rowOf(index: number, message: Message): HistoryRow {
  const seq = decodeHistorySequence(String(index))
  const entry = parseRecordEntryRef(`entry:${String(index)}`)
  if (!('ok' in seq) || entry === null) throw new Error('row')
  return {
    seq: seq.ok,
    entry,
    message,
    bytes: '1',
    prefixDigest: `chain:${String(index)}`,
  } as HistoryRow
}

/** A session that grows by turns, a reminder now and then, and the prompt section replaced now and then.
 * Each request ends with a user message, as every request of the main loop does. */
function session(seed: { value: number }, turns: number) {
  const rows: HistoryRow[] = []
  const asks: number[] = []
  const add = (role: 'user' | 'assistant' | 'system_reminder') =>
    rows.push(
      rowOf(rows.length, messageOf(role, rows.length, `${role} ${String(next(seed, 1000))}`)),
    )
  add('user')
  asks.push(0)
  for (let turn = 1; turn < turns; turn += 1) {
    add('assistant')
    if (next(seed, 3) === 0) add('system_reminder')
    add('user')
    asks.push(rows.length - 1)
  }
  const prompts = asks.map(() => next(seed, 5) === 0)
  return { rows, asks, prompts }
}

function section(template: string, revision: string) {
  return {
    contributions: [
      {
        kind: 'section' as const,
        name: 'guide',
        scope: null,
        source: ADOPTION,
        revision,
        order: '1',
        uses: [],
        template,
      },
    ],
    digest: `prompt:${revision}`,
    generation: null,
  }
}

type Breach = Readonly<{ step: number; model: string; declared: DeclaredChange; layer: string }>

/** Steps a session through the assembly, encodes each request, and lists every unexplained break of the wire prefix. */
async function breaches(
  engines: readonly Engine[],
  seed: number,
  tamper: (assembled: AssembledModelInput, step: number) => AssembledModelInput = a => a,
): Promise<Readonly<{ found: readonly Breach[]; seen: ReadonlySet<string> }>> {
  const draw = { value: seed }
  const { rows, asks, prompts } = session(draw, 10)
  const f = createAssemblyFixture({ rows })
  const adopted = (f.sources as unknown as { adopted: MemoryAdoptedSource<string> }).adopted
  const previous = new Map<string, WireBlocks>()
  const found: Breach[] = []
  const seen = new Set<string>()
  let revision = 1
  for (const [step, ask] of asks.entries()) {
    const history = f.sources.values().history
    const last = rows[ask]
    if (last === undefined) break
    f.sources.update('history', {
      ...history,
      evidence: { ...history.evidence, upper: { kind: 'entry', seq: last.seq } },
    })
    if (prompts[step] === true) {
      revision += 1
      const prompt = f.sources.values().prompt
      f.sources.update('prompt', {
        ...prompt,
        promptContributions: section(`guide ${String(revision)}`, String(revision)),
      })
    }
    const result = await f.operations().assemble(f.call)
    if (result.kind !== 'candidate-before-extension' && result.kind !== 'candidate-fixable')
      throw new Error(`step ${String(step)}: ${result.kind}`)
    const candidate: RequestCandidate = result.candidate
    const assembled = tamper(candidate.assembled, step)
    for (const engine of engines) {
      const wire = wireOf(engine, engine.fix(assembled))
      const before = previous.get(engine.model)
      previous.set(engine.model, wire)
      if (before === undefined) continue
      const relation = relate({ kind: 'known', prefix: before.summary, sentAt: null }, wire)
      seen.add(
        `${relation.kind} ${relation.kind === 'diverges' ? relation.layer : ''} ${assembled.change}`,
      )
      if (relation.kind === 'diverges' && !LAYERS_OF[assembled.change].includes(relation.layer))
        found.push({ step, model: engine.model, declared: assembled.change, layer: relation.layer })
    }
    const call = decodeModelCallId(`mcall_step${String(step)}`)
    const order = decodeCommitOrder(String(step))
    if (!('ok' in call) || !('ok' in order)) throw new Error('adopted')
    const fact: AdoptedRequestFact = {
      coverage: candidate.coverage,
      target: f.target,
      call: { tenant: f.target.tenant, call: call.ok },
      candidate: candidate.candidate,
      order: order.ok,
      committed: { owner: 'test', record: `step${String(step)}`, revision: '1', digest: 'd' },
      continuation: null,
    }
    adopted.set(fact)
  }
  return { found, seen }
}

describe('the wire prefix of a session, through the real assembly and the three engines', () => {
  it('begins with the request before it, or the assembly states a reason that allows the change', async () => {
    const engines = await Promise.all(MODELS.map(engineOf))
    expect(new Set(engines.map(engine => engine.binding.endpoint))).toEqual(
      new Set(['messages', 'responses', 'chat-completions']),
    )
    const seeds = Array.from({ length: 40 }, (_, index) => 2096 + index)
    const runs = await Promise.all(seeds.map(seed => breaches(engines, seed)))
    const seen = new Set(runs.flatMap(run => [...run.seen]))
    console.log(`wire prefix chain: ${String(seeds.length)} sessions; seen ${[...seen].join(', ')}`)
    expect(runs.flatMap(run => run.found)).toEqual([])
    // Both kinds of step happened: a turn added to the history, and a prompt section replaced.
    expect(seen).toContain('extends  none')
    expect(seen).toContain('diverges system system-prompt')
  })

  it('catches a value that changes with every request put into the system prompt behind the assembly', async () => {
    const engines = await Promise.all(MODELS.map(engineOf))
    const stamped = (assembled: AssembledModelInput, step: number): AssembledModelInput => ({
      ...assembled,
      system: [
        ...assembled.system,
        {
          kind: 'text',
          id: 'stamp',
          visibility: { toHuman: false, toModel: true },
          text: `now ${String(step)}`,
        },
      ] as AssembledModelInput['system'],
    })
    const { found } = await breaches(engines, 2096, stamped)
    expect(new Set(found.map(breach => `${breach.model} ${breach.layer}`))).toEqual(
      new Set(MODELS.map(model => `${model} system`)),
    )
  })
})
