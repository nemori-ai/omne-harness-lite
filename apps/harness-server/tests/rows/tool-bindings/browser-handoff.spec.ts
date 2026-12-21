import type { Context } from '@deepseek-ai/cordis'
import { succeed, fail } from '@omne-harness/operation-result'
import { createIndependentToolScope } from '@omne-harness/tool'
import { encodeToolInvocationRef, type ToolCallContact } from '@omne-harness/tool-contract'
import { segmentContextOf } from '@omne-harness/tool-contract/provider'
import { browserHandoffOf } from '@omne-harness/tool-definitions'
import { invocationSourceIdentities } from '@omne-harness/tool-host-local'
import { expect, it } from 'vitest'
import { attachReleaseBrowserHandoff } from '../../../src/rows/browser/tool-bindings.ts'
import { forwardWorld } from '../../entry/tool-forward-support.ts'

function scope() {
  const made = createIndependentToolScope({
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
  if ('failure' in made) throw new Error(JSON.stringify(made.failure))
  return made.ok
}

it('gives a Browser call its own reference as the token, and asks the runtime whether that call still holds', async () => {
  const w = await forwardWorld()
  try {
    const answers: (ToolCallContact | 'failure')[] = [
      { kind: 'holding' },
      { kind: 'settled' },
      { kind: 'not-accepted' },
      { kind: 'unknown' },
      'failure',
    ]
    const asked: string[] = []
    const runtime = {
      queries: {
        contact: async ({ reference }: { reference: string }) => {
          asked.push(reference)
          const next = answers.shift()
          return next === 'failure' || next === undefined
            ? fail({ kind: 'unavailable', dependency: 'storage' })
            : succeed(next)
        },
      },
    }
    const ctx = { get: () => runtime } as unknown as Context
    const input = {
      principal: w.principal,
      tenant: w.tenant,
      call: w.call,
      request: w.request('Web'),
    }
    const attached = attachReleaseBrowserHandoff(ctx, input, scope())
    const port = browserHandoffOf(segmentContextOf(attached.context))
    const { admission } = invocationSourceIdentities(w.tenant, input.request.consumer)
    const own = encodeToolInvocationRef({ tenant: w.tenant, call: w.call, admission })
    if ('failure' in own) throw new Error('reference')
    expect(port?.token).toBe(own.ok)
    const waits = []
    for (let index = 0; index < 5; index += 1) waits.push(await port?.cardWaits(own.ok))
    expect(waits).toEqual(['yes', 'no', 'no', 'unknown', 'unknown'])
    expect(await port?.cardWaits('not a reference')).toBe('unknown')
    expect(asked).toHaveLength(5)
    const absent = attachReleaseBrowserHandoff(
      { get: () => undefined } as unknown as Context,
      input,
      scope(),
    )
    expect(await browserHandoffOf(absent.context)?.cardWaits(own.ok)).toBe('unknown')
  } finally {
    await w.close()
  }
})
