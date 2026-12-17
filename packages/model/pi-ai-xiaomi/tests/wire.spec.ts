import { expect, it } from 'vitest'
import { writeJsonText } from '@omne-harness/json-text'
import type { LlmModelRequest, Parameter } from '@omne-harness/model-contract'
import type { PiChatBinding } from '@omne-harness/pi-ai-transport'
import type { XiaomiRecord } from '@omne-harness/pi-ai-xiaomi'
import { checked, plan, recordedRequest, RECORDS, withBinding } from './support/requests.ts'

function encode(binding: PiChatBinding, request: LlmModelRequest) {
  const result = binding.encode({
    request,
    declaration: request.declarations[0],
    media: [],
    unaccepted: [],
  })
  return 'ok' in result
    ? { ok: JSON.parse(writeJsonText(result.ok.body)) as Record<string, unknown> }
    : result
}

function withParameters(record: XiaomiRecord, parameters: readonly Parameter[]): LlmModelRequest {
  const request = recordedRequest(record)
  const [template] = request.parameterAdoptions as { supplier: unknown; origin: object }[]
  if (template === undefined) throw new Error('fixture parameter adoption')
  return checked({
    ...request,
    parameters,
    parameterAdoptions: parameters.map(applied => ({
      supplier: template.supplier,
      applied,
      origin: { ...template.origin, requested: applied },
    })),
  })
}

it.each(RECORDS)('writes automatic and forced tool choices on $name', record =>
  withBinding(checked(recordedRequest(record)), async binding => {
    for (const [toolChoice, wire] of [
      ['auto', 'auto'],
      ['required', 'required'],
    ] as const)
      expect(encode(binding, checked({ ...recordedRequest(record), toolChoice }))).toMatchObject({
        ok: { tool_choice: wire },
      })
  }),
)

it.each(RECORDS)('writes or refuses the named tool choice as measured on $name', record =>
  withBinding(checked(recordedRequest(record)), async binding => {
    const request = checked({ ...recordedRequest(record), toolChoice: { name: 'get_weather' } })
    if (record.accepts?.namedToolChoice === true)
      expect(encode(binding, request)).toMatchObject({
        ok: { tool_choice: { type: 'function', function: { name: 'get_weather' } } },
      })
    else
      expect(encode(binding, request)).toEqual({
        failure: {
          kind: 'unsupported',
          field: 'toolChoice',
          adapter: checked(recordedRequest(record)).suppliers[0].adoption,
        },
      })
  }),
)

it.each(RECORDS)(
  'resolves each user level of $name to its namesake and writes it as itself',
  record =>
    withBinding(checked(recordedRequest(record)), async binding => {
      for (const value of ['low', 'medium', 'high', 'xhigh'] as const)
        expect(
          plan(
            binding,
            withParameters(record, [{ kind: 'reasoning-effort', scale: 'unified', value }]),
          ).outcome,
          value,
        ).toMatchObject({ ok: { parameters: [{ applied: { kind: 'reasoning-effort', value } }] } })
      for (const value of ['low', 'medium', 'high', 'xhigh'] as const)
        expect(
          encode(binding, withParameters(record, [{ kind: 'reasoning-effort', value }])),
        ).toMatchObject({ ok: { reasoning: { effort: value } } })
    }),
)

it.each(RECORDS)(
  'refuses effort none and the parameters it did not measure in effect for $name',
  record =>
    withBinding(checked(recordedRequest(record)), async binding => {
      for (const parameter of [
        { kind: 'reasoning-effort', value: 'none' },
        { kind: 'temperature', value: 0.5 },
        { kind: 'top-p', value: 0.9 },
        { kind: 'stop', value: ['\n\n'] },
        { kind: 'seed', value: '7' },
        { kind: 'frequency-penalty', value: 0.5 },
        { kind: 'presence-penalty', value: 0.5 },
      ] satisfies readonly Parameter[])
        expect(
          plan(binding, withParameters(record, [parameter])).outcome,
          `${parameter.kind} ${String(parameter.value)}`,
        ).toMatchObject({ failure: { kind: 'unsupported', field: parameter.kind } })
    }),
)
