import { describe, expect, it } from 'vitest'
import type { AgentDependencies, AgentProvider, AgentRuntimeOptions } from '@omne-harness/agent'
import { createScriptedAccessCheck } from '@omne-harness/agent/testing'
import type {
  AgentExecutionId,
  AgentInstanceId,
  AgentOperationId,
  QuiesceResult,
} from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import { fail, succeed } from '@omne-harness/operation-result'
import { withLoops, type HostLoops } from '../src/loop-routing.ts'
import { caller, scope, tenants } from './host-support.ts'

const INSTANCE = 'agent-instance-routing' as AgentInstanceId
const reason = { owner: 'test', record: 'stop', revision: '1', digest: 'sha256:stop' }

// The host's split over a current provider that answers quiesce for itself, and a loop the session chose.
function routed() {
  const asked: string[] = []
  const current = {
    runtime: {
      instance: INSTANCE,
      invoke: async () => fail({ kind: 'unsupported' }),
      resume: async () => fail({ kind: 'unsupported' }),
    },
    control: {
      quiesce: async (): Promise<{ ok: QuiesceResult }> => {
        asked.push('quiesce')
        return succeed({ kind: 'drained', remaining: [], evidence: reason })
      },
      handOver: async () => fail({ kind: 'stale-advance' }),
    },
  } as unknown as AgentProvider<unknown>
  const access = createScriptedAccessCheck<unknown>()
  const dependencies = { access: access.port } as unknown as AgentDependencies<
    unknown,
    ContentBlock
  >
  const options = {
    binding: { instance: INSTANCE, tenant: tenants.a, scope, definition: scope },
    configuration: {},
  } as unknown as AgentRuntimeOptions
  const loops = {
    selection: { read: async () => succeed({ kind: 'named', name: 'script' }) },
    journal: {
      loadLoop: async () => fail({ kind: 'invalid', field: 'execution', reason: 'none' }),
    },
  } as unknown as HostLoops
  const host = { hold() {}, release() {}, report() {}, warn() {} }
  return { provider: withLoops(current, dependencies, options, loops, host), asked }
}

describe("the host's split of an instance's controls", () => {
  it('quiesces the loop engine, then the current provider; a loop invoke after it meets a draining runtime', async () => {
    const { provider, asked } = routed()
    const quiesced = await provider.control.quiesce({
      ...caller('a'),
      operation: 'quiesce-1' as AgentOperationId,
      reason,
    })
    expect(quiesced).toEqual({ ok: { kind: 'drained', remaining: [], evidence: reason } })
    expect(asked).toEqual(['quiesce'])
    const invoked = await provider.runtime.invoke({
      ...caller('a'),
      execution: 'exec-after-quiesce' as AgentExecutionId,
      operation: 'invoke-1' as AgentOperationId,
      initial: [],
      grant: null,
    } as never)
    expect(invoked).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: expect.stringContaining('draining') },
    })
  })
})
