import { describe, expect, it } from 'vitest'
import {
  createLoopRuntime,
  type AgentConfiguration,
  type AgentRuntimeOptions,
} from '@omne-harness/agent'
import { createTestAgentDependencies } from '@omne-harness/agent/testing'
import type {
  CallerCommit,
  CommandReceipt,
  Failure,
  LoopRecordRead,
} from '@omne-harness/agent-contract'
import { succeed } from '@omne-harness/operation-result'
import { Writes } from '../src/engine/writes.ts'
import { options, registrationHandle, take, watched, type Dependencies } from './factory-support.ts'
import {
  access,
  adoption,
  evidence,
  execution,
  failure,
  instance,
  ok,
  tenantA,
  type Principal,
} from './journal-support.ts'

// What creating a loop runtime refuses, field by field and in the order Agent SPEC 153 and 158 give; a creation
// that passes calls no dependency. Its commits name only the participants the configuration declares.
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
  const loops = loose({
    journal: {},
    definitions: {
      facts: async () => ({ ok: { definitions: { kind: 'any' }, modelKinds: { kind: 'any' } } }),
    },
    runs: {},
  })
  const created = createLoopRuntime({ ...dependencies, loops }, creation, reports)
  return { created, calls }
}

function refused(...args: Parameters<typeof create>): Failure {
  const { created, calls } = create(...args)
  expect(calls, 'a refused creation calls no dependency').toEqual([])
  return failure(created)
}

describe('creation refuses a configuration value out of range as invalid', () => {
  const cases: readonly [keyof AgentConfiguration, unknown, string][] = [
    ['observerBufferBytes', 0, 'observerBufferBytes'],
    ['observerBufferBytes', 1.5, 'observerBufferBytes'],
    ['observerBufferBytes', Number.MAX_SAFE_INTEGER + 1, 'observerBufferBytes'],
    ['observerBufferBytes', '1024', 'observerBufferBytes'],
    ['reconciliationDelaysMs', [], 'reconciliationDelaysMs'],
    ['reconciliationDelaysMs', [-1], 'reconciliationDelaysMs'],
    ['reconciliationDelaysMs', [1000, -1], 'reconciliationDelaysMs'],
    ['reconciliationDelaysMs', [0.5], 'reconciliationDelaysMs'],
    ['reconciliationDelaysMs', [Number.POSITIVE_INFINITY], 'reconciliationDelaysMs'],
    ['reconciliationDelaysMs', 1000, 'reconciliationDelaysMs'],
    ['reconciliationBatchLimit', 0, 'reconciliationBatchLimit'],
    ['reconciliationBatchLimit', Number.NaN, 'reconciliationBatchLimit'],
    ['denialBackoffMs', -1, 'denialBackoffMs'],
    ['brokenReplyDelaysMs', [1000, -1], 'brokenReplyDelaysMs'],
    ['brokenReplyDelaysMs', 1000, 'brokenReplyDelaysMs'],
    ['toolConcurrency', 0, 'toolConcurrency'],
    ['toolConcurrency', -3, 'toolConcurrency'],
    ['jointCommits', 'message', 'jointCommits'],
    ['jointCommits', ['none'], 'jointCommits'],
    ['jointCommits', ['message', 'message'], 'jointCommits'],
    ['coordination', 'both', 'coordination'],
    ['coordination', undefined, 'coordination'],
    ['coordination', null, 'coordination'],
    ['loopGuardPolicy', null, 'loopGuardPolicy'],
    ['loopGuardPolicy', { ...adoption('loop-guard'), digest: '' }, 'loopGuardPolicy.digest'],
    ['loopGuardPolicy', { owner: 'o', name: 'n', revision: '1' }, 'loopGuardPolicy.digest'],
    ['loopGuardPolicy', { ...adoption('loop-guard'), extra: 'x' }, 'loopGuardPolicy.extra'],
    ['maxLoopCalls', 0, 'maxLoopCalls'],
    ['maxLoopCalls', 2.5, 'maxLoopCalls'],
    ['maxLoopCalls', '50', 'maxLoopCalls'],
    ['maxLoopCalls', null, 'maxLoopCalls'],
  ]
  it.each(cases)('%s = %j is invalid at configuration.%s', (key, value, field) => {
    const answer = refused(undefined, options({ [key]: loose(value) }))
    expect(answer).toMatchObject({ kind: 'invalid', field: `configuration.${field}` })
  })

  it('accepts the bounds: zero delays and the largest safe capacities', () => {
    const { created, calls } = create(
      undefined,
      options({
        observerBufferBytes: Number.MAX_SAFE_INTEGER,
        reconciliationBatchLimit: Number.MAX_SAFE_INTEGER,
        toolConcurrency: Number.MAX_SAFE_INTEGER,
        maxLoopCalls: Number.MAX_SAFE_INTEGER,
        reconciliationDelaysMs: [0],
        denialBackoffMs: 0,
      }),
    )
    ok(created)
    expect(calls).toEqual([])
  })

  it('takes maxLoopCalls as optional, and its smallest value', () => {
    const without = options()
    expect('maxLoopCalls' in without.configuration).toBe(false)
    ok(create(undefined, without).created)
    ok(create(undefined, options({ maxLoopCalls: 1 })).created)
  })

  it('reports the configuration before the binding', () => {
    const base = options({ toolConcurrency: 0 })
    const creation = { ...base, binding: { ...base.binding, instance: loose('') } }
    expect(refused(undefined, creation)).toMatchObject({
      kind: 'invalid',
      field: 'configuration.toolConcurrency',
    })
  })
})

