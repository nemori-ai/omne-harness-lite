import { Context, Service } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import {
  decodeAgentExecutionId,
  decodeAgentOperationId,
  decodeExecutionAttachmentId,
  decodeExecutionRevision,
  type Access,
  type AgentExecutionHandle,
  type AgentInstanceId,
  type AgentRuntime,
  type CommandReceipt,
  type ExecutionControl,
  type ExecutionStatusSnapshot,
  type Failure,
  type Reply,
} from '@omne-harness/agent-contract'
import {
  AgentExecutionControlService,
  AgentExecutionRecoveryService,
  AgentInstanceProvisionService,
  agentInstancesKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import { createMemoryInstanceProvision } from '@omne-harness/agent-cordis-contract/testing'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  decodeModelCallId,
  decodeModelOperationId,
  encodeModelInvocationRef,
} from '@omne-harness/model-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type {
  Adoption,
  AgentDrivePort,
  AgentInstanceRef,
  DriveTarget,
  RunState,
  SessionAccess,
  SessionFaces,
  SessionId,
  WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  evidence,
  inputId,
  memoryAccess,
  memoryOtherAccess,
  operationId,
  sessionId,
  userMessage,
  TESTING_SOURCES,
} from '@omne-harness/session-contract/testing'
import {
  SessionExecutionLogService,
  SessionService,
  sessionAgentDriveKey,
} from '@omne-harness/session-cordis-contract/cordis'
import {
  decodeToolCallId,
  decodeToolOperationId,
  encodeToolInvocationRef,
} from '@omne-harness/tool-contract'
import { createSessionAgentDrivePlugin, sessionScopeEvidence } from '../src/cordis/agent-drive.ts'
import { decodeSessionSlotRef, encodeSessionSlotRef } from '../src/slot-ref.ts'

const samples = [
  {
    name: 'plain texts',
    session: sessionId('session-1'),
    adoption: {
      owner: 'conformance',
      name: 'assistant@1',
      revision: '1',
      digest: 'sha256:assistant@1',
    },
    text: '["slot1","session-1","conformance","assistant@1","1","sha256:assistant@1"]',
  },
  {
    name: 'texts that JSON must escape, and non-ASCII text that it keeps',
    session: sessionId('sess-"引号"\\终'),
    adoption: { owner: 'assets/agents', name: '定义 A', revision: '42', digest: 'sha256:00ff' },
    text: '["slot1","sess-\\"引号\\"\\\\终","assets/agents","定义 A","42","sha256:00ff"]',
  },
] as const

describe('the session slot reference', () => {
  for (const sample of samples)
    it(`${sample.name}: encodes to the sample text and parses back to its slot`, () => {
      const ref = encodeSessionSlotRef({ session: sample.session, adoption: sample.adoption })
      expect(ref).toEqual({ owner: 'agent', id: sample.text })
      expect(decodeSessionSlotRef({ owner: 'agent', id: sample.text })).toEqual({
        ok: { session: sample.session, adoption: sample.adoption },
      })
    })

  it.each([
    ['an owner that is not agent', { owner: 'tool', id: samples[0].text }],
    ['an id that is not JSON', { owner: 'agent', id: 'slot1:session-1' }],
    ['five elements', { owner: 'agent', id: '["slot1","s","o","n","1"]' }],
    ['seven elements', { owner: 'agent', id: '["slot1","s","o","n","1","d","x"]' }],
    ['an element that is not a text', { owner: 'agent', id: '["slot1","s","o","n",1,"d"]' }],
    ['another rule version', { owner: 'agent', id: '["slot2","s","o","n","1","d"]' }],
    [
      'a text that is not the canonical encoding',
      { owner: 'agent', id: '[ "slot1","s","o","n","1","d"]' },
    ],
    ['an object instead of an array', { owner: 'agent', id: '{"slot1":"s"}' }],
  ])('refuses %s', (_name, ref) => {
    const decoded = decodeSessionSlotRef(ref as AgentInstanceRef)
    expect(decoded).toHaveProperty('failure.kind', 'malformed')
  })
})

const A = memoryAccess<unknown>('unused')
const B = memoryOtherAccess<unknown>('unused')
const runAdoption: Adoption = samples[0].adoption
const EXECUTION = 'execution-1'
const INVOKE = 'dop_invoke-1'

function textOf(tenant: TenantId): string {
  const encoded = tenantCodec.encode(tenant)
  if (!encoded.ok) throw new Error('fixture: tenant')
  return encoded.value
}
const coordinatorOf = (tenant: TenantId, session: SessionId) =>
  `coordinator:${textOf(tenant)}:${session}`

function must<T>(outcome: Outcome<T, unknown>): T {
  if ('ok' in outcome) return outcome.ok
  throw new Error(`fixture: ${JSON.stringify(outcome)}`)
}
const agentRevision = must(decodeExecutionRevision('revision-7'))

function activeRun(instance: AgentInstanceRef | null, adopted: Adoption = runAdoption): RunState {
  return {
    kind: 'active',
    run: 'run-1' as never,
    adoption: adopted,
    initial: [inputId('input-1')],
    advance:
      instance === null ? null : { run: 'run-1' as never, attempt: 'attempt-1' as never, instance },
    ordinal: '1',
    execution: { execution: EXECUTION, revision: null, evidence: null, readThrough: '0' },
    revision: '1' as WorkSnapshot['revision'],
  }
}

type Call = Readonly<{ method: string; input: unknown }>

function receiptFor(operation: unknown, record: string): CommandReceipt {
  return {
    operation: must(decodeAgentOperationId(operation)),
    execution: must(decodeAgentExecutionId(EXECUTION)),
    revision: agentRevision,
    evidence: evidence(record),
    state: 'accepted',
  }
}

