import { readJsonText, writeJsonText } from '@omne-harness/json-text'
import type { GenerationModelRequest, Supplier } from '@omne-harness/model-contract'
import type { SentFact } from '@omne-harness/model-contract/provider'
import { describe, expect, it } from 'vitest'
import { bindGeneration } from '../src/images/binding.ts'
import { recordAdoption, recordProvider } from '../src/family-table.ts'
import { isLiveSend, sendOf } from '../src/send.ts'
import { LIMITS, REQUEST } from './support/test-family.ts'

const MODEL = 'fal-ai/flux/schnell'
const OWNER = 'test-queue'
const RECORD = {
  name: MODEL,
  revision: '1',
  route: { provider: 'fal', model: MODEL },
  status: 'current',
  generation: {
    output: 'image',
    maxProducts: '1',
    parameters: [
      { name: 'prompt', required: true, value: { kind: 'text', maxLength: '2000' } },
      { name: 'aspectRatio', required: false, value: { kind: 'choice', values: ['1:1', '16:9'] } },
    ],
    wire: {
      prompt: { field: 'prompt' },
      aspectRatio: {
        field: 'image_size',
        values: { '1:1': 'square', '16:9': 'landscape_16_9' },
      },
    },
  },
} as const
const SUPPLIER: Supplier = {
  adoption: recordAdoption(OWNER, RECORD),
  provider: recordProvider(RECORD),
  model: MODEL,
  credential: { layer: 'official' },
}
const ACCOUNTING = { place: 'fal', costUnit: 'usd' }
// The answer to a submission, recorded 2026-12-02 (probe A): 200, the job and the addresses to follow it.
const BASE = 'https://queue.fal.run/fal-ai/flux/requests/01a2363b-9a82-7cc3-85ba-f66817b07eb6'
const SUBMISSION = {
  status: 'IN_QUEUE',
  request_id: '01a2363b-9a82-7cc3-85ba-f66817b07eb6',
  response_url: BASE,
  status_url: `${BASE}/status`,
  cancel_url: `${BASE}/cancel`,
  logs: null,
  metrics: {},
  queue_position: 2,
}

const request: GenerationModelRequest = {
  kind: 'generation',
  profile: REQUEST.profile,
  suppliers: [SUPPLIER],
  fallback: false,
  retryPolicy: REQUEST.retryPolicy,
  parameters: [
    { name: 'aspectRatio', value: '1:1' },
    { name: 'prompt', value: 'a red bicycle leaning on a white wall, photo' },
  ],
  sendBy: '2026-12-03T04:00:00.000Z',
  deadlineMs: '900000',
  source: REQUEST.source,
}
const binding = () => bindGeneration(OWNER, RECORD, SUPPLIER, 'queue')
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

describe('the body of a queue submission', () => {
  it('writes each parameter under its wire field, and names neither the model nor a stream', () => {
    const encoded = send().encode([], [])
    if (!('ok' in encoded)) throw new Error(JSON.stringify(encoded))
    expect(JSON.parse(writeJsonText(encoded.ok.body))).toEqual({
      prompt: 'a red bicycle leaning on a white wall, photo',
      image_size: 'square',
    })
  })
})

describe('the answer to a queue submission', () => {
  it('is the job and its three addresses, and nothing follows it', () => {
    const reading = send().createDecoder(ACCOUNTING)
    const facts = [...factsOf(reading.accept(frameOf(SUBMISSION))), ...factsOf(reading.end())]
    expect(facts).toEqual([
      {
        kind: 'submitted',
        job: {
          id: SUBMISSION.request_id,
          poll: SUBMISSION.status_url,
          result: SUBMISSION.response_url,
          cancel: SUBMISSION.cancel_url,
        },
      },
    ])
  })

  it('leaves out the addresses the upstream did not give', () => {
    const reading = send().createDecoder(ACCOUNTING)
    const { response_url: _result, cancel_url: _cancel, ...bare } = SUBMISSION
    expect(factsOf(reading.accept(frameOf(bare)))).toEqual([
      {
        kind: 'submitted',
        job: { id: SUBMISSION.request_id, poll: SUBMISSION.status_url, result: null, cancel: null },
      },
    ])
  })

  it('is refused without a job, or when it is not an object', () => {
    for (const body of [
      { ...SUBMISSION, request_id: '' },
      { ...SUBMISSION, request_id: 7 },
      { status: 'IN_QUEUE' },
    ])
      expect(send().createDecoder(ACCOUNTING).accept(frameOf(body))).toEqual(
        protocol('queue-submission-without-job'),
      )
    expect(
      send()
        .createDecoder(ACCOUNTING)
        .accept(frameOf([SUBMISSION])),
    ).toEqual(protocol('queue-submission-not-an-object'))
  })

  it('is one only: a second answer is refused, and no answer at all is refused at the end', () => {
    const reading = send().createDecoder(ACCOUNTING)
    factsOf(reading.accept(frameOf(SUBMISSION)))
    expect(reading.accept(frameOf(SUBMISSION))).toEqual(protocol('queue-second-submission'))
    expect(send().createDecoder(ACCOUNTING).end()).toEqual(protocol('queue-no-submission'))
  })
})