describe('creation refuses a binding field that is not well formed as invalid', () => {
  const base = options()
  const cases: readonly [string, unknown, string][] = [
    ['instance', '', 'binding.instance'],
    ['instance', 'has space', 'binding.instance'],
    ['tenant', { name: 'TenantId', organization: 'org', account: 'acc' }, 'binding.tenant'],
    ['scope', { owner: 'o', record: 'r', revision: '1' }, 'binding.scope.digest'],
    ['definition', { ...adoption('definition'), name: '' }, 'binding.definition.name'],
  ]
  it.each(cases)('binding.%s = %j is invalid at %s', (key, value, field) => {
    const creation = { ...base, binding: { ...base.binding, [key]: loose(value) } }
    expect(refused(undefined, creation)).toMatchObject({ kind: 'invalid', field })
  })
})

describe('creation and the registration handle', () => {
  it('refuses the handle of another instance as denied, and never calls it', () => {
    const called: string[] = []
    const answer = refused(dependencies => ({
      ...dependencies,
      registration: registrationHandle(instance('instance-2'), called),
    }))
    expect(answer.kind).toBe('denied')
    expect(called).toEqual([])
  })

  it('accepts the handle of the bound instance and does not call it while creating', () => {
    const called: string[] = []
    const { created, calls } = create(dependencies => ({
      ...dependencies,
      registration: registrationHandle(instance(), called),
    }))
    ok(created)
    expect([...calls, ...called]).toEqual([])
  })

  it('creates without a registration: a runtime without a directory route', () => {
    ok(create(dependencies => ({ ...dependencies, registration: null })).created)
  })
})

describe('creation refuses an absent required dependency as unavailable', () => {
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
  ] as const)('refuses an absent %s, naming it', name => {
    const answer = refused(dependencies => ({ ...dependencies, [name]: loose(undefined) }))
    expect(answer).toMatchObject({ kind: 'unavailable', owner: OWNER })
    expect(answer.kind === 'unavailable' && answer.diagnostic).toContain(name)
  })

  it('reports the binding before an absent dependency', () => {
    const base = options()
    const creation = { ...base, binding: { ...base.binding, instance: loose('') } }
    const answer = refused(dependencies => ({ ...dependencies, journal: loose(null) }), creation)
    expect(answer).toMatchObject({ kind: 'invalid', field: 'binding.instance' })
  })
})