async function assembled(
  options: {
    mount?: readonly string[]
    loopAttendance?: Parameters<typeof createSessionAgentDrivePlugin>[0]['loopAttendance']
  } = {},
) {
  const ctx = new Context()
  const logged: { name: string; type: string }[] = []
  ctx.logger.exporter({
    export: message => logged.push({ name: message.name, type: message.type }),
  })
  const faults = { principal: false }
  const calls: Call[] = []
  const callers: unknown[] = []
  const principalsAsked: unknown[] = []
  const runs = new Map<string, RunState>([
    [
      JSON.stringify([textOf(A.tenant), A.session]),
      activeRun(encodeSessionSlotRef({ session: A.session, adoption: runAdoption })),
    ],
  ])
  const controls = new Map<string, readonly unknown[]>()
  const unattended = new Set<string>()
  const runKey = (access: { tenant: TenantId; session: SessionId }) =>
    JSON.stringify([textOf(access.tenant), access.session])
  const owns = (access: SessionAccess<unknown>) =>
    runs.has(runKey(access)) && access.principal === coordinatorOf(access.tenant, access.session)

  const script = {
    invoke: [] as ((
      instance: AgentInstanceId,
    ) => Outcome<'handle', Failure> | Promise<Outcome<'handle', Failure>>)[],
    query: [] as Awaited<ReturnType<AgentExecutionRecoveryService<unknown>['query']>>[],
    status: [] as Awaited<ReturnType<AgentExecutionRecoveryService<unknown>['status']>>[],
    contact: [] as Awaited<ReturnType<AgentExecutionRecoveryService<unknown>['contact']>>[],
    handOver: [] as Awaited<ReturnType<AgentExecutionRecoveryService<unknown>['handOver']>>[],
    submit: [] as Outcome<CommandReceipt, Failure>[],
    control: [] as Outcome<CommandReceipt, Failure>[],
    close: [] as Awaited<ReturnType<AgentRuntime<unknown>['close']>>[],
    unsettled: [] as Awaited<ReturnType<SessionExecutionLogService['unsettled']>>[],
  }

  const handleOf = (instance: AgentInstanceId): AgentExecutionHandle<unknown> => ({
    execution: must(decodeAgentExecutionId(EXECUTION)),
    input: {
      submit: async input => {
        calls.push({ method: `submit@${instance}`, input })
        return script.submit.shift() ?? succeed(receiptFor(input.operation, 'submitted'))
      },
    },
    control: { control: async () => fail({ kind: 'unsupported' }) },
    output: {
      read: async () => fail({ kind: 'unsupported' }),
      events: () => {
        throw new Error('not used')
      },
      acknowledge: async () => fail({ kind: 'unsupported' }),
    },
  })
  const runtimeOf = (instance: AgentInstanceId): AgentRuntime<unknown> => {
    const started = async (
      method: string,
      input: unknown,
    ): Reply<AgentExecutionHandle<unknown>> => {
      calls.push({ method: `${method}@${instance}`, input })
      const next = script.invoke.shift()
      const answer = next === undefined ? succeed('handle' as const) : await next(instance)
      return 'ok' in answer ? succeed(handleOf(instance)) : answer
    }
    return {
      instance,
      invoke: input => started('invoke', input),
      resume: input => started('resume', input),
      close: async input => {
        calls.push({ method: `close@${instance}`, input })
        return script.close.shift() ?? succeed({ kind: 'closing' })
      },
    }
  }

  const provision = createMemoryInstanceProvision<unknown>({
    create: async (_slot, instance) => succeed(runtimeOf(instance)),
    check: (access: Access<unknown>, operation) => {
      if (operation !== 'reserve') return succeed(undefined)
      const ownTenant =
        typeof access.principal === 'string' &&
        access.principal.startsWith(`coordinator:${textOf(access.tenant)}:`)
      return ownTenant ? succeed(undefined) : fail({ kind: 'denied', action: 'reserve' })
    },
  })
  const acquired: unknown[] = []

  class Provision extends AgentInstanceProvisionService<unknown> {
    readonly acquire: AgentInstanceProvisionService<unknown>['acquire'] = input => {
      acquired.push(input)
      return provision.provision.acquire(input)
    }
  }
  class Directory extends Service {
    constructor(scope: Context) {
      super(scope, agentInstancesKey)
    }
    readonly resolve = (input: Parameters<typeof provision.directory.resolve>[0]) => {
      calls.push({ method: 'resolve', input })
      return provision.directory.resolve(input)
    }
    readonly connect = provision.directory.connect
  }
  class Recovery extends AgentExecutionRecoveryService<unknown> {
    readonly query: AgentExecutionRecoveryService<unknown>['query'] = async input => {
      calls.push({ method: 'query', input })
      return (
        script.query.shift() ??
        succeed({ kind: 'committed', receipt: receiptFor(input.operation, 'committed') })
      )
    }
    readonly status: AgentExecutionRecoveryService<unknown>['status'] = async input => {
      calls.push({ method: 'status', input })
      return (
        script.status.shift() ??
        fail({ kind: 'unavailable', owner: 'test', diagnostic: 'no status scripted' })
      )
    }
    readonly reconcile: AgentExecutionRecoveryService<unknown>['reconcile'] = async input => {
      calls.push({ method: 'reconcile', input })
      return fail({ kind: 'unsupported' })
    }
    readonly detach: AgentExecutionRecoveryService<unknown>['detach'] = async input => {
      calls.push({ method: 'detach', input })
      return succeed(evidence('handed-back'))
    }
    readonly handOver: AgentExecutionRecoveryService<unknown>['handOver'] = async input => {
      calls.push({ method: 'handOver', input })
      return script.handOver.shift() ?? succeed(evidence('handed-over'))
    }
    readonly contact: AgentExecutionRecoveryService<unknown>['contact'] = async input => {
      calls.push({ method: 'contact', input })
      return script.contact.shift() ?? succeed({ kind: 'unknown' })
    }
  }
  class Control extends AgentExecutionControlService<unknown> {
    readonly control: AgentExecutionControlService<unknown>['control'] = async input => {
      calls.push({ method: 'control', input })
      return script.control.shift() ?? succeed(receiptFor(input.operation, 'controlled'))
    }
  }
  const workFace: Pick<SessionFaces<unknown>['work'], 'readWork' | 'readInput'> = {
    readWork: async access => {
      calls.push({ method: 'readWork', input: access })
      if (!owns(access)) return fail({ kind: 'denied', action: 'readWork' })
      const run = runs.get(runKey(access))
      return succeed({
        run,
        controls: controls.get(runKey(access)) ?? [],
        creation: {},
        ...(unattended.has(runKey(access)) ? { attendance: 'unattended' } : {}),
      } as unknown as WorkSnapshot)
    },
    readInput: async input => {
      calls.push({ method: 'readInput', input })
      if (!owns(input)) return fail({ kind: 'denied', action: 'readInput' })
      return succeed({
        kind: 'ordinary',
        input: input.input,
        message: userMessage(`text of ${input.input}`),
        origin: evidence('origin'),
        source: TESTING_SOURCES.person,
      })
    },
  }
  class Session extends SessionService<unknown> {
    get work(): SessionFaces<unknown>['work'] {
      callers.push(this[Service.resolveConfig]())
      return workFace as SessionFaces<unknown>['work']
    }
    readonly management = {} as SessionFaces<unknown>['management']
    readonly reconciliation = {} as SessionFaces<unknown>['reconciliation']
    readonly history = {} as SessionFaces<unknown>['history']
  }

  class ExecutionLog extends SessionExecutionLogService {
    readonly openTenant = async () => ({ kind: 'opened' }) as const
    readonly unsettled: SessionExecutionLogService['unsettled'] = async (tenant, session) => {
      calls.push({ method: 'unsettled', input: { tenant, session } })
      return script.unsettled.shift() ?? { kind: 'read', executions: [] }
    }
  }

  const services = { Provision, Directory, Recovery, Control, Session, ExecutionLog } as const
  const fibers = new Map<string, Awaited<ReturnType<Context['plugin']>>>()
  for (const name of options.mount ?? Object.keys(services))
    fibers.set(name, await mount(ctx, services[name as keyof typeof services]))

  const plugin = await mount(
    ctx,
    createSessionAgentDrivePlugin<unknown>({
      coordinator: async input => {
        principalsAsked.push(input)
        if (faults.principal) throw new Error('the principal source broke')
        return runs.has(runKey(input))
          ? succeed(coordinatorOf(input.tenant, input.session))
          : fail({ kind: 'denied', action: 'forSession' })
      },
      ...(options.loopAttendance === undefined ? {} : { loopAttendance: options.loopAttendance }),
    }),
  )
  const port = () => ctx.get(sessionAgentDriveKey) as AgentDrivePort | undefined
  const drive = () => {
    const current = port()
    if (current === undefined) throw new Error('sessionAgentDrive is absent')
    return current
  }
  return {
    ctx,
    calls,
    callers,
    acquired,
    principalsAsked,
    runs,
    controls,
    unattended,
    runKey,
    script,
    provision,
    services,
    fibers,
    plugin,
    port,
    drive,
    methods: () => calls.map(call => call.method),
    faults,
    errors: () =>
      logged.filter(
        entry => entry.type === 'error' && entry.name === 'session-adapters/agent-drive',
      ),
  }
}

