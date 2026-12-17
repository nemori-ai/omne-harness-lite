import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { writeJsonText } from '@omne-harness/json-text'
import {
  checked,
  inputEstimate,
  measured,
  planned,
  RECORDS,
  recordedRequest,
  recordingOf,
  withBinding,
} from './support/requests.ts'

type Observations = Readonly<{
  calibration: readonly Readonly<{ name: string; upstream: number; counted: number }>[]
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

it.each(RECORDS)('covers the upstream input of the recorded cold request of $name', record =>
  withBinding(checked(recordedRequest(record)), async binding => {
    const request = checked(recordedRequest(record))
    const frames = readFileSync(join(recordingOf(record), 'stream.sse'), 'utf8')
      .split('\n')
      .filter(line => line.startsWith('data: {'))
      .map(line => JSON.parse(line.slice(6)) as { usage?: { prompt_tokens?: number } })
    const upstream = frames.findLast(frame => frame.usage?.prompt_tokens !== undefined)?.usage
      ?.prompt_tokens
    if (upstream === undefined) throw new Error('recorded response has no prompt token count')
    const { amount, margin } = inputEstimate(await measured(binding, request))
    expect(amount + margin).toBeGreaterThanOrEqual(BigInt(upstream))
    expect(amount).toBeGreaterThan(0n)
  }),
)

it.each(RECORDS)('allows for the residual of every calibration sample of $name', record => {
  const observations = observationsOf(record.name)
  const cold = BigInt(record.meter.coldRequestTokens)
  expect(observations.calibration.length).toBeGreaterThan(0)
  let largest = 0n
  for (const sample of observations.calibration) {
    expect(sample.upstream, sample.name).toBe(promptOf(observations, sample.name))
    expect(BigInt(sample.counted) + cold, sample.name).toBeGreaterThanOrEqual(
      BigInt(sample.upstream),
    )
    const residual = BigInt(sample.upstream) - BigInt(sample.counted)
    if (residual > largest) largest = residual
  }
  expect(cold).toBe(largest)
})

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
        content: [
          {
            type: 'text',
            text: request.system?.[0]?.kind === 'text' ? request.system[0].text : '',
          },
        ],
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
