import { expect, it } from 'vitest'
import { writeJsonText } from '@omne-harness/json-text'
import type { LlmModelRequest, Parameter } from '@omne-harness/model-contract'
import type { PiChatBinding } from '@omne-harness/pi-ai-transport'
import type { GoogleRecord } from '@omne-harness/pi-ai-google'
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

function withParameters(record: GoogleRecord, parameters: readonly Parameter[]): LlmModelRequest {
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

it.each(RECORDS)('writes every tool choice for $name', record =>
  withBinding(checked(recordedRequest(record)), async binding => {
    for (const [toolChoice, wire] of [
      ['auto', 'auto'],
      ['none', 'none'],
      ['required', 'required'],
      [{ name: 'get_weather' }, { type: 'function', function: { name: 'get_weather' } }],
    ] as const)
      expect(encode(binding, checked({ ...recordedRequest(record), toolChoice }))).toMatchObject({
        ok: { tool_choice: wire },
      })
  }),
)

// Argon keeps the older form: its upstream is gone, so nothing newer can be measured of it.
const REMINDED_AS_USER = RECORDS.filter(({ name }) => name !== 'google/gemini-4-argon')

it.each(REMINDED_AS_USER)(
  'ends a request to $name with a turn of the user when a reminder follows its reply',
  record =>
    withBinding(checked(recordedRequest(record)), async binding => {
      const { messages, ...rest } = recordedRequest(record) as { messages: readonly unknown[] }
      const visibility = { toHuman: false, toModel: true }
      const said = (role: string, text: string) => ({
        id: `msg_${role.padEnd(22, '0')}`,
        role,
        blocks: [{ kind: 'text', id: 'b1', visibility, text }],
      })
      const asked = {
        ...rest,
        messages: [...messages, said('assistant', '391'), said('system_reminder', 'Once more.')],
      }
      const { ok } = encode(binding, checked(asked as never)) as { ok: { messages: unknown[] } }
      expect(ok.messages.at(-1)).toEqual({
        role: 'user',
        content: '<system-reminder>\nOnce more.\n</system-reminder>',
      })
    }),
)

// Vertex lists XHIGH for Gemini Helium, Gemini 4 Neon and Hydrogen only.
const XHIGH = new Set(['google/gemini-helium', 'google/gemini-4-neon', 'google/gemini-4-hydrogen'])

it.each(RECORDS)('resolves the user levels of $name to the native levels it has', record =>
  withBinding(checked(recordedRequest(record)), async binding => {
    const native = XHIGH.has(record.name)
    for (const value of ['low', 'medium', 'high', 'xhigh'] as const) {
      const outcome = plan(
        binding,
        withParameters(record, [{ kind: 'reasoning-effort', scale: 'unified', value }]),
      ).outcome
      if (value === 'xhigh' && !native)
        expect(outcome, value).toMatchObject({
          failure: { kind: 'unsupported', field: 'reasoning-effort' },
        })
      else
        expect(outcome, value).toMatchObject({
          ok: { parameters: [{ applied: { kind: 'reasoning-effort', value } }] },
        })
    }
    for (const value of ['low', 'medium', 'high'] as const)
      expect(
        encode(binding, withParameters(record, [{ kind: 'reasoning-effort', value }])),
      ).toMatchObject({ ok: { reasoning: { effort: value } } })
  }),
)

it.each(RECORDS)(
  'refuses effort none and max and the parameters it did not measure in effect for $name',
  record =>
    withBinding(checked(recordedRequest(record)), async binding => {
      for (const parameter of [
        { kind: 'reasoning-effort', value: 'none' },
        { kind: 'reasoning-effort', value: 'max' },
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