const disposers: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose()
})

async function mount(ctx: Context, plugin: Parameters<Context['plugin']>[0]) {
  const fiber = await ctx.plugin(plugin)
  disposers.push(() => fiber.dispose())
  return fiber
}

const target = (access: SessionAccess<unknown> = A, operation = INVOKE): DriveTarget => ({
  tenant: access.tenant,
  session: access.session,
  execution: EXECUTION,
  operation,
})
const invokeInput = (access: SessionAccess<unknown> = A) => ({
  ...target(access),
  initial: [inputId('input-1')] as const,
  source: evidence('se13-receipt'),
  grant: evidence('se15-grant'),
})

describe('invoke: the slot of the active Run, then acquire, resolve and invoke', () => {
  it('reads as coordinator, takes the instance of the slot, and invokes with the coordinator principal', async () => {
    const f = await assembled()
    const answer = await f.drive().invoke(invokeInput())
    expect(answer).toEqual({ ok: { revision: 'revision-7', evidence: evidence('committed') } })

    const principal = coordinatorOf(A.tenant, A.session)
    expect(f.principalsAsked).toEqual([{ tenant: A.tenant, session: A.session }])
    expect(f.callers.length).toBeGreaterThan(0)
    expect(
      f.callers.every(caller => (caller as { caller?: unknown }).caller === 'coordinator'),
    ).toBe(true)
    expect(f.acquired).toEqual([
      {
        principal,
        tenant: A.tenant,
        scope: sessionScopeEvidence(textOf(A.tenant), A.session),
        definition: runAdoption,
      },
    ])
    const methods = f.methods()
    expect(methods.slice(0, 3)).toEqual(['readWork', 'readInput', 'resolve'])
    expect(methods[3]).toMatch(/^invoke@/)
    expect(methods[4]).toBe('query')
    const invoked = f.calls[3]!.input as Record<string, unknown>
    expect(invoked).toEqual({
      principal,
      tenant: A.tenant,
      execution: EXECUTION,
      operation: INVOKE,
      initial: [
        {
          id: 'input-1',
          content: userMessage('text of input-1'),
          source: evidence('se13-receipt'),
          priority: 'ordinary',
        },
      ],
      grant: evidence('se15-grant'),
      attendance: 'attended',
      closing: 'custody',
    })
    for (const call of f.calls)
      expect((call.input as { principal?: unknown }).principal, call.method).toBe(principal)
  })

  it('hands the attendance of the session over with the invoke, and to nobody else', async () => {
    const f = await assembled()
    f.unattended.add(f.runKey(A))
    await f.drive().invoke(invokeInput())
    const invoked = f.calls.find(call => call.method.startsWith('invoke@'))
    expect(invoked?.input).toMatchObject({ attendance: 'unattended' })
    expect(f.acquired).toEqual([expect.not.objectContaining({ attendance: expect.anything() })])
  })

  it('uses loopAttendance when given to run an attended session on an unattended loop while a goal is active', async () => {
    let activeGoal = true
    const f = await assembled({
      loopAttendance: async ({ standing }) => succeed(activeGoal ? 'unattended' : standing),
    })
    await f.drive().invoke(invokeInput())
    const first = f.calls.find(call => call.method.startsWith('invoke@'))
    expect(first?.input).toMatchObject({ attendance: 'unattended' })
    activeGoal = false
    f.calls.length = 0
    await f.drive().invoke(invokeInput())
    const second = f.calls.find(call => call.method.startsWith('invoke@'))
    expect(second?.input).toMatchObject({ attendance: 'attended' })

    const denied = await assembled({
      loopAttendance: async () => fail({ kind: 'denied', action: 'read' }),
    })
    expect(await denied.drive().invoke(invokeInput())).toEqual({ failure: { kind: 'denied' } })
  })

  it('the scope of a slot is the same for the same session and differs by tenant and session', () => {
    const tenant = textOf(A.tenant)
    expect(sessionScopeEvidence(tenant, A.session)).toEqual(sessionScopeEvidence(tenant, A.session))
    expect(sessionScopeEvidence(tenant, A.session)).toMatchObject({
      owner: 'session',
      record: 'session-1',
      revision: '1',
    })
    expect(sessionScopeEvidence(textOf(B.tenant), A.session).digest).not.toBe(
      sessionScopeEvidence(tenant, A.session).digest,
    )
    expect(sessionScopeEvidence(tenant, sessionId('session-2')).digest).not.toBe(
      sessionScopeEvidence(tenant, A.session).digest,
    )
  })

  it('an invoke whose receipt is not known yet answers commit-unknown with the original operation', async () => {
    const f = await assembled()
    f.script.query.push(succeed({ kind: 'unknown' }))
    expect(await f.drive().invoke(invokeInput())).toEqual({
      failure: { kind: 'commit-unknown', operation: INVOKE },
    })
  })

  it.each([
    [
      'a malformed reference',
      { owner: 'agent', id: 'not a slot' } as AgentInstanceRef,
      runAdoption,
    ],
    [
      'a reference to another session',
      encodeSessionSlotRef({ session: sessionId('session-9'), adoption: runAdoption }),
      runAdoption,
    ],
    [
      'a reference to another adoption than the Run',
      encodeSessionSlotRef({ session: A.session, adoption: { ...runAdoption, revision: '2' } }),
      runAdoption,
    ],
    [
      'a reference to the right slot under a Run of another adoption',
      encodeSessionSlotRef({ session: A.session, adoption: runAdoption }),
      { ...runAdoption, digest: 'sha256:other' },
    ],
  ])(
    '%s: unavailable as a translation defect, and no instance is taken',
    async (_name, ref, adopted) => {
      const f = await assembled()
      f.runs.set(f.runKey(A), activeRun(ref, adopted))
      const answer = await f.drive().invoke(invokeInput())
      expect(answer).toHaveProperty('failure.kind', 'unavailable')
      expect(answer).toHaveProperty(
        'failure.diagnostic',
        expect.stringMatching(/^translation defect/),
      )
      expect(f.acquired).toHaveLength(0)
      expect(f.methods().some(method => method.startsWith('invoke@'))).toBe(false)
    },
  )

  it('a Run without an advance is a translation defect; a session without an active Run is unavailable', async () => {
    const f = await assembled()
    f.runs.set(f.runKey(A), activeRun(null))
    expect(await f.drive().invoke(invokeInput())).toHaveProperty(
      'failure.diagnostic',
      expect.stringMatching(/^translation defect/),
    )
    f.runs.set(f.runKey(A), { kind: 'none' })
    expect(await f.drive().invoke(invokeInput())).toEqual({
      failure: { kind: 'unavailable', diagnostic: 'the session has no active Run' },
    })
    expect(f.acquired).toHaveLength(0)
  })

  it('an invoke that meets a reclaimed instance takes the slot again and retries once on the new instance', async () => {
    const f = await assembled()
    f.script.invoke.push(async () => {
      await f.provision.reclaimIdle()
      return fail({ kind: 'unavailable', owner: 'runtime', diagnostic: 'draining' })
    })
    const answer = await f.drive().invoke(invokeInput())
    expect(answer).toHaveProperty('ok')
    const invokes = f.methods().filter(method => method.startsWith('invoke@'))
    expect(invokes).toHaveLength(2)
    expect(invokes[0]).not.toBe(invokes[1])
    expect(f.acquired).toHaveLength(2)
  })

  it('an unavailable invoke on the instance that is still current is not retried', async () => {
    const f = await assembled()
    f.script.invoke.push(() => fail({ kind: 'unavailable', owner: 'runtime', diagnostic: 'down' }))
    const answer = await f.drive().invoke(invokeInput())
    expect(answer).toEqual({ failure: { kind: 'unavailable', diagnostic: 'runtime: down' } })
    expect(f.methods().filter(method => method.startsWith('invoke@'))).toHaveLength(1)
  })

  it('resume takes the slot the same way, resumes with recovery and grant, and keeps the handle', async () => {
    const f = await assembled()
    const answer = await f.drive().resume({
      ...target(A, 'dop_resume-1'),
      recovery: evidence('recovery'),
      grant: evidence('grant-2'),
    })
    expect(answer).toHaveProperty('ok.revision', 'revision-7')
    const resumed = f.calls.find(call => call.method.startsWith('resume@'))
    expect(resumed?.input).toMatchObject({
      operation: 'dop_resume-1',
      recovery: evidence('recovery'),
      grant: evidence('grant-2'),
    })
    expect(f.acquired).toHaveLength(1)
    expect(
      await f.drive().submit({
        ...target(A, 'dop_submit-1'),
        input: inputId('input-2'),
        source: evidence('se11'),
      }),
    ).toHaveProperty('ok')
  })
})

