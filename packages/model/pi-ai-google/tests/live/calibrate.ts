// Encodes typical requests with the bound record, counts them with its meter and sends the body,
// so that the residual of the cold estimate is measured on what the engine writes. Run:
//   node --conditions=source --experimental-strip-types tests/live/calibrate.ts <origin> <model>
import { createHash } from 'node:crypto'
import { writeJsonText } from '@omne-harness/json-text'
import type { LlmModelRequest, ModelProfile } from '@omne-harness/model-contract'
import { decodeRevision } from '@omne-harness/model-contract'
import { judgeModelRequest, judgeReplayDeclaration } from '@omne-harness/model-contract/provider'
import { composeFamilies, recordAdoption, recordProvider } from '@omne-harness/pi-ai-transport'
import { componentAdoption } from '@omne-harness/pi-ai-transport/family-kit'
import { TEST_EXECUTOR_LIMITS } from '@omne-harness/pi-ai-transport/testing'
import { openAiTokenizerResources } from '@omne-harness/pi-ai-openai'
import { createTiktokenExecutor } from '@omne-harness/tokenizer-tiktoken'
import { createGoogleFamily } from '../../src/family.ts'
import { GOOGLE_OWNER } from '../../src/owner.ts'
import { officialGoogleProfiles } from '../../src/profiles.ts'
import { GOOGLE_RECORDS } from '../../src/records.ts'

const [origin, model] = process.argv.slice(2)
const found = GOOGLE_RECORDS.find(candidate => candidate.name === model)
if (origin === undefined || found === undefined)
  throw new Error('usage: calibrate.ts <origin> <model of a current record>')
const record = found

const adoption = (name: string) => ({
  owner: 'pi-ai-google-calibration',
  name,
  revision: '1',
  digest: 'a'.repeat(64),
})
const shown = { toHuman: true, toModel: true }
const text = (value: string) => ({ kind: 'string', value })
const schema = {
  kind: 'object',
  entries: [
    { key: 'type', value: text('object') },
    {
      key: 'properties',
      value: {
        kind: 'object',
        entries: [
          {
            key: 'city',
            value: { kind: 'object', entries: [{ key: 'type', value: text('string') }] },
          },
        ],
      },
    },
    { key: 'required', value: { kind: 'array', items: [text('city')] } },
  ],
}
const weather = {
  name: 'get_weather',
  description: 'Read the current weather of one city.',
  argumentsSchema: schema,
}
const time = {
  name: 'get_time',
  description: 'Read the current local time of one city.',
  argumentsSchema: schema,
}

const supplier = {
  adoption: recordAdoption(GOOGLE_OWNER, record),
  provider: recordProvider(record),
  model: record.route.model,
  credential: { layer: 'official' },
}
const declared = judgeReplayDeclaration(
  { provider: supplier.provider, model: supplier.model, replay: record.replay.declaration },
  0,
)
if (!('ok' in declared)) throw new Error('declaration')
const declaration = declared.ok

type Case = Readonly<{ system?: string; user: string; tools?: readonly unknown[]; effort?: string }>
const CASES: Readonly<Record<string, Case>> = {
  'meter-plain': { user: 'Reply with the single word: ok' },
  'meter-system': {
    system: 'Answer briefly. Call tools one at a time.',
    user: 'Reply with the single word: ok',
  },
  'meter-code': {
    user: 'Explain this code:\n```ts\nexport const add = (a: number, b: number) => a + b\n```',
  },
  'meter-zh': { user: '请用一句话说明为什么天空是蓝色的，并给出一个日常例子。' },
  'meter-tool': { user: 'What is the weather in Oslo? Use the tool.', tools: [weather] },
  'meter-tools-two': { user: 'What is the weather in Oslo? Use the tool.', tools: [weather, time] },
  'meter-effort-high': {
    system: 'Answer briefly. Call tools one at a time.',
    user: 'How many positive integers below 1000 are divisible by 3 or by 7 but not by both?',
    tools: [weather],
    effort: 'high',
  },
}

