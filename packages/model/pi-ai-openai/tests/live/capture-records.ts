// Captures one real stream per current record that names its sources, on its own interface, into
// tests/fixtures/records/<name>/<revision>/:
// request.json (the request and the body the engine writes), stream.sse (the gateway's bytes as
// they arrived) and facts.json (what the engine decodes from them). It sends through a local
// forwarder that adds the credential, so no key is read here. Run from this package:
//   NODE_EXTRA_CA_CERTS=<ca.crt> node --conditions=source --experimental-strip-types \
//     tests/live/capture-records.ts <forwarder origin> [<record name>...]
// With --replay instead of an origin it sends nothing: it rewrites request.json and facts.json
// from the stream already captured, and refuses when the body differs from the one sent.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type { Adoption, LlmModelRequest } from '@omne-harness/model-contract'
import { judgeModelRequest, judgeReplayDeclaration } from '@omne-harness/model-contract/provider'
import {
  recordAdoption,
  recordProvider,
  type PiMaterializedMedia,
} from '@omne-harness/pi-ai-transport'
import { bindChatCompletions } from '@omne-harness/pi-ai-transport/chat-completions'
import { bindResponses } from '@omne-harness/pi-ai-transport/responses'
import { fixtureDirectory, replayStream } from '@omne-harness/pi-ai-transport/testing'
import { componentAdoption } from '@omne-harness/pi-ai-transport/family-kit'
import { OPENAI_OWNER } from '../../src/owner.ts'
import type { OpenAiRecord } from '../../src/record.ts'
import { OPENAI_RECORDS } from '../../src/records.ts'
import { hooksOf } from '../../src/rules.ts'
import { BEEPS, BEEPS_FACTS, BEEPS_REF, CLIP_REF } from '../support/beeps.ts'

const ROOT = fileURLToPath(new URL('../fixtures/records/', import.meta.url))
const ALL: readonly OpenAiRecord[] = OPENAI_RECORDS
const RECORDS = ALL.filter(record => record.provenance !== undefined)
const TEST_ADOPTION = (name: string): Adoption => ({
  owner: 'pi-ai-openai-tests',
  name,
  revision: '1',
  digest: 'a'.repeat(64),
})
const LIMITS = {
  toolArguments: {
    maxDepth: 32,
    maxItems: 1024,
    maxMembers: 256,
    maxNumberLength: 64,
  },
}
const text = (value: string) => ({ kind: 'string', value })
const WEATHER_SCHEMA = {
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
const shown = { toHuman: true, toModel: true }

// A record that takes speech is sent a recording, and the city it asks the weather of depends on
// what is heard.
const TOOL_TASK =
  'Work out how many positive integers below 100 are divisible by 3 or by 7 but not by both. If the count is even, get the weather of Oslo, otherwise of Lima. Use the tool.'
const VOICE_TASK =
  'Listen to the recording. If it has exactly three beeps, get the weather of Oslo, otherwise of Lima. Use the tool.'
// A record that reads video is also sent a clip, and the city depends on what it shows.
const VIDEO_TASK =
  'Listen to the recording and read the video. If the recording has exactly three beeps and the video opens on a red screen, get the weather of Oslo, otherwise of Lima. Use the tools.'
const OBJECT_SCHEMA = { kind: 'object', entries: [{ key: 'type', value: text('object') }] }

function takesVoice(record: OpenAiRecord): boolean {
  return 'engine' in record && record.wire.voice !== undefined
}

function readsVideo(record: OpenAiRecord): boolean {
  return 'engine' in record && record.wire.video !== undefined
}

function userBlocks(record: OpenAiRecord): readonly unknown[] {
  if (!takesVoice(record)) return [{ kind: 'text', id: 'b1', visibility: shown, text: TOOL_TASK }]
  const voice = {
    kind: 'voice',
    id: 'b0',
    visibility: shown,
    ref: BEEPS_REF,
    transcript: null,
    facts: BEEPS_FACTS,
  }
  if (!readsVideo(record))
    return [voice, { kind: 'text', id: 'b1', visibility: shown, text: VOICE_TASK }]
  const clip = { kind: 'file', id: 'b2', visibility: shown, ref: CLIP_REF, transcript: null }
  return [voice, clip, { kind: 'text', id: 'b1', visibility: shown, text: VIDEO_TASK }]
}

function mediaOf(record: OpenAiRecord): readonly PiMaterializedMedia[] {
  return takesVoice(record) ? [BEEPS] : []
}

function requestOf(record: OpenAiRecord): Readonly<{
  plain: Record<string, unknown>
  request: LlmModelRequest
}> {
  const adoption = recordAdoption(OPENAI_OWNER, record)
  const supplier = {
    adoption,
    provider: recordProvider(record),
    model: record.route.model,
    credential: { layer: 'official' },
  }
  const declared = judgeReplayDeclaration(
    { provider: supplier.provider, model: supplier.model, replay: record.replay.declaration },
    0,
  )
  if (!('ok' in declared)) throw new Error(`${record.name}: declaration`)
  const parameters = [
    { kind: 'max-output-tokens', value: '1024' },
    { kind: 'reasoning-effort', value: 'high' },
  ]
  const plain = {
    kind: 'llm',
    profile: TEST_ADOPTION('profile'),
    suppliers: [supplier],
    fallback: false,
    retryPolicy: TEST_ADOPTION('retry'),
    parameters,
    system: [
      {
        kind: 'text',
        id: 's1',
        visibility: shown,
        text: 'Answer briefly. Call tools one at a time.',
      },
    ],
    messages: [
      {
        id: 'msg_u100000000000000000000',
        role: 'user',
        blocks: userBlocks(record),
      },
    ],
    tools: [
      {
        name: 'get_weather',
        description: 'Read the current weather of one city.',
        argumentsSchema: WEATHER_SCHEMA,
      },
      ...(readsVideo(record)
        ? [{ name: 'Files', description: 'Read files and media.', argumentsSchema: OBJECT_SCHEMA }]
        : []),
    ],
    toolChoice: 'auto',
    declarations: [declared.ok],
    representation: componentAdoption(OPENAI_OWNER, record, 'representation'),
    parameterAdoptions: parameters.map(parameter => ({
      supplier: adoption,
      applied: parameter,
      origin: { kind: 'explicit', requested: parameter, source: TEST_ADOPTION('source') },
    })),
    source: TEST_ADOPTION('source'),
  }
  const judged = judgeModelRequest('llm', plain)
  if (!('ok' in judged)) throw new Error(`${record.name}: ${JSON.stringify(judged.failure)}`)
  return { plain, request: judged.ok }
}

function bindingOf(record: OpenAiRecord, request: LlmModelRequest) {
  const supplier = request.suppliers[0]
  const unavailable = async () =>
    ({ failure: { kind: 'unavailable', dependency: 'capture', diagnostic: 'no meter' } }) as const
  const input = {
    supplier,
    meter: {
      instance: {
        basis: { supplier: { adoption: supplier.adoption } } as never,
        measure: unavailable,
        measureCalibrated: unavailable,
      },
      represent: () => ({
        adoption: componentAdoption(OPENAI_OWNER, record, 'representation'),
        tokenInput: { kind: 'null' as const },
        units: [],
      }),
    },
    limits: LIMITS,
    ...(readsVideo(record) ? { reader: { tool: 'Files', command: 'open' } } : {}),
    release: async () => {},
  }
  return 'engine' in record
    ? bindResponses({ record, ...input })
    : bindChatCompletions({ record, ...input, hooks: hooksOf(OPENAI_OWNER, record) })
}

// Key order means nothing in JSON; the body sent and the body written are compared without it.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value !== null && typeof value === 'object')
    return `{${Object.keys(value)
      .toSorted()
      .map(key => `${JSON.stringify(key)}:${canonical(Reflect.get(value, key))}`)
      .join(',')}}`
  return JSON.stringify(value)
}