describe('the Agent answers map by the result table', () => {
  it.each(['busy', 'terminal', 'changed', 'stale-advance'] as const)(
    '%s keeps its kind',
    async kind => {
      const f = await assembled()
      f.script.invoke.push(() => fail({ kind }))
      expect(await f.drive().invoke(invokeInput())).toEqual({ failure: { kind } })
    },
  )

  it('denied and conflict keep their kind', async () => {
    const f = await assembled()
    f.script.invoke.push(() => fail({ kind: 'denied', action: 'invoke' }))
    expect(await f.drive().invoke(invokeInput())).toEqual({ failure: { kind: 'denied' } })
    f.script.invoke.push(() =>
      fail({ kind: 'conflict', operation: must(decodeAgentOperationId(INVOKE)) }),
    )
    expect(await f.drive().invoke(invokeInput())).toEqual({ failure: { kind: 'conflict' } })
  })

  it('a refusal of the message admission that carries the admission record is invalid with that record', async () => {
    const f = await assembled()
    const record = evidence('admission-rejection')
    f.script.invoke.push(() =>
      fail({
        kind: 'invalid',
        field: 'value',
        reason: 'refused by admission',
        rejected: { input: 'input-1' as never, evidence: record },
      }),
    )
    expect(await f.drive().invoke(invokeInput())).toEqual({
      failure: {
        kind: 'invalid',
        input: 'input-1',
        reason: 'refused by admission',
        rejection: record,
      },
    })
  })

  const drives = {
    invoke: (f: Awaited<ReturnType<typeof assembled>>) => f.drive().invoke(invokeInput()),
    resume: (f: Awaited<ReturnType<typeof assembled>>) =>
      f.drive().resume({
        ...target(A, 'dop_resume-1'),
        recovery: evidence('recovery'),
        grant: evidence('grant-2'),
      }),
  }

  describe.each(Object.entries(drives))('%s answers a definite failure as refused', (_, drive) => {
    it('unsupported is refused of the kind unsupported, without a field or reason', async () => {
      const f = await assembled()
      f.script.invoke.push(() => fail({ kind: 'unsupported' }))
      expect(await drive(f)).toEqual({
        failure: { kind: 'refused', failure: 'unsupported', field: null, reason: null },
      })
    })

    it('an invalid storage commit is refused with the Agent field and reason', async () => {
      const f = await assembled()
      f.script.invoke.push(() =>
        fail({ kind: 'invalid', field: 'storage', reason: 'command_limit' }),
      )
      expect(await drive(f)).toEqual({
        failure: { kind: 'refused', failure: 'invalid', field: 'storage', reason: 'command_limit' },
      })
    })

    it.each([
      ['no rejection record', {}],
      ['a rejection that is not evidence', { rejection: { owner: 'admission' } }],
    ])(
      'a refusal of the message admission with %s is refused, and no record is made',
      async (_name, extra) => {
        const f = await assembled()
        f.script.invoke.push(() =>
          fail({ kind: 'invalid', field: 'value', reason: 'refused by admission', ...extra }),
        )
        expect(await drive(f)).toEqual({
          failure: {
            kind: 'refused',
            failure: 'invalid',
            field: 'value',
            reason: 'refused by admission',
          },
        })
      },
    )
  })

  it('an unsupported acquire is not a drive refusal: it keeps its kind', async () => {
    const f = await assembled()
    const acquire = f.provision.provision.acquire
    f.provision.provision.acquire = () => Promise.resolve(fail({ kind: 'unsupported' }))
    try {
      expect(await f.drive().invoke(invokeInput())).toEqual({ failure: { kind: 'unsupported' } })
    } finally {
      f.provision.provision.acquire = acquire
    }
  })

  it('a dependency that throws is reported as a defect and answers unavailable', async () => {
    const f = await assembled()
    f.faults.principal = true
    expect(f.errors()).toHaveLength(0)
    expect(await f.drive().query(target())).toEqual({
      failure: {
        kind: 'unavailable',
        diagnostic: 'translation defect: threw: the principal source broke',
      },
    })
    expect(f.errors()).toHaveLength(1)
  })

  it('unavailable, not-ready and commit-unknown', async () => {
    const f = await assembled()
    f.script.invoke.push(() =>
      fail({ kind: 'commit-unknown', operation: must(decodeAgentOperationId(INVOKE)) }),
    )
    expect(await f.drive().invoke(invokeInput())).toEqual({
      failure: { kind: 'commit-unknown', operation: INVOKE },
    })
    f.script.invoke.push(() => fail({ kind: 'not-ready' }))
    expect(await f.drive().invoke(invokeInput())).toHaveProperty('failure.kind', 'unavailable')
  })

  it('query passes committed, excluded and unknown through, and answers rejected as a translation defect', async () => {
    const f = await assembled()
    const query = () => f.drive().query(target())
    f.script.query.push(succeed({ kind: 'committed', receipt: receiptFor(INVOKE, 'r') }))
    expect(await query()).toEqual({ ok: 'committed' })
    f.script.query.push(succeed({ kind: 'excluded', evidence: evidence('x') }))
    expect(await query()).toEqual({ ok: 'excluded' })
    f.script.query.push(succeed({ kind: 'unknown' }))
    expect(await query()).toEqual({ ok: 'unknown' })
    f.script.query.push(
      succeed({
        kind: 'rejected',
        failure: { kind: 'conflict', operation: must(decodeAgentOperationId(INVOKE)) },
        audit: evidence('a'),
        revision: agentRevision,
      }),
    )
    const rejected = await query()
    expect(rejected).toHaveProperty('failure.kind', 'unavailable')
    expect(rejected).toHaveProperty(
      'failure.diagnostic',
      expect.stringMatching(/^translation defect/),
    )
  })
})

