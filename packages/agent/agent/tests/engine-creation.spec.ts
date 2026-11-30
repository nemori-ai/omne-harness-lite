import { describe, expect, it } from 'vitest'
import { createLoopRuntime, type AgentRuntimeOptions } from '@omne-harness/agent'
import { createTestAgentDependencies } from '@omne-harness/agent/testing'
import type {
  CallerCommit,
  CommandReceipt,
  Failure,
  LoopRecordRead,
} from '@omne-harness/agent-contract'
import { succeed } from '@omne-harness/operation-result'
import { Writes } from '../src/engine/writes.ts'
import { options, registrationHandle, watched, type Dependencies } from './factory-support.ts'
import {
  access,
  evidence,
  execution,
  failure,
  instance,
  ok,
  type Principal,
} from './journal-support.ts'

// The engine refuses at creation what the current runtime refuses, in the same order and with the same answer
// (Agent SPEC 153, 158); its commits name only the participants the configuration declares.
const OWNER = '@omne-harness/agent'
type JointKind = 'message' | 'context-transition' | 'custody' | 'processed'
const loose = (value: unknown) => value as never
const reports = { stopped() {}, endedFailed() {}, waiting() {} }

function create(
  configure: (dependencies: Dependencies) => Dependencies = dependencies => dependencies,
  creation: AgentRuntimeOptions = options(),
  journal: Readonly<{ participants?: readonly JointKind[]; coordination?: 'coordinated' }> = {},
) {
  const assembly = createTestAgentDependencies<Principal>({ journal })
  const { dependencies, calls } = watched(configure(assembly.dependencies))
  const loops = loose({ journal: {}, definitions: {}, programs: {}, runs: {} })
  const created = createLoopRuntime({ ...dependencies, loops }, creation, reports)
  return { created, calls }
}

function refused(...args: Parameters<typeof create>): Failure {
  const { created, calls } = create(...args)
  expect(calls, 'a refused creation calls no dependency').toEqual([])
  return failure(created)
}

describe('the creation of a loop runtime', () => {
  it('refuses a configuration value out of range as invalid, before the binding', () => {
    const base = options({ toolConcurrency: 0 })
    const creation = { ...base, binding: { ...base.binding, instance: loose('') } }
    expect(refused(undefined, creation)).toMatchObject({
      kind: 'invalid',
      field: 'configuration.toolConcurrency',
    })
  })

  it('refuses a binding field that is not well formed as invalid', () => {
    const base = options()
    const creation = { ...base, binding: { ...base.binding, instance: loose('has space') } }
    expect(refused(undefined, creation)).toMatchObject({
      kind: 'invalid',
      field: 'binding.instance',
    })
  })

  it('refuses the registration handle of another instance as denied, and never calls it', () => {
    const called: string[] = []
    const answer = refused(dependencies => ({
      ...dependencies,
      registration: registrationHandle(instance('instance-2'), called),
    }))
    expect(answer.kind).toBe('denied')
    expect(called).toEqual([])
  })

  it.each([
    'journal',
    'access',
    'models',
    'adoptions',
    'conditions',
    'requests',
    'selection',
    'handoff',
    'clock',
  ] as const)('refuses an absent %s as unavailable, naming it', name => {
    const answer = refused(dependencies => ({ ...dependencies, [name]: loose(undefined) }))
    expect(answer).toMatchObject({ kind: 'unavailable', owner: OWNER })
    expect(answer.kind === 'unavailable' && answer.diagnostic).toContain(name)
  })

  it('refuses a coordination mode the Journal binding does not have as unsupported', () => {
    const creation = options({ coordination: 'coordinated', jointCommits: ['message'] })
    expect(refused(undefined, creation)).toEqual({ kind: 'unsupported' })
  })

  it('refuses a joint commit kind the Journal does not declare as unsupported', () => {
    const creation = options({ jointCommits: ['message', 'custody'] })
    expect(refused(undefined, creation, { participants: ['message', 'processed'] })).toEqual({
      kind: 'unsupported',
    })
  })

  it('creates an idle runtime when every check passes, calling no dependency', () => {
    const { created, calls } = create(undefined, options({ jointCommits: ['message'] }), {
      participants: ['message'],
    })
    expect(ok(created).state()).toEqual({ kind: 'idle', instance: instance() })
    expect(calls).toEqual([])
  })
})

describe('the joint commits of a loop record', () => {
  const at = { ...access, execution: execution() }
  const read = { revision: '1' } as unknown as LoopRecordRead
  const result = loose({})
  const callers: CallerCommit[] = [
    { kind: 'message', message: loose({}), source: evidence('m'), admission: evidence('a') },
    { kind: 'context-transition', value: loose({}), admission: evidence('a') },
    { kind: 'processed', result, consumption: loose('c'), completion: evidence('done') },
  ]

  it('names only the participants the configuration declares: another kind is written as none', async () => {
    const named: string[] = []
    const drive = {
      at: () => at,
      authority: loose({}),
      dependency: false,
      endedFailed() {},
      unless: () => 'idle',
      deps: {
        loops: {
          journal: {
            appendLoop: (input: Readonly<{ caller: CallerCommit }>) => {
              named.push(input.caller.kind)
              return Promise.resolve(succeed(loose({}) as CommandReceipt))
            },
          },
        },
      },
    }
    const writes = new Writes(loose(drive), ['processed'])
    for (const [index, caller] of callers.entries())
      expect(await writes.write(read, 1, `phase-${index}`, { caller })).toBe('progress')
    expect(named).toEqual(['none', 'none', 'processed'])
    expect(writes.joins('context-transition')).toBe(false)
    expect(writes.joins('processed')).toBe(true)
  })
})