function plainJson(value: JsonValue): unknown {
  return JSON.parse(writeJsonText(value))
}

async function rewrite(record: OpenAiRecord) {
  const { plain, request } = requestOf(record)
  const binding = bindingOf(record, request)
  const encoded = binding.encode({
    request,
    media: mediaOf(record),
    declaration: request.declarations[0],
    unaccepted: [],
  })
  if (!('ok' in encoded)) throw new Error(`${record.name}: ${JSON.stringify(encoded.failure)}`)
  const directory = join(ROOT, fixtureDirectory(record))
  const sent: unknown = Reflect.get(
    JSON.parse(readFileSync(join(directory, 'request.json'), 'utf8')),
    'body',
  )
  const body = plainJson(encoded.ok.body)
  if (canonical(sent) !== canonical(body))
    throw new Error(`${record.name}: the body differs from the one the stream answered`)
  const stream = new Uint8Array(readFileSync(join(directory, 'stream.sse')))
  const facts = await replayStream(binding, stream, request)
  writeFileSync(
    join(directory, 'request.json'),
    `${JSON.stringify({ request: plain, body }, null, 2)}\n`,
  )
  writeFileSync(join(directory, 'facts.json'), `${JSON.stringify(facts, null, 2)}\n`)
  console.log(`${record.name}/${record.revision}: rewritten from the captured stream`)
}

async function capture(origin: string, record: OpenAiRecord) {
  const { plain, request } = requestOf(record)
  const binding = bindingOf(record, request)
  const encoded = binding.encode({
    request,
    media: mediaOf(record),
    declaration: request.declarations[0],
    unaccepted: [],
  })
  if (!('ok' in encoded)) throw new Error(`${record.name}: ${JSON.stringify(encoded.failure)}`)
  const body = writeJsonText(encoded.ok.body)
  const path = 'engine' in record ? '/api/v1/responses' : '/api/v1/chat/completions'
  const response = await fetch(new URL(path, origin), {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    body,
  })
  const stream = new Uint8Array(await response.arrayBuffer())
  if (response.status !== 200)
    throw new Error(
      `${record.name}: HTTP ${response.status}: ${new TextDecoder().decode(stream).slice(0, 400)}`,
    )
  const facts = await replayStream(binding, stream, request)
  const directory = join(ROOT, fixtureDirectory(record))
  rmSync(join(ROOT, encodeURIComponent(record.name)), { recursive: true, force: true })
  mkdirSync(directory, { recursive: true })
  writeFileSync(
    join(directory, 'request.json'),
    `${JSON.stringify({ request: plain, body: plainJson(encoded.ok.body) }, null, 2)}\n`,
  )
  writeFileSync(join(directory, 'stream.sse'), stream)
  writeFileSync(join(directory, 'facts.json'), `${JSON.stringify(facts, null, 2)}\n`)
  const kinds = facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block.kind] : []))
  const end = facts.at(-1)
  console.log(`${record.name}/${record.revision}: ${kinds.join(',')} ${JSON.stringify(end)}`)
}

const [origin, ...names] = process.argv.slice(2)
if (origin === undefined)
  throw new Error('usage: capture-records.ts <forwarder origin> [<record name>...]')
for (const record of RECORDS)
  if (names.length === 0 || names.includes(record.name))
    await (origin === '--replay' ? rewrite(record) : capture(origin, record))