describe('another tenant is never served', () => {
  it('a session that the principal source refuses is denied before anything is read or taken', async () => {
    const f = await assembled()
    expect(await f.drive().invoke(invokeInput(B))).toEqual({ failure: { kind: 'denied' } })
    expect(f.calls).toHaveLength(0)
    expect(f.acquired).toHaveLength(0)
  })

  it('a session read that Session refuses is denied, and no instance is taken', async () => {
    const f = await assembled()
    f.runs.set(
      f.runKey(B),
      activeRun(encodeSessionSlotRef({ session: B.session, adoption: runAdoption })),
    )
    const coordinator = coordinatorOf(B.tenant, B.session)
    expect(coordinator).not.toBe(coordinatorOf(A.tenant, A.session))
    f.runs.delete(f.runKey(A))
    expect(await f.drive().invoke(invokeInput(A))).toEqual({ failure: { kind: 'denied' } })
  })

  it('a handle kept for tenant A is not reached by tenant B for the same execution text', async () => {
    const f = await assembled()
    expect(await f.drive().invoke(invokeInput(A))).toHaveProperty('ok')
    f.runs.set(f.runKey(B), activeRun(null))
    const answer = await f
      .drive()
      .submit({ ...target(B, 'dop_submit-b'), input: inputId('input-b'), source: evidence('se11') })
    expect(answer).toHaveProperty('failure.kind', 'unavailable')
    expect(f.methods().some(method => method.startsWith('submit@'))).toBe(false)
  })

  it('an Agent refusal of the recovery entry is denied', async () => {
    const f = await assembled()
    f.script.query.push(fail({ kind: 'denied', action: 'query' }))
    expect(await f.drive().query(target())).toEqual({ failure: { kind: 'denied' } })
    f.script.status.push(fail({ kind: 'denied', action: 'status' }))
    expect(
      await f.drive().inspect({ tenant: A.tenant, session: A.session, execution: EXECUTION }),
    ).toEqual({ failure: { kind: 'denied' } })
  })
})

describe('submit uses the handle that invoke or resume kept', () => {
  const submitInput = {
    ...target(A, 'dop_submit-1'),
    input: inputId('input-2'),
    source: evidence('se11-receipt'),
  }

  it('without a handle it answers unavailable and calls nothing', async () => {
    const f = await assembled()
    expect(await f.drive().submit(submitInput)).toEqual({
      failure: { kind: 'unavailable', diagnostic: 'no execution handle for submit (NP-03)' },
    })
    expect(f.calls).toHaveLength(0)
  })

  it('after invoke it submits the read content with its intake.routed source on the kept handle', async () => {
    const f = await assembled()
    await f.drive().invoke(invokeInput())
    const answer = await f.drive().submit(submitInput)
    expect(answer).toEqual({ ok: { revision: 'revision-7', evidence: evidence('submitted') } })
    const submitted = f.calls.find(call => call.method.startsWith('submit@'))
    expect(submitted?.input).toEqual({
      principal: coordinatorOf(A.tenant, A.session),
      tenant: A.tenant,
      execution: EXECUTION,
      operation: 'dop_submit-1',
      value: {
        id: 'input-2',
        content: userMessage('text of input-2'),
        source: evidence('se11-receipt'),
        priority: 'ordinary',
      },
    })
  })

  it('submits the urgent input of an interrupt with the urgent priority, and any other input as ordinary', async () => {
    const f = await assembled()
    const urgent = {
      kind: 'ordinary',
      input: 'input-2',
      message: userMessage('text of input-2'),
      origin: evidence('origin'),
    }
    f.controls.set(f.runKey(A), [
      {
        operation: 'sop_stop',
        target: { kind: 'producer', producer: { kind: 'tool', call: 'tool-ref' } },
        intent: {
          kind: 'control',
          value: { kind: 'stop-call', producer: { kind: 'tool', call: 'tool-ref' } },
        },
        state: 'propagating',
        pending: [],
      },
      {
        operation: 'sop_interrupt',
        target: { kind: 'run', run: 'run-1' },
        intent: { kind: 'interrupt', run: 'run-1', urgent, decision: evidence('decision') },
        state: 'propagating',
        pending: [],
      },
    ])
    await f.drive().invoke(invokeInput())
    expect(await f.drive().submit(submitInput)).toHaveProperty('ok')
    expect(await f.drive().submit({ ...submitInput, input: inputId('input-3') })).toHaveProperty(
      'ok',
    )
    const priorities = f.calls.flatMap(call =>
      call.method.startsWith('submit@')
        ? [(call.input as { value: { id: string; priority: string } }).value]
        : [],
    )
    expect(priorities.map(value => [value.id, value.priority])).toEqual([
      ['input-2', 'urgent'],
      ['input-3', 'ordinary'],
    ])
  })

  it('a refusal of the message admission on submit is invalid with the admission record', async () => {
    const f = await assembled()
    await f.drive().invoke(invokeInput())
    const record = evidence('submit-rejection')
    f.script.submit.push(
      fail({
        kind: 'invalid',
        field: 'value',
        reason: 'refused',
        rejected: { input: 'input-2' as never, evidence: record },
      }),
    )
    expect(await f.drive().submit(submitInput)).toEqual({
      failure: { kind: 'invalid', input: 'input-2', reason: 'refused', rejection: record },
    })
  })

  it.each([
    [
      { kind: 'invalid', field: 'value', reason: 'refused' },
      { failure: 'invalid', field: 'value', reason: 'refused' },
    ],
    [
      { kind: 'invalid', field: 'storage', reason: 'command_limit' },
      { failure: 'invalid', field: 'storage', reason: 'command_limit' },
    ],
    [{ kind: 'unsupported' }, { failure: 'unsupported', field: null, reason: null }],
  ] as const)(
    'submit answered %o without the admission record is refused for good, as invoke is',
    async (failure, refusal) => {
      const f = await assembled()
      await f.drive().invoke(invokeInput())
      f.script.submit.push(fail(failure))
      expect(await f.drive().submit(submitInput)).toEqual({
        failure: { kind: 'refused', ...refusal },
      })
      expect(f.errors()).toEqual([])
    },
  )

  it('submit answered unavailable stays unavailable: it may come back', async () => {
    const f = await assembled()
    await f.drive().invoke(invokeInput())
    f.script.submit.push(fail({ kind: 'unavailable', owner: 'agent', diagnostic: 'draining' }))
    expect(await f.drive().submit(submitInput)).toHaveProperty('failure.kind', 'unavailable')
  })

  it('the handle is dropped when its instance retires', async () => {
    const f = await assembled()
    await f.drive().invoke(invokeInput())
    const instance = f
      .methods()
      .find(method => method.startsWith('invoke@'))!
      .slice('invoke@'.length) as AgentInstanceId
    await f.ctx.parallel(
      'agent-cordis-contract/instance-retired',
      B.tenant,
      instance,
      1,
      'withdrawn',
    )
    expect(await f.drive().submit(submitInput)).toHaveProperty('ok')
    await f.ctx.parallel(
      'agent-cordis-contract/instance-retired',
      A.tenant,
      instance,
      1,
      'withdrawn',
    )
    expect(await f.drive().submit(submitInput)).toHaveProperty('failure.kind', 'unavailable')
  })

  it('the handle is dropped when the plugin runs again on a new dependency', async () => {
    const f = await assembled()
    await f.drive().invoke(invokeInput())
    await f.fibers.get('Control')!.dispose()
    expect(f.port()).toBeUndefined()
    await mount(f.ctx, f.services.Control)
    expect(f.port()).toBeDefined()
    expect(await f.drive().submit(submitInput)).toHaveProperty('failure.kind', 'unavailable')
  })
})

