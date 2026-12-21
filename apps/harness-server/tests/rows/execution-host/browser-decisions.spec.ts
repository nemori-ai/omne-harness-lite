import { afterAll, describe, expect, it } from 'vitest'
import { createNetworkResources } from '@omne-harness/pi-ai-transport'
import type { DecisionRequest, Decisions } from '@omne-harness/pi-ai-transport/decisions'
import { createBrowserDecisionsOracle } from '../../../src/rows/execution-host/browser-decisions.ts'

const network = createNetworkResources({
  maxConnections: 2,
  idleConnectionTimeoutMs: 5_000,
})
afterAll(async () => {
  await network.close()
})

describe('production browser decisions oracle adapter (pi-ai-transport)', () => {
  it('returns null without calling Decisions when candidates < 2 or credential is missing', async () => {
    const missingOracle = createBrowserDecisionsOracle(() => ({ kind: 'missing' }), network)
    expect(
      await missingOracle.rerank?.({
        query: 'save profile',
        role: 'button',
        candidates: [
          { ref: '1.1~0~1', role: 'button', name: 'Cancel', states: [] },
          { ref: '1.1~0~2', role: 'button', name: 'Save', states: [] },
        ],
        limit: 4,
      }),
    ).toBeNull()
  })

  it('reranks candidates by decision probability and excludes the none bucket', async () => {
    const seen: DecisionRequest[] = []
    const stubDecisions: Decisions = {
      async decide(request) {
        seen.push(request)
        return {
          ok: {
            model: request.model,
            answers: {
              best: {
                type: 'choice',
                choice: 'e2',
                probabilities: { e1: 0.05, e2: 0.88, none: 0.07 },
              },
            },
            usage: { input_tokens: 10, output_tokens: 2 },
          },
        }
      },
    }
    const oracle = createBrowserDecisionsOracle(
      () => ({ kind: 'key', value: 'sk-test' }),
      network,
      {
        decisions: stubDecisions,
      },
    )
    const ranked = await oracle.rerank?.({
      query: 'persist profile changes',
      role: 'button',
      candidates: [
        { ref: '1.1~0~1', role: 'button', name: 'Cancel', states: [] },
        { ref: '1.1~0~2', role: 'button', name: 'Save', states: [] },
      ],
      limit: 2,
    })
    expect(ranked).toEqual(['1.1~0~2', '1.1~0~1'])
    expect(seen).toHaveLength(1)
    expect(seen[0]?.model).toBe('typesafe/jev-1.14')
  })

  it('falls back to choice when probabilities are absent and returns null on transport failure', async () => {
    const choiceOnly = createBrowserDecisionsOracle(
      () => ({ kind: 'key', value: 'sk-ok' }),
      network,
      {
        decisions: {
          async decide(request) {
            return {
              ok: {
                model: request.model,
                answers: { best: { type: 'choice', choice: 'e2' } },
                usage: { input_tokens: 8, output_tokens: 1 },
              },
            }
          },
        },
      },
    )
    expect(
      await choiceOnly.rerank?.({
        query: 'save',
        role: 'button',
        candidates: [
          { ref: '1.1~0~1', role: 'button', name: 'Cancel', states: [] },
          { ref: '1.1~0~2', role: 'button', name: 'Save', states: [] },
        ],
        limit: 1,
      }),
    ).toEqual(['1.1~0~2'])

    const failing = createBrowserDecisionsOracle(() => ({ kind: 'key', value: 'sk-ok' }), network, {
      decisions: {
        async decide() {
          return { failure: { kind: 'unavailable', dispatch: 'not-sent' } }
        },
      },
    })
    expect(
      await failing.rerank?.({
        query: 'save',
        role: 'button',
        candidates: [
          { ref: '1.1~0~1', role: 'button', name: 'Cancel', states: [] },
          { ref: '1.1~0~2', role: 'button', name: 'Save', states: [] },
        ],
        limit: 1,
      }),
    ).toBeNull()
  })
})