describe('creation refuses a joint commit kind the Journal does not declare as unsupported', () => {
  it('refuses message when the Journal declares no participant', () => {
    expect(refused(undefined, options({ jointCommits: ['message'] }))).toEqual({
      kind: 'unsupported',
    })
  })

  it('refuses when one kind of several is missing', () => {
    const creation = options({ jointCommits: ['message', 'custody'] })
    expect(refused(undefined, creation, { participants: ['message', 'processed'] })).toEqual({
      kind: 'unsupported',
    })
  })

  it('creates when every kind is declared, in any order', () => {
    const { created, calls } = create(
      undefined,
      options({ jointCommits: ['custody', 'message'] }),
      {
        participants: ['message', 'custody'],
      },
    )
    ok(created)
    expect(calls).toEqual([])
  })

  it('creates when all four kinds are declared', () => {
    const all = ['message', 'context-transition', 'custody', 'processed'] as const
    const { created, calls } = create(undefined, options({ jointCommits: all }), {
      participants: all,
    })
    ok(created)
    expect(calls).toEqual([])
  })

  it('reports an absent Journal as unavailable, not unsupported', () => {
    const answer = refused(
      dependencies => ({ ...dependencies, journal: loose(undefined) }),
      options({ jointCommits: ['message'] }),
    )
    expect(answer).toMatchObject({ kind: 'unavailable', owner: OWNER })
  })
})

describe('creation refuses a coordination mode the Journal binding does not have as unsupported', () => {
  it('refuses a coordinated binding under a standalone configuration', () => {
    const creation = options({ coordination: 'standalone' })
    expect(refused(undefined, creation, { coordination: 'coordinated' })).toEqual({
      kind: 'unsupported',
    })
  })

  it('refuses a standalone binding under a coordinated configuration', () => {
    expect(refused(undefined, options({ coordination: 'coordinated' }))).toEqual({
      kind: 'unsupported',
    })
  })

  it('refuses a binding that declares no coordination mode', () => {
    const answer = refused(dependencies => ({
      ...dependencies,
      journal: {
        ...dependencies.journal,
        capabilities: loose({ participants: dependencies.journal.capabilities.participants }),
      },
    }))
    expect(answer).toEqual({ kind: 'unsupported' })
  })

  it('creates a coordinated runtime when the binding declares coordinated', () => {
    const { created, calls } = create(undefined, options({ coordination: 'coordinated' }), {
      coordination: 'coordinated',
    })
    ok(created)
    expect(calls).toEqual([])
  })

  it('checks the mode before the joint commit kinds', () => {
    const creation = options({ coordination: 'coordinated', jointCommits: ['message'] })
    expect(refused(undefined, creation)).toEqual({ kind: 'unsupported' })
  })
})

describe('a created loop runtime', () => {
  it('is idle for the bound instance, and creating it calls no dependency', () => {
    const { created, calls } = create(undefined, options({ jointCommits: ['message'] }), {
      participants: ['message'],
    })
    const runtime = ok(created)
    expect(runtime.state()).toEqual({ kind: 'idle', instance: instance() })
    expect(runtime.observation.instance).toBe(instance())
    expect(calls).toEqual([])
  })

  it('shows idle to an observer, checking its access once', async () => {
    const { created, calls } = create()
    const controller = new AbortController()
    const [first] = await take(
      ok(created).observation.observe({
        principal: 'alice',
        tenant: tenantA,
        signal: controller.signal,
      }),
      1,
    )
    controller.abort()
    expect(first).toEqual({ kind: 'state', value: { kind: 'idle', instance: instance() } })
    expect(calls).toEqual(['access.check'])
  })

  it('is independent of another runtime created with the same binding', () => {
    const first = ok(create().created)
    const second = ok(create().created)
    expect(first).not.toBe(second)
    expect(first.observation).not.toBe(second.observation)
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
