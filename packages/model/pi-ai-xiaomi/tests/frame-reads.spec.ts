// The history of #2399: the agent read two videos in parallel with Files open, four JPEG frames
// each. The next request is planned, measured the way the preparation lease measures it (anchored
// on the call that wrote the reads) and encoded; so is the request after a person writes again.
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { writeJsonText } from '@omne-harness/json-text'
import type { LlmModelRequest } from '@omne-harness/model-contract'
import type { MeterCalibration } from '@omne-harness/model-contract/provider'
import type { PiChatBinding, PiMaterializedMedia } from '@omne-harness/pi-ai-transport'
import type { XiaomiRecord } from '@omne-harness/pi-ai-xiaomi'
import { checked, planned, recordedRequest, RECORDS, withBinding } from './support/requests.ts'

type Block = Readonly<Record<string, unknown>> & { kind: string }
type Message = Readonly<{ id: string; role: string; blocks: readonly Block[] }> &
  Readonly<{ replay?: Readonly<Record<string, unknown>> }>

const READS = JSON.parse(
  readFileSync(new URL('./fixtures/frame-reads.json', import.meta.url), 'utf8'),
) as Readonly<{ messages: readonly Message[] }>
const SHOWN = { toHuman: true, toModel: true }
const FILES = {
  name: 'Files',
  description: 'Open, read and write files.',
  argumentsSchema: {
    kind: 'object',
    entries: [{ key: 'type', value: { kind: 'string', value: 'object' } }],
  },
}
const PERSON = {
  id: 'msg_framesZZZZZZZZZZZZZZZZZZ',
  role: 'user',
  blocks: [{ kind: 'text', id: 'again', visibility: SHOWN, text: 'Go on from the frames.' }],
}

function encoded(binding: PiChatBinding, request: LlmModelRequest) {
  const frames = request.messages.flatMap(message =>
    message.blocks.flatMap(block => (block.kind === 'image' && 'ref' in block ? [block] : [])),
  )
  const media: PiMaterializedMedia[] = frames.map(({ ref, facts }) => ({
    reference: ref,
    mime: ref.mediaType,
    bytes: new Uint8Array(Number(ref.bytes)),
    measurement: {
      reference: ref,
      bytes: ref.bytes,
      mediaType: ref.mediaType,
      kind: 'image',
      widthPixels: String(facts?.kind === 'image' ? facts.widthPixels : 0),
      heightPixels: String(facts?.kind === 'image' ? facts.heightPixels : 0),
    },
  }))
  return binding.encode({ request, declaration: request.declarations[0], media, unaccepted: [] })
}

/** The request after the reads, its reply carrying the replay mark of this record. */
function afterReads(binding: PiChatBinding, record: XiaomiRecord, more: readonly object[]) {
  const base = recordedRequest(record) as Readonly<{ messages: readonly object[] }>
  const [reminder, reply, ...rest] = READS.messages
  if (reminder === undefined || reply?.replay === undefined) throw new Error('fixture')
  const before = checked({ ...base, messages: [...base.messages, reminder], tools: [FILES] })
  const written = encoded(binding, before)
  if (!('ok' in written)) throw new Error(JSON.stringify(written.failure))
  const replay = {
    ...reply.replay,
    scope: `openrouter/${record.name}`,
    prefix: written.ok.replayPrefix,
  }
  return {
    covered: before.messages.map(message => message.id),
    reply: reply.id,
    request: checked({
      ...before,
      messages: [...before.messages, { ...reply, replay }, ...rest, ...more],
    }),
  }
}

async function composes(record: XiaomiRecord, more: readonly object[]) {
  await withBinding(checked(recordedRequest(record)), async binding => {
    const { covered, reply, request } = afterReads(binding, record, more)
    const planning = planned(binding, request)
    const calibration: MeterCalibration = {
      anchor: { covered, inputTotal: '4096' },
      outputs: [{ message: reply as never, kind: 'known', outputTokens: '64' }],
    }
    const measured = await binding.meter.measureCalibrated(
      {
        profile: planning.profile.adoption,
        supplier: planning.profile.definition.suppliers[0],
        context: planning.profile.definition.context,
        limits: planning.profile.definition.limits,
        assembled: request,
        parameters: planning.parameters,
        representation: planning.representation,
      },
      calibration,
    )
    expect(measured).toMatchObject({
      ok: { kind: 'deferred-media', calibration: { anchor: { kind: 'hit' } } },
    })
    const sent = encoded(binding, request)
    if (!('ok' in sent)) throw new Error(JSON.stringify(sent.failure))
    const body = JSON.parse(writeJsonText(sent.ok.body)) as {
      messages: { content: unknown }[]
    }
    const images = body.messages.flatMap(message =>
      Array.isArray(message.content)
        ? message.content.filter(part => (part as { type?: string }).type === 'image_url')
        : [],
    )
    expect(images).toHaveLength(8)
  })
}

it.each(RECORDS)(
  'composes the request after two parallel reads of four JPEG frames each on $name',
  record => composes(record, []),
)

it.each(RECORDS)(
  'composes the next request when a person writes after the reads on $name',
  record => composes(record, [PERSON]),
)
