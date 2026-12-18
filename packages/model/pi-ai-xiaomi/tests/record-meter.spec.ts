import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { readJsonText, writeJsonText } from '@omne-harness/json-text'
import type { LlmModelRequest } from '@omne-harness/model-contract'
import type { PiChatBinding } from '@omne-harness/pi-ai-transport'
import type { XiaomiRecord } from '@omne-harness/pi-ai-xiaomi'
import {
  checked,
  inputEstimate,
  measured,
  planned,
  RECORDS,
  recordedRequest,
  withBinding,
} from './support/requests.ts'

type Release = {
  stream: boolean
  tool_choice: string
  messages: { role: 'system' | 'user'; content: string | { type: string; text: string }[] }[]
  tools: { type: string; function: { name: string; description: string; parameters: unknown } }[]
}

type Observations = {
  samples: Record<string, { countedVisibleTokens: number; usage: { prompt_tokens: number } }>
}

function observationsOf(record: XiaomiRecord): Observations {
  const file = `./fixtures/observations/${record.name.slice('xiaomi/'.length)}.json`
  return JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8')) as Observations
}

function releaseOf(record: XiaomiRecord): Release {
  const file = `./fixtures/release-tools/${record.name.slice('xiaomi/'.length)}.json`
  return JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8')) as Release
}

function schemaOf(value: unknown) {
  const parsed = readJsonText(JSON.stringify(value), {
    maxBytes: 65536,
    maxDepth: 32,
    maxItems: 1024,
    maxMembers: 256,
    maxStringLength: 65536,
    maxNumberLength: 64,
  })
  if (parsed.kind !== 'ok') throw new Error('invalid released tool schema')
  return parsed.value
}

function releaseRequest(record: XiaomiRecord): LlmModelRequest {
  const template = recordedRequest(record)
  const release = releaseOf(record)
  const shown = { toHuman: true, toModel: true }
  const [instruction, ...rest] = release.messages
  if (instruction?.role !== 'system' || typeof instruction.content !== 'string')
    throw new Error('released request has no system instruction')
  let seq = 0
  const messages = rest.map(message => {
    const parts =
      typeof message.content === 'string' ? [{ text: message.content }] : message.content
    const blocks = parts.map(part => ({
      kind: 'text',
      id: `b${String(++seq)}`,
      visibility: shown,
      text: part.text,
    }))
    const id = `msg_u${String(++seq).padStart(21, '0')}`
    return message.role === 'system'
      ? { id, role: 'system_reminder', blocks }
      : { id, role: 'user', blocks }
  })
  return checked({
    ...template,
    system: [{ kind: 'text', id: 's1', visibility: shown, text: instruction.content }],
    messages,
    tools: release.tools.map(({ function: tool }) => ({
      name: tool.name,
      description: tool.description,
      argumentsSchema: schemaOf(tool.parameters),
    })),
    toolChoice: 'auto',
    parameters: [],
    parameterAdoptions: [],
  })
}

function encode(binding: PiChatBinding, request: LlmModelRequest) {
  const result = binding.encode({
    request,
    declaration: request.declarations[0],
    media: [],
    unaccepted: [],
  })
  if (!('ok' in result)) throw new Error(JSON.stringify(result.failure))
  return JSON.parse(writeJsonText(result.ok.body)) as Record<string, unknown>
}

it.each(RECORDS)(
  'sends the released 25-tool request of $name as the recorded release and counts its input',
  record =>
    withBinding(releaseRequest(record), async binding => {
      const request = releaseRequest(record)
      const release = releaseOf(record)
      const wire = encode(binding, request)
      expect(wire.model).toBe(record.name)
      expect(wire.provider).toEqual({
        order: record.serving.reports,
        allow_fallbacks: false,
        require_parameters: true,
      })
      const { model: _model, provider: _provider, ...body } = wire
      expect(body).toEqual(release)
      const estimate = inputEstimate(await measured(binding, request))
      const sample = observationsOf(record).samples['release-tools']
      if (sample === undefined) throw new Error('no release-tools sample')
      expect(estimate.amount).toBe(
        BigInt(sample.countedVisibleTokens) + BigInt(record.meter.coldRequestTokens),
      )
      expect(estimate.amount + estimate.margin).toBeGreaterThanOrEqual(
        BigInt(sample.usage.prompt_tokens),
      )
      const planning = planned(binding, request)
      expect(planning.parameters).toEqual([])
    }),
)

it.each(RECORDS)(
  'counts the recorded request of $name at its measured visible tokens plus the cold allowance',
  record =>
    withBinding(checked(recordedRequest(record)), async binding => {
      const estimate = inputEstimate(await measured(binding, checked(recordedRequest(record))))
      const sample = observationsOf(record).samples['fixture']
      if (sample === undefined) throw new Error('no fixture sample')
      expect(estimate.amount).toBe(
        BigInt(sample.countedVisibleTokens) + BigInt(record.meter.coldRequestTokens),
      )
      expect(estimate.amount + estimate.margin).toBeGreaterThanOrEqual(
        BigInt(sample.usage.prompt_tokens),
      )
    }),
)