function requestOf(input: Case): LlmModelRequest {
  const parameters = [
    { kind: 'max-output-tokens', value: '256' },
    ...(input.effort === undefined ? [] : [{ kind: 'reasoning-effort', value: input.effort }]),
  ]
  const judged = judgeModelRequest('llm', {
    kind: 'llm',
    profile: adoption('profile'),
    suppliers: [supplier],
    fallback: false,
    retryPolicy: adoption('retry'),
    parameters,
    system:
      input.system === undefined
        ? []
        : [{ kind: 'text', id: 's1', visibility: shown, text: input.system }],
    messages: [
      {
        id: 'msg_u100000000000000000000',
        role: 'user',
        blocks: [{ kind: 'text', id: 'b1', visibility: shown, text: input.user }],
      },
    ],
    tools: input.tools ?? [],
    toolChoice: 'auto',
    declarations: [declaration],
    representation: componentAdoption(GOOGLE_OWNER, record, 'representation'),
    parameterAdoptions: parameters.map(parameter => ({
      supplier: supplier.adoption,
      applied: parameter,
      origin: { kind: 'explicit', requested: parameter, source: adoption('source') },
    })),
    source: adoption('source'),
  })
  if (!('ok' in judged)) throw new Error(JSON.stringify(judged.failure))
  return judged.ok
}

const executor = await createTiktokenExecutor({
  resources: [openAiTokenizerResources()],
  limits: TEST_EXECUTOR_LIMITS,
})
if ('failure' in executor) throw new Error(JSON.stringify(executor.failure))
const family = createGoogleFamily({
  tokenizer: openAiTokenizerResources(),
  executor: executor.ok,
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
  margin: { percent: '10', source: adoption('margin') },
})
const revision = decodeRevision('1')
if (!('ok' in revision)) throw new Error('revision')

const calibration: unknown[] = []
const samples: Record<string, unknown> = {}
for (const [name, shape] of Object.entries(CASES)) {
  const request = requestOf(shape)
  const acquired = await composeFamilies([family]).acquire(
    request.suppliers[0],
    new AbortController().signal,
  )
  if (!('ok' in acquired)) throw new Error(JSON.stringify(acquired.failure))
  const binding = acquired.ok
  const definition = officialGoogleProfiles({
    retryPolicy: request.retryPolicy,
    compactionTriggerPercent: '80',
  }).find(candidate => candidate.suppliers[0].model === record.route.model)
  if (definition === undefined) throw new Error('profile')
  const profile: ModelProfile<'llm'> = {
    identity: { kind: 'llm', scope: { kind: 'factory' }, route: record.route.model },
    adoption: request.profile,
    revision: revision.ok,
    updatedAt: '2026-12-19T00:00:00Z',
    availability: 'active',
    definition,
  }
  const planned = binding.rules.plan({
    profile,
    supplier: request.suppliers[0],
    assembled: request,
  })
  if (!('ok' in planned)) throw new Error(JSON.stringify(planned.failure))
  const measured = await binding.meter.measure({
    profile: profile.adoption,
    supplier: definition.suppliers[0],
    context: definition.context,
    limits: definition.limits,
    assembled: request,
    parameters: planned.ok.parameters,
    representation: { ...planned.ok.representation, media: [] },
  })
  if (!('ok' in measured)) throw new Error(JSON.stringify(measured.failure))
  const input = measured.ok.checks.find(check => check.metric === 'input-tokens')
  if (input?.measurement.kind !== 'estimate') throw new Error('no estimate')
  const counted = Number(input.measurement.amount) - Number(record.meter.coldRequestTokens)
  const encoded = binding.encode({
    request,
    media: [],
    declaration: request.declarations[0],
    unaccepted: [],
  })
  if (!('ok' in encoded)) throw new Error(JSON.stringify(encoded.failure))
  const body = JSON.parse(writeJsonText(encoded.ok.body)) as Record<string, unknown>
  const sent = JSON.stringify({ ...body, stream: false })
  const response = await fetch(new URL('/api/v1/chat/completions', origin), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: sent,
  })
  const answer = await response.text()
  const json = JSON.parse(answer) as { usage?: { prompt_tokens: number; cost?: number } }
  await binding.release()
  const upstream = json.usage?.prompt_tokens
  if (response.status !== 200 || upstream === undefined)
    throw new Error(`${name}: ${answer.slice(0, 300)}`)
  calibration.push({ name, upstream, counted })
  samples[name] = {
    requireParameters: false,
    requestSha256: createHash('sha256').update(sent).digest('hex'),
    responseSha256: createHash('sha256').update(answer).digest('hex'),
    status: response.status,
    usage: json.usage,
  }
  console.error(name, upstream, counted, upstream - counted)
}
await executor.ok.close()
console.log(JSON.stringify({ calibration, samples }, null, 2))