describe('control goes to the long-term control entry, without a handle', () => {
  const controlInput = (intent: Parameters<AgentDrivePort['control']>[0]['intent']) => ({
    ...target(A, 'dop_control-1'),
    control: operationId('cancel'),
    intent,
  })
  const reason = () => ({
    owner: 'session',
    record: 'sop_cancel',
    revision: '1',
    digest: expect.stringMatching(/^[0-9a-f]{64}$/),
  })

  const modelReference = (tenant: TenantId, call = 'mcall_1') =>
    must(
      encodeModelInvocationRef({
        tenant,
        call: must(decodeModelCallId(call)),
        admission: must(decodeModelOperationId(`mop_${call}-admission`)),
      }),
    )
  const toolReference = (tenant: TenantId, call = 'tcall-1') =>
    must(
      encodeToolInvocationRef({
        tenant,
        call: must(decodeToolCallId(call)),
        admission: must(decodeToolOperationId(`${call}-admission`)),
      }),
    )

  it.each<[string, Parameters<AgentDrivePort['control']>[0]['intent'], Partial<ExecutionControl>]>([
    [
      'stop-call of a Model call',
      { kind: 'stop-call', producer: { kind: 'model', call: modelReference(A.tenant) } },
      { kind: 'interrupt-model', call: 'mcall_1' as never },
    ],
    [
      'stop-call of a Tool call',
      { kind: 'stop-call', producer: { kind: 'tool', call: toolReference(A.tenant) } },
      { kind: 'interrupt-tool', call: 'tcall-1' as never },
    ],
    [
      'background-tool',
      { kind: 'background-tool', producer: { kind: 'tool', call: toolReference(A.tenant) } },
      { kind: 'background-tool', call: 'tcall-1' as never },
    ],
    [
      'cancel-run',
      { kind: 'cancel-run', run: 'run-1' as never, urgency: 'graceful' },
      { kind: 'cancel' },
    ],
    ['archive', { kind: 'archive' }, { kind: 'cancel' }],
  ])('%s', async (_name, intent, command) => {
    const f = await assembled()
    const answer = await f.drive().control(controlInput(intent))
    expect(answer).toEqual({ ok: { revision: 'revision-7', evidence: evidence('controlled') } })
    expect(f.calls).toEqual([
      {
        method: 'control',
        input: {
          principal: coordinatorOf(A.tenant, A.session),
          tenant: A.tenant,
          execution: EXECUTION,
          operation: 'dop_control-1',
          command: { ...command, reason: reason() },
        },
      },
    ])
  })

  it('unarchive calls nothing', async () => {
    const f = await assembled()
    expect(await f.drive().control(controlInput({ kind: 'unarchive' }))).toEqual({
      failure: { kind: 'unsupported' },
    })
    expect(f.calls).toHaveLength(0)
  })

  it.each<[string, Parameters<AgentDrivePort['control']>[0]['intent']]>([
    [
      'a Model call that is not a reference',
      { kind: 'stop-call', producer: { kind: 'model', call: 'not-a-model-call' } },
    ],
    [
      'a Model call identity instead of its reference',
      { kind: 'stop-call', producer: { kind: 'model', call: 'mcall_1' } },
    ],
    [
      'a Tool reference named as a Model call',
      { kind: 'stop-call', producer: { kind: 'model', call: toolReference(A.tenant) } },
    ],
    [
      'a Tool call identity instead of its reference',
      { kind: 'stop-call', producer: { kind: 'tool', call: 'tcall-1' } },
    ],
    [
      'a background Tool call that is not a reference',
      { kind: 'background-tool', producer: { kind: 'tool', call: 'tcall-1' } },
    ],
  ])('%s is a reported translation defect', async (_name, intent) => {
    const f = await assembled()
    const answer = await f.drive().control(controlInput(intent))
    expect(answer).toEqual({
      failure: {
        kind: 'unavailable',
        diagnostic: expect.stringMatching(/^translation defect: .*not .* invocation reference/),
      },
    })
    expect(f.calls).toHaveLength(0)
    expect(f.errors()).toHaveLength(1)
  })

  it('cannot name another tenant in a Model or Tool reference', () => {
    expect(modelReference(B.tenant)).toBe(modelReference(A.tenant))
    expect(toolReference(B.tenant)).toBe(toolReference(A.tenant))
  })
})

const authority = {
  execution: must(decodeAgentExecutionId(EXECUTION)),
  executionAttachment: must(decodeExecutionAttachmentId('attachment-1')),
  instance: 'instance-1' as AgentInstanceId,
  generation: '1',
  source: evidence('attached'),
}
function snapshot(
  state: ExecutionStatusSnapshot['state'],
  attachment: typeof authority | null,
): ExecutionStatusSnapshot {
  return {
    revision: agentRevision,
    state,
    executionAttachment: attachment,
    history: evidence('history'),
    definition: runAdoption,
  } as unknown as ExecutionStatusSnapshot
}

