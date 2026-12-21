import { afterAll, expect, it } from 'vitest'
import { writeJsonText } from '@omne-harness/json-text'
import { decodeRevision, type ModelProfile } from '@omne-harness/model-contract'
import { judgeModelRequest, judgeReplayDeclaration } from '@omne-harness/model-contract/provider'
import { composeFamilies, type PiMaterializedMedia } from '@omne-harness/pi-ai-transport'
import { officialDeepSeekProfiles } from '../src/index.ts'
import { openTestFamily } from './support/family-config.ts'

const READER = { tool: 'Files', command: 'open' }
const { family, close } = await openTestFamily(READER)
afterAll(close)

const SHOWN = { toModel: true, toHuman: true }
const source = { owner: 'test', name: 'test', revision: '1', digest: 'a'.repeat(64) }
const found = officialDeepSeekProfiles({
  retryPolicy: source,
  compactionTriggerPercent: '80',
}).find(p => p.suppliers[0].model === 'deepseek/deepseek-v4.1-flash')
if (!found) throw Error('text route missing')
const profile = found
const declared = profile.suppliers[0]
const supplier = {
  provider: declared.provider,
  model: declared.model,
  adoption: declared.adoption,
  credential: { layer: 'official' as const },
}
const judged = judgeReplayDeclaration(declared, 0)
if ('failure' in judged) throw Error(JSON.stringify(judged.failure))
const declaration = judged.ok

const text = (id: string, words: string) => ({ kind: 'text', id, text: words, visibility: SHOWN })
type Reference = Readonly<{
  storage: string
  key: string
  mediaType: string
  bytes: string
  digest: string
}>
const file = (id: string, ref: Reference) => ({
  kind: 'file',
  id,
  ref,
  transcript: null,
  visibility: SHOWN,
})
const FILES = {
  name: 'Files',
  description: 'Reads files.',
  argumentsSchema: {
    kind: 'object',
    entries: [{ key: 'type', value: { kind: 'string', value: 'object' } }],
  },
}

function requestOf(messages: readonly unknown[]) {
  const request = judgeModelRequest('llm', {
    kind: 'llm',
    profile: source,
    retryPolicy: source,
    source,
    suppliers: [supplier],
    fallback: false,
    parameters: [],
    parameterAdoptions: [],
    representation: profile.representation,
    declarations: [declaration],
    system: [],
    tools: [FILES],
    toolChoice: 'auto',
    messages,
  })
  if ('failure' in request) throw Error(JSON.stringify(request.failure))
  return request.ok
}

async function plannedBeforeReading(messages: readonly unknown[]) {
  const revision = decodeRevision('1')
  if (!('ok' in revision)) throw Error('revision')
  const whole: ModelProfile<'llm'> = {
    identity: { kind: 'llm', scope: { kind: 'factory' }, route: declared.model },
    adoption: source,
    revision: revision.ok,
    updatedAt: '2026-11-23T00:00:00Z',
    availability: 'active',
    definition: profile,
  }
  const request = requestOf(messages)
  const acquired = await composeFamilies([family]).acquire(supplier, new AbortController().signal)
  if ('failure' in acquired) throw Error(JSON.stringify(acquired.failure))
  try {
    const binding = acquired.ok
    const plan = binding.rules.plan({ profile: whole, supplier, assembled: request })
    if ('failure' in plan) throw Error(JSON.stringify(plan.failure))
    const measured = await binding.meter.measure({
      profile: source,
      supplier: declared,
      context: profile.context,
      limits: profile.limits,
      assembled: request,
      parameters: plan.ok.parameters,
      representation: plan.ok.representation,
    })
    if ('failure' in measured) throw Error(JSON.stringify(measured.failure))
    return measured.ok
  } finally {
    await acquired.ok.release()
  }
}

async function sent(messages: readonly unknown[], media: readonly PiMaterializedMedia[] = []) {
  const request = { ok: requestOf(messages) }
  const acquired = await composeFamilies([family]).acquire(supplier, new AbortController().signal)
  if ('failure' in acquired) throw Error(JSON.stringify(acquired.failure))
  try {
    const binding = acquired.ok
    const encoded = binding.encode({
      request: request.ok,
      declaration,
      unaccepted: [],
      media,
    })
    if ('failure' in encoded) throw Error(JSON.stringify(encoded.failure))
    const measured = await binding.meter.measure({
      profile: source,
      supplier: declared,
      context: profile.context,
      limits: profile.limits,
      assembled: request.ok,
      parameters: [],
      representation: encoded.ok.representation,
    })
    if ('failure' in measured) throw Error(JSON.stringify(measured.failure))
    const input = measured.ok.checks.find(check => check.metric === 'input-tokens')
    if (input === undefined) throw Error('no input-tokens check')
    return { body: writeJsonText(encoded.ok.body), measurement: input.measurement }
  } finally {
    await acquired.ok.release()
  }
}

it('counts the words sent from a file reference as the same words written in the message', async () => {
  const bytes = Buffer.from('text from the referenced file')
  const reference = {
    storage: 'test',
    key: 'words',
    mediaType: 'text/plain',
    bytes: String(bytes.length),
    digest: 'words',
  }
  const referred = await sent(
    [{ role: 'user', id: 'msg_u100000000000000000000', blocks: [file('words', reference)] }],
    [
      {
        reference,
        bytes,
        mime: 'text/plain',
        measurement: {
          kind: 'file',
          reference,
          bytes: reference.bytes,
          mediaType: reference.mediaType,
        },
      },
    ],
  )
  const written = await sent([
    {
      role: 'user',
      id: 'msg_u100000000000000000000',
      blocks: [text('words', bytes.toString())],
    },
  ])
  expect(referred.body).toContain(bytes.toString())
  expect(referred.measurement).toEqual(written.measurement)
  expect(
    await plannedBeforeReading([
      { role: 'user', id: 'msg_u100000000000000000000', blocks: [file('words', reference)] },
    ]),
  ).toMatchObject({ kind: 'deferred-media', references: [reference] })
})

it('counts a video a tool opened as the words on how to watch it', async () => {
  const clip = {
    storage: 'test',
    key: 'clip',
    mediaType: 'video/mp4',
    bytes: '1023794',
    digest: 'f'.repeat(64),
  }
  const opened = (shown: unknown) => [
    { role: 'user', id: 'msg_u100000000000000000000', blocks: [text('ask', 'open the clip')] },
    {
      role: 'assistant',
      id: 'msg_a100000000000000000000',
      blocks: [
        {
          kind: 'tool_call',
          id: 'call',
          visibility: SHOWN,
          callId: 'call-1',
          name: 'Files',
          arguments: { kind: 'object', entries: [] },
        },
      ],
    },
    {
      role: 'tool',
      id: 'msg_t100000000000000000000',
      blocks: [
        { kind: 'tool_result', id: 'result', visibility: SHOWN, callId: 'call-1' },
        text('done', 'done Files open'),
        shown,
      ],
    },
  ]
  const referred = await sent(opened(file('clip', clip)))
  const handle = /A video is here\. Watch it with Files open[^"]*/u.exec(referred.body)?.[0]
  expect(handle).toBeDefined()
  const written = await sent(opened(text('clip', handle ?? '')))
  expect(referred.measurement).toEqual(written.measurement)
  expect(await plannedBeforeReading(opened(file('clip', clip)))).toMatchObject({ kind: 'complete' })
})
