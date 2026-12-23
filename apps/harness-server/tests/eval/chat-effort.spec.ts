import { describe, expect, it } from 'vitest'
import type { ReasoningEffort } from '@omne-harness/model-contract'
import type { ModelRequestPreparation } from '@omne-harness/model-contract/provider'
import { EVAL_CHAT_EFFORT } from '../../src/eval/model-tools.ts'
import { withEffort } from '../../src/rows/tool-bindings/models.ts'

type Requests = ModelRequestPreparation<unknown>
type Input = Parameters<Requests['prepare']>[0]

function recording() {
  const seen: Input[] = []
  const requests = {
    prepare: (input: Input) => {
      seen.push(input)
      return Promise.resolve({ failure: { kind: 'unavailable' } })
    },
  } as unknown as Requests
  return { requests, seen }
}

const inputOf = (efforts: readonly ReasoningEffort[] | undefined, parameters: readonly unknown[]) =>
  ({
    profile: { definition: { reasoningEfforts: efforts } },
    assembled: { parameters, messages: [] },
  }) as unknown as Input

const CAP = { kind: 'max-output-tokens', value: '6000' }

describe('the effort of a Models chat', () => {
  it('is high in the eval assembly', () => {
    expect(EVAL_CHAT_EFFORT).toBe('high')
  })

  it('is asked for next to the parameters of the call', async () => {
    const { requests, seen } = recording()
    await withEffort(requests, 'high')?.prepare(inputOf(['high'], [CAP]))
    expect(seen[0]?.assembled.parameters).toEqual([
      CAP,
      { kind: 'reasoning-effort', scale: 'unified', value: 'high' },
    ])
  })

  it('stays as given where the call names one or the model does not take it', async () => {
    const { requests, seen } = recording()
    const named = [{ kind: 'reasoning-effort', scale: 'unified', value: 'low' }]
    const inputs = [inputOf(['high'], named), inputOf(undefined, []), inputOf(['low'], [])]
    for (const input of inputs) await withEffort(requests, 'high')?.prepare(input)
    expect(seen).toEqual(inputs)
  })

  it('is left alone in the release: the preparation is the very one given', () => {
    const { requests } = recording()
    expect(withEffort(requests, null)).toBe(requests)
    expect(withEffort(undefined, 'high')).toBeUndefined()
  })
})
