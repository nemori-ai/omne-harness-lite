import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import type { LlmModelRequest, MediaMeasurementFact } from '@omne-harness/model-contract'
import { IMAGE_RULES } from '../src/images.ts'
import {
  checked,
  inputEstimate,
  measured,
  recordedRequest,
  RECORDS,
  withBinding,
} from './support/requests.ts'

type Observations = Readonly<{
  samples: Readonly<Record<string, Readonly<{ usage?: Readonly<{ prompt_tokens: number }> }>>>
}>

function observationsOf(recordName: string): Observations {
  const file = `./fixtures/observations/${recordName.slice('xiaomi/'.length)}.json`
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
  widthPixels: '96',
  heightPixels: '96',
}
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAIAAABt+uBvAAAAv0lEQVR4nO3QsQnAABDEsN9/6aRPBvAVAvcG3XM3Vf3/Vf8BAQIEaKn6DwgQIEBT1X9AgAABWqr+AwIECNBU9R8QIECAlqr/gAABAjRV/QcECBCgpeo/IECAAE1V/wEBAgRoqfoPCBAgQFPVf0CAAAFaqv4DAgQI0FT1HxAgQICWqv+AAAECNFX9BwQIEKCl6j8gQIAATVX/AQECBGip+g8IECBAU9V/QIAAAVqq/gMCBAjQVPUfECBAgJaq/99ejf3eDpgwXjQAAAAASUVORK5CYII='

function imageRequest(record: (typeof RECORDS)[number], withImage: boolean): LlmModelRequest {
  const base = recordedRequest(record)
  const shown = { toHuman: true, toModel: true }
  const blocks = [
    {
      kind: 'text',
      id: 'b1',
      visibility: shown,
      text: 'What color is this image? Reply with one word.',
    },
    ...(withImage
      ? [{ kind: 'image', id: 'image0', visibility: shown, mediaType: 'image/png', inline: PNG }]
      : []),
  ]
  return checked({
    ...base,
    system: [{ kind: 'text', id: 's1', visibility: shown, text: 'Answer briefly.' }],
    messages: [{ id: 'msg_u100000000000000000000', role: 'user', blocks }],
  })
}

it.each(RECORDS)(
  'charges each measured image exactly what the endpoint charged for $name',
  record =>
    withBinding(imageRequest(record, false), async binding => {
      const observations = observationsOf(record.name)
      const base = promptOf(observations, 'image-text')
      const sizes = Object.keys(observations.samples).flatMap(name => {
        const size = /^image-(\d+)x(\d+)$/.exec(name)
        return size === null ? [] : [{ name, width: Number(size[1]), height: Number(size[2]) }]
      })
      expect(sizes.length).toBeGreaterThanOrEqual(12)
      const rule = IMAGE_RULES[record.meter.image]
      const text = inputEstimate(await measured(binding, imageRequest(record, false))).amount
      for (const { name, width, height } of sizes) {
        const upstream = BigInt(promptOf(observations, name) - base)
        expect(rule({ width, height }), name).toBe(Number(upstream))
        const charged =
          inputEstimate(
            await measured(binding, imageRequest(record, true), [
              { ...FACT, widthPixels: String(width), heightPixels: String(height) },
            ]),
          ).amount - text
        expect(charged, name).toBeGreaterThanOrEqual(upstream)
      }
    }),
)

it.each(RECORDS)(
  'refuses an image without its measurement and enforces the 4 MiB limit on $name',
  record =>
    withBinding(imageRequest(record, true), async binding => {
      expect(await measured(binding, imageRequest(record, true))).toMatchObject({
        failure: { kind: 'unavailable', diagnostic: 'image-measurement-missing' },
      })
      const over = await measured(binding, imageRequest(record, true), [
        { ...FACT, bytes: '4194305' },
      ])
      if (!('ok' in over)) throw new Error(JSON.stringify(over.failure))
      expect(over.ok.checks.find(check => check.metric === 'image-bytes')).toMatchObject({
        measurement: { kind: 'exact', amount: '4194305' },
        limit: '4194304',
      })
    }),
)
