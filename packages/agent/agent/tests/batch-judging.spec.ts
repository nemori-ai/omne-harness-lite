import { describe, expect, it } from 'vitest'
import type { ContentBlock } from '@omne-harness/content-block'
import type { ActionId, Failure } from '@omne-harness/agent-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import { BatchJudging } from '../src/engine/batch-judging.ts'
import type { BatchCall, BatchSteps } from '../src/engine/batch-steps.ts'
import type { LoopDrive } from '../src/engine/drive.ts'
import { testAdoption, testEvidence, testToolDefinition } from '../src/testing/fixtures.ts'
import { execution, type Principal } from './journal-support.ts'
import { alice } from './loop-support.ts'

const ACTION = 'step-2/tool/0' as ActionId
const BATCH = {
  kind: 'asked',
  call: 3,
  target: { kind: 'act', actions: [ACTION] },
  request: { model: 2, attempt: 1, ids: ['call-a'] },
  fed: false,
} as unknown as BatchCall
const VIEW = {
  acts: [{ call: 3, action: ACTION, verdict: null, slot: null }],
  cards: [],
} as never
const READ = { revision: '7', entries: [], controls: [], effects: [] } as never

const away = (owner: string): Extract<Failure, { kind: 'unavailable' }> => ({
  kind: 'unavailable',
  owner,
  diagnostic: 'not now',
})

/** Judges a batch of one action with these ports in place of ones that answer. */
async function judged(ports: Readonly<Record<'admit' | 'describe' | 'prepare', unknown>>) {
  const waited: Failure[] = []
  const written: unknown[] = []
  const host = {
    execution: execution(),
    at: () => ({ ...alice, execution: execution() }),
    deps: {
      admission: { admit: async () => ports.admit },
      toolRequests: { describe: async () => ports.describe, prepare: async () => ports.prepare },
    },
    pass: async () => ({ effect: { route: 'go', subject: {} } }),
    cards: { rounds: () => [] },
    wakesOn: () => {},
    unless: (failure: Failure) => {
      waited.push(failure)
      return 'idle'
    },
    commit: async (...commit: unknown[]) => {
      written.push(commit)
      return 'progress'
    },
  } as unknown as LoopDrive<Principal, ContentBlock>
  const steps = {
    proposed: async () =>
      succeed({
        action: ACTION,
        original: { kind: 'tool_call', id: 'call-a', name: 'read_file', arguments: '{}' },
        effectiveArguments: '{}',
      }),
  } as unknown as BatchSteps<Principal, ContentBlock>
  const step = await new BatchJudging(host, steps).judge(READ, VIEW, BATCH)
  return { step, waited, written }
}

const ANSWERING = {
  describe: succeed({ kind: 'tool', definition: testToolDefinition(testAdoption('read_file')) }),
  admit: succeed({ kind: 'allow', evidence: testEvidence('admission/allow') }),
  prepare: fail(away('toolRequests')),
}

describe('a batch judged while a dependency is away (Agent SPEC「动作与工具」)', () => {
  it.each([
    [
      'admission',
      { admit: succeed({ kind: 'unavailable', diagnostic: 'not now' }) },
      'agentActionAdmission',
    ],
    ['the call of admission', { admit: fail(away('policy')) }, 'policy'],
    ['what describes the tool', { describe: fail(away('toolCatalog')) }, 'toolCatalog'],
    ['what prepares the request', {}, 'toolRequests'],
  ])(
    'waits for the dependency as any other step does, and writes nothing: %s',
    async (_, ports, owner) => {
      const { step, waited, written } = await judged({ ...ANSWERING, ...ports })
      expect(step).toBe('idle')
      expect(waited).toEqual([away(owner)])
      expect(written).toEqual([])
    },
  )
})
