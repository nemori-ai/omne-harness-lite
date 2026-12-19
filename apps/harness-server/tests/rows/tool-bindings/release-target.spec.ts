import { decodeToolInstanceId } from '@omne-harness/tool-contract/provider'
import { createIndependentToolScope } from '@omne-harness/tool'
import { decodeToolOperationId, type FixedToolRequest } from '@omne-harness/tool-contract'
import { releaseTargetOf, webAccessOf } from '@omne-harness/tool-definitions'
import { describe, expect, it } from 'vitest'
import { releaseCapability } from '../../../src/rows/tool-bindings/index.ts'
import { forwardWorld } from '../../entry/tool-forward-support.ts'
import { okOf } from '../../entry/support.ts'

function scope() {
  const answer = createIndependentToolScope({
    limits: {
      authorBufferBytes: 65536,
      authorBufferItems: 100,
      authorWaitHistoryBytes: 65536,
      authorWaitHistoryItems: 100,
    },
    signal: new AbortController().signal,
    process: null,
    waits: null,
  })
  if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
  return answer.ok
}

describe('tool-bindings: the release target of a call', () => {
  it('reaches the call the release read it for, with the other attachments, and goes when the call ends', async () => {
    const w = await forwardWorld()
    try {
      const capability = releaseCapability(w.fixture.root, {
        tools: null,
        web: {
          search: { timeoutMs: 2000 },
          fetch: { maxRedirects: 5, timeoutMs: 1000, maxBodyBytes: 65536 },
        },
      })
      const input = (target?: string) => {
        const request: FixedToolRequest = {
          ...w.request('Web'),
          ...(target === undefined ? {} : { releaseTarget: target }),
        }
        if (request.availability.kind !== 'available') throw new Error('fixture availability')
        return {
          principal: w.principal,
          tenant: w.tenant,
          call: w.call,
          request,
          start: {
            kind: 'start' as const,
            operation: okOf(decodeToolOperationId('target-chain'), 'operation'),
            executor: request.availability.executor,
            execution: {
              tenant: w.tenant,
              call: w.call,
              instance: okOf(decodeToolInstanceId('target-chain-instance'), 'instance'),
              generation: 'g1',
            },
          },
        }
      }
      const released = capability(input('https://shop.test'), scope())
      expect(releaseTargetOf(released.context)).toBe('https://shop.test')
      expect(webAccessOf(released.context)).toBeDefined()
      await expect(released.finish('returned')).resolves.toHaveProperty('ok')
      expect(releaseTargetOf(released.context)).toBeUndefined()
      const plain = capability(input(), scope())
      expect(releaseTargetOf(plain.context)).toBeUndefined()
      expect(webAccessOf(plain.context)).toBeDefined()
    } finally {
      await w.close()
    }
  })
})
