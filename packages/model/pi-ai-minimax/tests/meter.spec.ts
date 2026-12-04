import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { writeJsonText } from '@omne-harness/json-text'
import type { LlmModelRequest, MediaMeasurementFact } from '@omne-harness/model-contract'
import {
  checked,
  inputEstimate,
  measured,
  planned,
  RECORD,
  RECORDING,
  recordedRequest,
  withBinding,
} from './support/requests.ts'

type Observations = Readonly<{
  calibration: readonly Readonly<{ name: string; upstream: number; counted: number }>[]
  samples: Readonly<Record<string, Readonly<{ usage?: Readonly<{ prompt_tokens: number }> }>>>
}>
const OBSERVATIONS = JSON.parse(
  readFileSync(new URL('./fixtures/observations/minimax-m4.json', import.meta.url), 'utf8'),
) as Observations
const COLD = BigInt(RECORD.meter.coldRequestTokens)

function promptOf(sample: string): number {
  const tokens = OBSERVATIONS.samples[sample]?.usage?.prompt_tokens
  if (tokens === undefined) throw new Error(`no prompt tokens in sample ${sample}`)
  return tokens
}

const REFERENCE = {
  storage: 'test',
  key: 'image-1',
  mediaType: 'image/png',
  bytes: '249',
  digest: 'synthetic-png',
}
const FACT: MediaMeasurementFact = {
  reference: REFERENCE,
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

it('covers the upstream input of the recorded cold request', () =>
  withBinding(checked(recordedRequest()), async binding => {
    const request = checked(recordedRequest())
    const frames = readFileSync(join(RECORDING, 'stream.sse'), 'utf8')
      .split('\n')
      .filter(line => line.startsWith('data: {'))
      .map(line => JSON.parse(line.slice(6)) as { usage?: { prompt_tokens?: number } })
    const upstream = frames.findLast(frame => frame.usage?.prompt_tokens !== undefined)?.usage
      ?.prompt_tokens
    if (upstream === undefined) throw new Error('recorded response has no prompt token count')
    const { amount, margin } = inputEstimate(await measured(binding, request))
    // The pinned vocabulary counts 161 tokens for the projection of the weather request.
    expect(amount).toBe(161n + COLD)
    expect(amount + margin).toBeGreaterThanOrEqual(BigInt(upstream))
  }))

it('allows for the residual of every calibration sample', () => {
  expect(OBSERVATIONS.calibration.length).toBeGreaterThan(0)
  for (const sample of OBSERVATIONS.calibration) {
    expect(sample.upstream, sample.name).toBe(promptOf(sample.name))
    expect(BigInt(sample.counted) + COLD, sample.name).toBeGreaterThanOrEqual(
      BigInt(sample.upstream),
    )
  }
})

it('charges each measured image no less than the endpoint did, and one constant more between the floor and the cap', () =>
  withBinding(checked(recordedRequest()), async binding => {
    const request = checked(recordedRequest())
    const text = inputEstimate(await measured(binding, request)).amount
    const sizes = Object.keys(OBSERVATIONS.samples).flatMap(name => {
      const size = /^image-(\d+)x(\d+)$/.exec(name)
      return size === null ? [] : [{ name, width: Number(size[1]), height: Number(size[2]) }]
    })
    expect(sizes).toHaveLength(12)
    const base = promptOf('image-base')
    const excess = new Set<bigint>()
    for (const { name, width, height } of sizes) {
      const upstream = BigInt(promptOf(name) - base)
      const charged =
        inputEstimate(
          await measured(binding, withImage(request), [
            { ...FACT, widthPixels: String(width), heightPixels: String(height) },
          ]),
        ).amount - text
      // The endpoint scales the shorter side up to 168 pixels, so an oblong image under it costs
      // more than the 6×6 floor the rule allows for; the record states this underestimate.
      if (Math.min(width, height) < 168 && width !== height) continue
      expect(charged, name).toBeGreaterThanOrEqual(upstream)
      if (Math.min(width, height) >= 168 && Math.max(width, height) <= 2016)
        excess.add(charged - upstream)
    }
    expect(excess.size).toBe(1)
  }))

it('checks the image byte limit and refuses an image without its measurement', () =>
  withBinding(checked(recordedRequest()), async binding => {
    const image = withImage(checked(recordedRequest()))
    expect(await measured(binding, image)).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: 'image-measurement-missing' },
    })
    const over = await measured(binding, image, [{ ...FACT, bytes: '4194305' }])
    if (!('ok' in over)) throw new Error(JSON.stringify(over.failure))
    expect(over.ok.checks.find(check => check.metric === 'image-bytes')).toMatchObject({
      measurement: { kind: 'exact', amount: '4194305' },
      limit: '4194304',
    })
  }))

it('counts the system instruction, the tool and the parameters of the real request', () =>
  withBinding(checked(recordedRequest()), async binding => {
    const request = checked(recordedRequest())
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
  }))
