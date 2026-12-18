import { readJsonText, writeJsonText } from '@omne-harness/json-text'
import type { GenerationModelRequest, Supplier } from '@omne-harness/model-contract'
import type { SentFact } from '@omne-harness/model-contract/provider'
import { describe, expect, it } from 'vitest'
import { bindGeneration } from '../src/images/binding.ts'
import { recordAdoption, recordProvider } from '../src/family-table.ts'
import { isLiveSend, sendOf } from '../src/send.ts'
import { LIMITS, REQUEST } from './support/test-family.ts'

const MODEL = 'google/veo-3.1-lite'
const OWNER = 'test-videos'
const RECORD = {
  name: MODEL,
  revision: '1',
  route: { provider: 'openrouter', model: MODEL },
  status: 'current',
  generation: {
    output: 'video',
    maxProducts: '1',
    parameters: [
      { name: 'prompt', required: true, value: { kind: 'text', maxLength: '2000' } },
      {
        name: 'durationSeconds',
        required: true,
        value: { kind: 'choice', values: ['4', '6', '8'] },
      },
      {
        name: 'resolution',
        required: false,
        value: { kind: 'choice', values: ['720p', '1080p'] },
      },
      { name: 'audio', required: false, value: { kind: 'switch' } },
    ],
    wire: {
      prompt: { field: 'prompt' },
      durationSeconds: { field: 'duration', numeric: true },
      resolution: { field: 'resolution' },
      audio: { field: 'generate_audio' },
    },
  },
} as const
const SUPPLIER: Supplier = {
  adoption: recordAdoption(OWNER, RECORD),
  provider: recordProvider(RECORD),
  model: MODEL,
  credential: { layer: 'official' },
}
const ACCOUNTING = { place: 'openrouter', costUnit: 'usd' }
// The answer to a submission, recorded 2026-12-02 (probe OC): 202 with the job and the one address it is asked at.
const SUBMISSION = {
  id: 'gen-vid-1796206313-xxeeDLVtOw6vbd3QZMOu',
  polling_url: 'https://openrouter.ai/api/v1/videos/gen-vid-1796206313-xxeeDLVtOw6vbd3QZMOu',
  status: 'pending',
}

const request: GenerationModelRequest = {
  kind: 'generation',
  profile: REQUEST.profile,
  suppliers: [SUPPLIER],
  fallback: false,
  retryPolicy: REQUEST.retryPolicy,
  parameters: [
    { name: 'prompt', value: 'a paper boat drifting on a calm lake at sunset' },
    { name: 'durationSeconds', value: '4' },
    { name: 'resolution', value: '720p' },
    { name: 'audio', value: false },
  ],
  sendBy: '2026-12-03T04:00:00.000Z',
  deadlineMs: '900000',
  source: REQUEST.source,
}
const binding = () => bindGeneration(OWNER, RECORD, SUPPLIER, 'videos')
const send = () => {
  const paired = sendOf(binding(), request, 0, {
    maxDecisionBytes: undefined,
    maxProductBytes: 4_194_304,
    json: LIMITS.json,
  })
  if (!('ok' in paired) || isLiveSend(paired.ok)) throw new Error(JSON.stringify(paired))
  return paired.ok
}
const frameOf = (body: unknown) => {
  const read = readJsonText(JSON.stringify(body), LIMITS.json)
  if (read.kind !== 'ok') throw new Error('no frame')
  return { kind: 'data', value: read.value } as const
}
const factsOf = (step: { ok: readonly SentFact[] } | { failure: unknown }) => {
  if (!('ok' in step)) throw new Error(JSON.stringify(step))
  return step.ok
}
const protocol = (diagnostic: string) => ({
  failure: { cause: 'upstream-protocol', diagnostic, upstreamStatus: null },
})

describe('the body of a videos submission', () => {
  it('names the model, writes each parameter under its wire field, and asks for no stream', () => {
    const encoded = send().encode([], [])
    if (!('ok' in encoded)) throw new Error(JSON.stringify(encoded))
    expect(JSON.parse(writeJsonText(encoded.ok.body))).toEqual({
      model: MODEL,
      prompt: 'a paper boat drifting on a calm lake at sunset',
      duration: 4,
      resolution: '720p',
      generate_audio: false,
    })
  })
})

describe('the answer to a videos submission', () => {
  it('is the job and the one address it is asked at, with no result or cancel address', () => {
    const reading = send().createDecoder(ACCOUNTING)
    const facts = [...factsOf(reading.accept(frameOf(SUBMISSION))), ...factsOf(reading.end())]
    expect(facts).toEqual([
      {
        kind: 'submitted',
        job: { id: SUBMISSION.id, poll: SUBMISSION.polling_url, result: null, cancel: null },
      },
    ])
  })

  it('is refused without a job, or when it is not an object', () => {
    for (const body of [{ ...SUBMISSION, id: '' }, { status: 'pending' }])
      expect(send().createDecoder(ACCOUNTING).accept(frameOf(body))).toEqual(
        protocol('videos-submission-without-job'),
      )
    expect(
      send()
        .createDecoder(ACCOUNTING)
        .accept(frameOf([SUBMISSION])),
    ).toEqual(protocol('videos-submission-not-an-object'))
  })

  it('is one only: a second answer is refused, and no answer at all is refused at the end', () => {
    const reading = send().createDecoder(ACCOUNTING)
    factsOf(reading.accept(frameOf(SUBMISSION)))
    expect(reading.accept(frameOf(SUBMISSION))).toEqual(protocol('videos-second-submission'))
    expect(send().createDecoder(ACCOUNTING).end()).toEqual(protocol('videos-no-submission'))
  })
})
