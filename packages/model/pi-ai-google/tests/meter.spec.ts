import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { writeJsonText } from '@omne-harness/json-text'
import type { LlmModelRequest, MediaMeasurementFact } from '@omne-harness/model-contract'
import type { GoogleRecord } from '@omne-harness/pi-ai-google'
import {
  checked,
  inputEstimate,
  measured,
  planned,
  recordedRequest,
  recordingOf,
  RECORDS,
  withBinding,
} from './support/requests.ts'

type Observations = Readonly<{
  calibration: readonly Readonly<{ name: string; upstream: number; counted: number }>[]
  samples: Readonly<Record<string, Readonly<{ usage?: Readonly<{ prompt_tokens: number }> }>>>
}>

function observationsOf(record: GoogleRecord): Observations {
  const file = `./fixtures/observations/${record.name.slice('google/'.length)}.json`
  return JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8')) as Observations
}

function promptOf(observations: Observations, sample: string): number {
  const tokens = observations.samples[sample]?.usage?.prompt_tokens
  if (tokens === undefined) throw new Error(`no prompt tokens in sample ${sample}`)
  return tokens
}

const FACT: MediaMeasurementFact = {
  reference: {
    storage: 'test',
    key: 'image-1',
    mediaType: 'image/png',
    bytes: '249',
    digest: 'synthetic-png',
  },
  bytes: '249',
  mediaType: 'image/png',
  kind: 'image',
  widthPixels: '112',
  heightPixels: '112',
}
// A synthetic 96×96 PNG; the meter reads only the dimensions of its media fact.
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAIAAABt+uBvAAAAv0lEQVR4nO3QsQnAABDEsN9/6aRPBvAVAvcG3XM3Vf3/Vf8BAQIEaKn6DwgQIEBT1X9AgAABWqr+AwIECNBU9R8QIECAlqr/gAABAjRV/QcECBCgpeo/IECAAE1V/wEBAgRoqfoPCBAgQFPVf0CAAAFaqv4DAgQI0FT1HxAgQICWqv+AAAECNFX9BwQIEKCl6j8gQIAATVX/AQECBGip+g8IECBAU9V/QIAAAVqq/gMCBAjQVPUfECBAgJaq/99ejf3eDpgwXjQAAAAASUVORK5CYII='

function withImage(request: LlmModelRequest): LlmModelRequest {
  const [message] = request.messages
  if (message === undefined) throw new Error('fixture message')
  const image = { kind: 'image', id: 'image0', visibility: { toModel: true, toHuman: true } }
  return checked({
    ...request,
    messages: [
      {
        ...message,
        blocks: [...message.blocks, { ...image, mediaType: 'image/png', inline: PNG }],
      },
    ],
  })
}

it.each(RECORDS)('covers the upstream input of the recorded cold request of $name', record =>
  withBinding(checked(recordedRequest(record)), async binding => {
    const frames = readFileSync(join(recordingOf(record), 'stream.sse'), 'utf8')
      .split('\n')
      .filter(line => line.startsWith('data: {'))
      .map(line => JSON.parse(line.slice(6)) as { usage?: { prompt_tokens?: number } })
    const upstream = frames.findLast(frame => frame.usage?.prompt_tokens !== undefined)?.usage
      ?.prompt_tokens
    if (upstream === undefined) throw new Error('recorded response has no prompt token count')
    const { amount, margin } = inputEstimate(
      await measured(binding, checked(recordedRequest(record))),
    )
    // The pinned vocabulary counts 161 tokens for the projection of the weather request.
    expect(amount).toBe(161n + BigInt(record.meter.coldRequestTokens))
    expect(amount + margin).toBeGreaterThanOrEqual(BigInt(upstream))
  }),
)

it.each(RECORDS)('allows for the residual of every calibration sample of $name', record => {
  const observations = observationsOf(record)
  expect(observations.calibration.length).toBeGreaterThan(0)
  for (const sample of observations.calibration) {
    expect(sample.upstream, sample.name).toBe(promptOf(observations, sample.name))
    expect(
      BigInt(sample.counted) + BigInt(record.meter.coldRequestTokens),
      sample.name,
    ).toBeGreaterThanOrEqual(BigInt(sample.upstream))
  }
})

it.each(RECORDS)('charges each measured image of $name no less than the endpoint did', record =>
  withBinding(checked(recordedRequest(record)), async binding => {
    const observations = observationsOf(record)
    const request = checked(recordedRequest(record))
    const text = inputEstimate(await measured(binding, request)).amount
    const sizes = Object.keys(observations.samples).flatMap(name => {
      const size = /^image-(\d+)x(\d+)$/.exec(name)
      return size === null ? [] : [{ name, width: size[1] ?? '', height: size[2] ?? '' }]
    })
    expect(sizes.length).toBeGreaterThan(0)
    const base = promptOf(observations, 'image-base')
    for (const { name, width, height } of sizes) {
      const charged =
        inputEstimate(
          await measured(binding, withImage(request), [
            { ...FACT, widthPixels: width, heightPixels: height },
          ]),
        ).amount - text
      expect(charged, name).toBeGreaterThanOrEqual(BigInt(promptOf(observations, name) - base))
    }
  }),
)

it.each(RECORDS)(
  'checks the image byte limit of $name and refuses an image without its measurement',
  record =>
    withBinding(checked(recordedRequest(record)), async binding => {
      const image = withImage(checked(recordedRequest(record)))
      expect(await measured(binding, image)).toMatchObject({
        failure: { kind: 'unavailable', diagnostic: 'image-measurement-missing' },
      })
      const over = await measured(binding, image, [{ ...FACT, bytes: '4194305' }])
      if (!('ok' in over)) throw new Error(JSON.stringify(over.failure))
      expect(over.ok.checks.find(check => check.metric === 'image-bytes')).toMatchObject({
        measurement: { kind: 'exact', amount: '4194305' },
        limit: '4194304',
      })
    }),
)

it.each(RECORDS)(
  'counts the system instruction, the tool and the parameters of the real request of $name',
  record =>
    withBinding(checked(recordedRequest(record)), async binding => {
      const request = checked(recordedRequest(record))
      const [tool] = request.tools
      if (tool === undefined) throw new Error('fixture tool')
      const counted = JSON.parse(writeJsonText(planned(binding, request).representation.tokenInput))
      expect(counted.messages[0]).toEqual({
        role: 'system',
        content: [{ type: 'text', text: 'Answer briefly. Call tools one at a time.' }],
      })
      expect(counted.tools).toEqual([
        {
          name: tool.name,
          description: tool.description,
          parameters: JSON.parse(writeJsonText(tool.argumentsSchema)),
        },
      ])
      expect(JSON.parse(counted.parameters)).toEqual(request.parameters)
    }),
)