describe('close: what Runs that ended left open in the session is closed out, the active Run aside', () => {
  const LEFT = 'exe_left-open'
  const closeInput = { tenant: A.tenant, session: A.session }
  const open = snapshot({ kind: 'advancing' }, authority)
  const lost = { kind: 'lost', evidence: evidence('the process is gone') } as const

  it('lists the unsettled records as coordinator, skips the one the active Run drives, and closes the other on an instance of its definition', async () => {
    const f = await assembled()
    f.script.unsettled.push({ kind: 'read', executions: [EXECUTION, LEFT] })
    f.script.status.push(succeed(open))
    f.script.contact.push(succeed(lost))
    expect(await f.drive().close(closeInput)).toEqual({ ok: 'closing' })
    const principal = coordinatorOf(A.tenant, A.session)
    const methods = f.methods()
    expect(methods.slice(0, 5)).toEqual(['readWork', 'unsettled', 'status', 'contact', 'resolve'])
    expect(methods[5]).toMatch(/^close@/)
    expect(methods).toHaveLength(6)
    expect(f.calls[2]!.input).toEqual({ principal, tenant: A.tenant, execution: LEFT })
    expect(f.calls[3]!.input).toEqual({ principal, tenant: A.tenant, execution: LEFT, authority })
    expect(f.calls[5]!.input).toEqual({ principal, tenant: A.tenant, execution: LEFT })
    expect(f.acquired).toEqual([
      {
        principal,
        tenant: A.tenant,
        scope: sessionScopeEvidence(textOf(A.tenant), A.session),
        definition: runAdoption,
      },
    ])
  })

  it('answers settled when nothing but the active Run is open, or the record settled since it was listed: no instance is taken', async () => {
    const f = await assembled()
    f.script.unsettled.push({ kind: 'read', executions: [EXECUTION] })
    expect(await f.drive().close(closeInput)).toEqual({ ok: 'settled' })
    f.script.unsettled.push({ kind: 'read', executions: [LEFT] })
    f.script.status.push(fail({ kind: 'terminal' }))
    expect(await f.drive().close(closeInput)).toEqual({ ok: 'settled' })
    expect(f.acquired).toEqual([])
    expect(f.methods().some(method => method.startsWith('close@'))).toBe(false)
  })

  it('leaves a record to the drive that holds its attachment while that drive lives or cannot be told: no instance is taken', async () => {
    const f = await assembled()
    for (const contact of [{ kind: 'live' }, { kind: 'unknown' }] as const) {
      f.script.unsettled.push({ kind: 'read', executions: [LEFT] })
      f.script.status.push(succeed(open))
      f.script.contact.push(succeed(contact))
      expect(await f.drive().close(closeInput)).toEqual({ ok: 'closing' })
    }
    expect(f.acquired).toEqual([])
    expect(f.methods().some(method => method.startsWith('close@'))).toBe(false)
  })

  it('closes out a record no attachment holds without asking for a drive', async () => {
    const f = await assembled()
    f.script.unsettled.push({ kind: 'read', executions: [LEFT] })
    f.script.status.push(succeed(snapshot({ kind: 'advancing' }, null)))
    expect(await f.drive().close(closeInput)).toEqual({ ok: 'closing' })
    expect(f.methods()).not.toContain('contact')
    expect(f.methods().some(method => method.startsWith('close@'))).toBe(true)
  })

  it("is unavailable without the execution log, denied where the session is not the coordinator's, and a defect on an execution that is no Agent identity", async () => {
    const bare = await assembled({
      mount: ['Provision', 'Directory', 'Recovery', 'Control', 'Session'],
    })
    expect(await bare.drive().close(closeInput)).toEqual({
      failure: {
        kind: 'unavailable',
        diagnostic: 'the execution log of the session is not assembled',
      },
    })
    const f = await assembled()
    expect(await f.drive().close({ tenant: B.tenant, session: B.session })).toEqual({
      failure: { kind: 'denied' },
    })
    f.script.unsettled.push({ kind: 'read', executions: [''] })
    expect(await f.drive().close(closeInput)).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: /the execution is not an Agent identity/ },
    })
    f.script.unsettled.push({ kind: 'read', executions: [LEFT] })
    f.script.status.push(fail({ kind: 'denied', action: 'load' }))
    expect(await f.drive().close(closeInput)).toEqual({ failure: { kind: 'denied' } })
    expect(f.acquired).toEqual([])
  })

  it('keeps the kind of what the Agent refuses, and answers unavailable when the records cannot be listed', async () => {
    const f = await assembled()
    f.script.unsettled.push({ kind: 'read', executions: [LEFT] })
    f.script.status.push(succeed(open))
    f.script.contact.push(succeed(lost))
    f.script.close.push(fail({ kind: 'busy' }))
    expect(await f.drive().close(closeInput)).toEqual({ failure: { kind: 'busy' } })
    f.script.unsettled.push({ kind: 'unavailable', diagnostic: 'storage is away' })
    expect(await f.drive().close(closeInput)).toEqual({
      failure: { kind: 'unavailable', diagnostic: 'storage is away' },
    })
  })

  it('with no active Run closes every record it lists, and answers closing when any of them still is', async () => {
    const f = await assembled()
    f.runs.set(f.runKey(A), { kind: 'none' })
    f.script.unsettled.push({ kind: 'read', executions: [EXECUTION, LEFT] })
    f.script.status.push(fail({ kind: 'terminal' }), succeed(snapshot({ kind: 'advancing' }, null)))
    expect(await f.drive().close(closeInput)).toEqual({ ok: 'closing' })
    expect(f.methods().filter(method => method === 'status')).toHaveLength(2)
  })

  it('keeps the kind of a placement that is refused', async () => {
    const f = await assembled()
    f.provision.provision.acquire = () => Promise.resolve(fail({ kind: 'unsupported' }))
    f.script.unsettled.push({ kind: 'read', executions: [LEFT] })
    f.script.status.push(succeed(snapshot({ kind: 'advancing' }, null)))
    expect(await f.drive().close(closeInput)).toEqual({ failure: { kind: 'unsupported' } })
  })
})

describe('detach hands back the loaded attachment', () => {
  const detachInput = {
    ...target(A, 'dop_detach-1'),
    advance: {
      run: 'run-1' as never,
      attempt: 'attempt-1' as never,
      instance: encodeSessionSlotRef({ session: A.session, adoption: runAdoption }),
    },
  }

  it('loads the Authority and detaches with it and a reason basis', async () => {
    const f = await assembled()
    f.script.status.push(succeed(snapshot({ kind: 'advancing' }, authority)))
    expect(await f.drive().detach(detachInput)).toEqual({ ok: evidence('handed-back') })
    expect(f.methods()).toEqual(['status', 'detach'])
    expect(f.calls[1]!.input).toMatchObject({
      operation: 'dop_detach-1',
      authority,
      reason: { owner: 'session', record: 'dop_detach-1' },
    })
  })

  it('recognizes an attachment that was handed back already: it answers that handover and does not detach', async () => {
    const f = await assembled()
    f.script.status.push(
      succeed(snapshot({ kind: 'suspended', handoff: evidence('handover') }, null)),
    )
    expect(await f.drive().detach(detachInput)).toEqual({ ok: evidence('handover') })
    expect(f.methods()).toEqual(['status'])
  })

  it('without an attachment it answers unavailable and does not detach', async () => {
    const f = await assembled()
    f.script.status.push(succeed(snapshot({ kind: 'advancing' }, null)))
    expect(await f.drive().detach(detachInput)).toHaveProperty('failure.kind', 'unavailable')
    expect(f.methods()).toEqual(['status'])
  })
})

describe('handOver asks the runtime that holds the attachment, for a reload', () => {
  const handOverInput = {
    ...target(A, 'dop_handover-1'),
    advance: {
      run: 'run-1' as never,
      attempt: 'attempt-1' as never,
      instance: encodeSessionSlotRef({ session: A.session, adoption: runAdoption }),
    },
  }

  it('loads the Authority and asks with it and a reason basis; it does not detach by force', async () => {
    const f = await assembled()
    f.script.status.push(succeed(snapshot({ kind: 'advancing' }, authority)))
    expect(await f.drive().handOver(handOverInput)).toEqual({ ok: evidence('handed-over') })
    expect(f.methods()).toEqual(['status', 'handOver'])
    expect(f.calls[1]!.input).toMatchObject({
      operation: 'dop_handover-1',
      authority,
      reason: { owner: 'session', record: 'dop_handover-1' },
    })
  })

  it('answers the handoff of an execution that is suspended already, and asks nothing', async () => {
    const f = await assembled()
    f.script.status.push(
      succeed(snapshot({ kind: 'suspended', handoff: evidence('handover') }, null)),
    )
    expect(await f.drive().handOver(handOverInput)).toEqual({ ok: evidence('handover') })
    expect(f.methods()).toEqual(['status'])
  })

  it.each(['terminal', 'stale-advance', 'busy'] as const)(
    'passes the refusal %s on as it is',
    async kind => {
      const f = await assembled()
      f.script.status.push(succeed(snapshot({ kind: 'advancing' }, authority)))
      f.script.handOver.push(fail({ kind }))
      expect(await f.drive().handOver(handOverInput)).toEqual({ failure: { kind } })
    },
  )
})

