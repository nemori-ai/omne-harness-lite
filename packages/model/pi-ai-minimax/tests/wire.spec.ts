import { expect, it } from 'vitest'
import { writeJsonText } from '@omne-harness/json-text'
import type { LlmModelRequest, Parameter } from '@omne-harness/model-contract'
import type { PiChatBinding } from '@omne-harness/pi-ai-transport'
import { checked, plan, recordedRequest, withBinding } from './support/requests.ts'

function encode(binding: PiChatBinding, request: LlmModelRequest) {
  const result = binding.encode({
    request,
    declaration: request.declarations[0],
    media: [],
    resent: [],
  })
  return 'ok' in result
    ? { ok: JSON.parse(writeJsonText(result.ok.body)) as Record<string, unknown> }
    : result
}

function withParameters(parameters: readonly Parameter[]): LlmModelRequest {
  const request = recordedRequest()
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

it('refuses the forced and the named tool choice the pinned endpoint does not route', () =>
  withBinding(checked(recordedRequest()), async binding => {
    const supplier = checked(recordedRequest()).suppliers[0]
    for (const toolChoice of ['required', { name: 'get_weather' }])
      expect(encode(binding, checked({ ...recordedRequest(), toolChoice }))).toEqual({
        failure: { kind: 'unsupported', field: 'toolChoice', adapter: supplier.adoption },
      })
    for (const toolChoice of ['auto', 'none'])
      expect(encode(binding, checked({ ...recordedRequest(), toolChoice }))).toMatchObject({
        ok: { tool_choice: toolChoice },
      })
  }))

it('resolves each user level to its namesake and writes every native level as itself', () =>
  withBinding(checked(recordedRequest()), async binding => {
    for (const value of ['low', 'medium', 'high', 'xhigh'] as const)
      expect(
        plan(binding, withParameters([{ kind: 'reasoning-effort', scale: 'unified', value }]))
          .outcome,
      ).toMatchObject({
        ok: { parameters: [{ applied: { kind: 'reasoning-effort', value } }] },
      })
    for (const value of ['low', 'medium', 'high', 'xhigh', 'max'] as const)
      expect(encode(binding, withParameters([{ kind: 'reasoning-effort', value }]))).toMatchObject({
        ok: { reasoning: { effort: value } },
      })
  }))

it('refuses effort none and the parameters it did not measure in effect, before sending', () =>
  withBinding(checked(recordedRequest()), async binding => {
    for (const parameter of [
      { kind: 'reasoning-effort', value: 'none' },
      { kind: 'temperature', value: 0.5 },
      { kind: 'top-p', value: 0.9 },
      { kind: 'stop', value: ['\n\n'] },
      { kind: 'seed', value: '7' },
      { kind: 'frequency-penalty', value: 0.5 },
      { kind: 'presence-penalty', value: 0.5 },
    ] satisfies readonly Parameter[])
      expect(plan(binding, withParameters([parameter])).outcome, parameter.kind).toMatchObject({
        failure: { kind: 'unsupported', field: parameter.kind },
      })
  }))