describe('inspect maps the snapshot and never says missing', () => {
  const inspect = (f: Awaited<ReturnType<typeof assembled>>) =>
    f.drive().inspect({ tenant: A.tenant, session: A.session, execution: EXECUTION })

  it.each<
    [
      string,
      ExecutionStatusSnapshot['state'],
      typeof authority | null,
      Partial<Awaited<ReturnType<AgentDrivePort['inspect']>>>,
    ]
  >([
    [
      'an advancing execution',
      { kind: 'advancing' },
      authority,
      {
        ok: {
          revision: 'revision-7',
          state: 'open',
          attachment: 'active',
          lost: null,
          conclusion: null,
          evidence: evidence('history'),
        },
      },
    ],
    [
      'a suspended execution, whose attachment was handed back',
      { kind: 'suspended', handoff: evidence('h') },
      null,
      {
        ok: {
          revision: 'revision-7',
          state: 'suspended',
          attachment: 'detached',
          lost: null,
          conclusion: null,
          evidence: evidence('history'),
        },
      },
    ],
    [
      'an execution without attachment',
      { kind: 'reconciling' },
      null,
      {
        ok: {
          revision: 'revision-7',
          state: 'open',
          attachment: null,
          lost: null,
          conclusion: null,
          evidence: evidence('history'),
        },
      },
    ],
    [
      'an ended execution',
      {
        kind: 'ended',
        conclusion: { kind: 'fail', cause: evidence('cause') },
        disposition: evidence('disposition'),
      },
      authority,
      {
        ok: {
          revision: 'revision-7',
          state: 'ended',
          attachment: null,
          lost: null,
          conclusion: {
            outcome: 'fail',
            cause: evidence('cause'),
            disposition: evidence('disposition'),
          },
          evidence: evidence('history'),
        },
      },
    ],
  ])('%s', async (_name, state, attachment, expected) => {
    const f = await assembled()
    f.script.status.push(succeed(snapshot(state, attachment)))
    expect(await inspect(f)).toEqual(expected)
  })

  it('an unavailable load stays unavailable', async () => {
    const f = await assembled()
    expect(await inspect(f)).toHaveProperty('failure.kind', 'unavailable')
  })

  it('asks the host about the runtime of an active attachment, and carries a lost judgment as evidence', async () => {
    const f = await assembled()
    f.script.status.push(succeed(snapshot({ kind: 'advancing' }, authority)))
    f.script.contact.push(succeed({ kind: 'lost', evidence: evidence('host-lock') }))
    expect(await inspect(f)).toHaveProperty('ok.lost', evidence('host-lock'))
    const asked = f.calls.find(call => call.method === 'contact')
    expect(asked?.input).toMatchObject({ execution: EXECUTION, authority })
  })

  it.each([
    ['a runtime that is alive', succeed({ kind: 'live' as const })],
    ['a host without a judgment', succeed({ kind: 'unknown' as const })],
    [
      'a host that does not answer',
      fail({ kind: 'unavailable' as const, owner: 'test', diagnostic: 'down' }),
    ],
  ])('has no lost judgment for %s, and the status is still answered', async (_name, contact) => {
    const f = await assembled()
    f.script.status.push(succeed(snapshot({ kind: 'advancing' }, authority)))
    f.script.contact.push(contact)
    expect(await inspect(f)).toMatchObject({
      ok: { state: 'open', attachment: 'active', lost: null },
    })
  })

  it.each<[string, ExecutionStatusSnapshot['state'], typeof authority | null]>([
    ['a suspended execution', { kind: 'suspended', handoff: evidence('h') }, null],
    ['an execution without attachment', { kind: 'reconciling' }, null],
    [
      'an ended execution',
      {
        kind: 'ended',
        conclusion: { kind: 'fail', cause: evidence('cause') },
        disposition: evidence('disposition'),
      },
      authority,
    ],
  ])('does not ask the host about %s', async (_name, state, attachment) => {
    const f = await assembled()
    f.script.status.push(succeed(snapshot(state, attachment)))
    await inspect(f)
    expect(f.calls.some(call => call.method === 'contact')).toBe(false)
  })

  it('wakes the readers of the published events for an ended execution, and for no other state', async () => {
    const f = await assembled()
    const woken: unknown[][] = []
    f.ctx.on('session-adapters/agent-published', (...named) => {
      woken.push(named)
    })
    const others: [ExecutionStatusSnapshot['state'], typeof authority | null][] = [
      [{ kind: 'advancing' }, authority],
      [{ kind: 'suspended', handoff: evidence('h') }, null],
      [{ kind: 'reconciling' }, null],
    ]
    for (const [state, attachment] of others) {
      f.script.status.push(succeed(snapshot(state, attachment)))
      await inspect(f)
    }
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(woken).toEqual([])
    const ended: ExecutionStatusSnapshot['state'] = {
      kind: 'ended',
      conclusion: { kind: 'complete' },
      disposition: evidence('disposition'),
    }
    f.script.status.push(succeed(snapshot(ended, null)))
    expect(await inspect(f)).toHaveProperty('ok.state', 'ended')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(woken).toEqual([[A.tenant, A.session, EXECUTION]])
  })
})

describe('the two operations that have no Agent entry', () => {
  it('recordResult answers unavailable and prewarm unsupported, calling nothing', async () => {
    const f = await assembled()
    const recorded = await f.drive().recordResult({
      ...target(),
      consumption: 'consumption-1' as never,
      result: {} as never,
      transfer: { kind: 'none' },
      release: { kind: 'pending' },
    })
    expect(recorded).toHaveProperty('failure.kind', 'unavailable')
    expect(
      await f.drive().prewarm({
        tenant: A.tenant,
        session: A.session,
        adoption: runAdoption,
        counters: evidence('c'),
      }),
    ).toEqual({ failure: { kind: 'unsupported' } })
    expect(f.calls).toHaveLength(0)
  })
})

describe('loading and stopping on real Cordis 4.1.0', () => {
  it('provides sessionAgentDrive with all five dependencies and removes it when it stops', async () => {
    const f = await assembled()
    expect(sessionAgentDriveKey).toBe('sessionAgentDrive')
    expect(f.port()).toBeDefined()
    const held = f.drive()
    await f.plugin.dispose()
    expect(f.port()).toBeUndefined()
    expect(await held.invoke(invokeInput())).toEqual({
      failure: { kind: 'unavailable', diagnostic: 'the agent drive has stopped' },
    })
    expect(f.calls).toHaveLength(0)
  })

  it.each(['Provision', 'Directory', 'Recovery', 'Control', 'Session'])(
    'stays absent while %s is absent',
    async missing => {
      const all = ['Provision', 'Directory', 'Recovery', 'Control', 'Session']
      const f = await assembled({ mount: all.filter(name => name !== missing) })
      expect(f.port()).toBeUndefined()
      await mount(f.ctx, f.services[missing as keyof typeof f.services])
      expect(f.port()).toBeDefined()
    },
  )
})
