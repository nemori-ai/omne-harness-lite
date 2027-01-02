import { describe, expect, it } from 'vitest'
import {
  DEFAULT_AGENT_RESULT_POLICY,
  ScheduleCandidateSchema,
  ScheduleFeatureCatalogSchema,
  ScheduleSubscriptionSchema,
  type ScheduleQueries,
} from '@omne-harness/schedule-contract'
import {
  createSchedulesAuthor,
  schedulesExecutor,
  schedulesParameterCodec,
  schedulesToolModule,
} from '@omne-harness/schedule-tools'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import { deriveDefinition } from '@omne-harness/tool-contract/provider'
import { readJsonText } from '@omne-harness/json-text'
import {
  CALL,
  DEFINITION,
  FOR_NEW,
  ID,
  bound,
  committed,
  ending,
  parse,
  rejected,
  run,
  scope,
  services,
  view,
} from './world.ts'

const pause = () => parse('pause', { schedule: ID, revision: 3 })

/** Runs one call against scripted writes; returns its text and what the services were asked. */
async function once(args: ReturnType<typeof parse>, writes: Parameters<typeof services>[0]) {
  const service = services(writes)
  const text = await run(args, scope(bound(service)))
  return { service, text }
}

describe('one call is one write the domain answers', () => {
  it('creates a schedule that takes effect, and names the session and the call that created it', async () => {
    const { text, service } = await once(parse('create', { definition: DEFINITION }), [
      committed(view('active')),
    ])
    expect(text).toMatch(/^done Schedules create\n/)
    expect(text).toContain(`"author":"agent session=session-1 call=${CALL}"`)
    expect(text).not.toContain('"basis"')
    expect(service.asked).toHaveLength(1)
    expect(service.asked[0]?.input.initial).toEqual({ kind: 'active' })
    expect(service.asked[0]?.input.meta).toEqual({
      operationKey: expect.stringMatching(/^tool:/),
      expectedRevision: null,
    })
    expect(service.asked[0]?.input.definition.binding).toEqual({ kind: 'followUserEnvironment' })
  })

  const agentWork = (session: unknown) => ({
    ...DEFINITION,
    purpose: {
      kind: 'execution',
      work: { kind: 'agent', instruction: { purpose: '写周报' }, session },
      scope: { kind: 'fleet' },
      catchUp: { kind: 'none' },
      overlap: 'skip',
      misfire: null,
    },
  })
  const savedWork = (service: ReturnType<typeof services>, at = 0) => {
    const { input } = service.asked[at] ?? { input: {} }
    return (input.definition ?? input.successor).purpose.work
  }

  it('takes a result policy written in part: an archive alone is saved with the rest of the default policy; a field that is none is refused before any write', async () => {
    const archive = { kind: 'provider', providerRef: 'drb', targetRef: 'drb_1:m2.keep:daily.md' }
    const archiving = (resultPolicy: unknown) => {
      const definition = agentWork({ mode: 'existing', sessionRef: 'current' })
      const work = { ...definition.purpose.work, resultPolicy }
      return { ...definition, purpose: { ...definition.purpose, work } }
    }
    const made = await once(parse('create', { definition: archiving({ archive }) }), [
      committed(view('active')),
    ])
    expect(savedWork(made.service).resultPolicy).toEqual({
      ...DEFAULT_AGENT_RESULT_POLICY,
      archive,
    })
    expect(() => parse('create', { definition: archiving({ archive, loud: true }) })).toThrow()
  })

  it('saves the session of the call where the definition says current, and what a new session leaves out as that session has it', async () => {
    const here = await once(
      parse('create', { definition: agentWork({ mode: 'existing', sessionRef: 'current' }) }),
      [committed(view('active'))],
    )
    expect(here.text).toMatch(/^done Schedules create\n/)
    expect(savedWork(here.service)).toEqual({
      kind: 'agent',
      instruction: { purpose: '写周报' },
      session: { mode: 'existing', sessionRef: 'session-1' },
      materials: [],
      returnTo: null,
      resultPolicy: DEFAULT_AGENT_RESULT_POLICY,
    })
    const fresh = await once(
      parse('draft', { definition: agentWork({ mode: 'new' }), reason: '先放着' }),
      [committed(view('draft'))],
    )
    expect(savedWork(fresh.service).session).toEqual({ mode: 'new', ...FOR_NEW })
  })

  it('completes the definition of a replacement and of a revised draft the same way', async () => {
    const definition = agentWork({ mode: 'existing', sessionRef: 'current' })
    for (const command of ['replace', 'revise'] as const) {
      const { service } = await once(
        parse(command, { schedule: ID, revision: 3, definition, reason: '换' }),
        [committed(view('active'))],
      )
      expect(savedWork(service).session).toEqual({ mode: 'existing', sessionRef: 'session-1' })
    }
  })

  it('writes nothing when the session of the call cannot be read and the definition leaves something of a new session out', async () => {
    const service = services([committed(view('active'))])
    const blind = bound(service, { newSessionDefaults: async () => undefined })
    const text = await run(
      parse('create', { definition: agentWork({ mode: 'new' }) }),
      scope(blind),
    )
    expect(text).toBe(
      'it broke inside: this session, or the workspace the work names by its directory, cannot be read now, so the new session cannot be filled in. This is a fault of the tool, not of your call. Nothing was done.',
    )
    expect(service.asked).toEqual([])
    const read = { calls: 0 }
    const counting = bound(service, {
      newSessionDefaults: async () => {
        read.calls += 1
        return FOR_NEW
      },
    })
    await run(pause(), scope(counting))
    expect(read.calls).toBe(0)
  })

  it('saves a draft with its reason, which does not take effect', async () => {
    const { text, service } = await once(
      parse('draft', { definition: DEFINITION, reason: '等你看过再说' }),
      [committed(view('draft'))],
    )
    expect(text).toMatch(/^done Schedules draft\n/)
    expect(service.asked[0]?.input.initial).toEqual({ kind: 'draft', reason: '等你看过再说' })
  })

  it('fails a create the definition of which is refused, and returns one that is done', async () => {
    const execute = (args: ReturnType<typeof parse>, writes: Parameters<typeof services>[0]) =>
      ending(schedulesExecutor.execute(args, null, scope(bound(services(writes))).context))
    expect(
      await execute(parse('create', { definition: DEFINITION }), [rejected('no_future_slot')]),
    ).toEqual({
      failed: expect.stringMatching(
        /^it did not run: one thing to correct\. definition: no_future_slot; /u,
      ),
    })
    expect(
      await execute(parse('create', { definition: DEFINITION }), [committed(view('active'))]),
    ).toEqual({
      returned: expect.stringMatching(/^done Schedules create\n/),
    })
  })

  it('fails a write whose end is not known with its operation, to recover rather than resend', async () => {
    const service = services([{ kind: 'unknown', operationRef: 'op-9' as never, retryAfterMs: 0 }])
    const ended = await ending(
      schedulesExecutor.execute(pause(), null, scope(bound(service)).context),
    )
    expect(ended).toEqual({
      failed:
        'it: whether the write happened is not known. Look with Schedules recover of operation op-9 before you send it again.',
    })
  })

  it('says a write that threw is not known, and a read that threw did nothing', async () => {
    const service = services([new Error('down')])
    expect(await run(pause(), scope(bound(service)))).toBe(
      'it: whether the write happened is not known. Look with Schedules list before you send it again.',
    )
    Object.assign(service.queries, { get: () => Promise.reject(new Error('down')) })
    expect(await run(parse('show', { schedule: ID }), scope(bound(service)))).toBe(
      'it broke inside: the schedule services do not answer now. This is a fault of the tool, not of your call. Nothing was done.',
    )
  })

  it('says that schedules are not set up when the services are not attached', async () => {
    expect(await run(pause(), scope())).toBe(
      'it did not run: Schedules are not set up for this session. Sending it again will not help. Instead: go on without them, and tell the person.',
    )
  })

  it('refuses a context of another tenant before any write', async () => {
    const service = services([])
    const other = bound(service, {
      context: async () => ({ owner: { kind: 'tenant', tenantId: 'tenant/o/b' } }) as never,
    })
    expect(await run(pause(), scope(other))).toContain(
      'this call does not act for the owner of these Schedules',
    )
    expect(service.asked).toEqual([])
  })
})

describe('the Schedules declaration and reads', () => {
  it('fails a result past its bound instead of cutting it', async () => {
    const { createSchedulesAuthor } = await import('@omne-harness/schedule-tools')
    const { readJsonText } = await import('@omne-harness/json-text')
    const tree = (value: unknown) => {
      const read = readJsonText(JSON.stringify(value), {
        maxBytes: 1024,
        maxDepth: 4,
        maxItems: 8,
        maxMembers: 8,
        maxStringLength: 64,
        maxNumberLength: 16,
      })
      if (read.kind !== 'ok') throw new Error('tree')
      return read.value
    }
    expect(createSchedulesAuthor(tree({ resultMaxBytes: 8 }))).toHaveProperty('failure')
    expect(createSchedulesAuthor(tree({}))).toHaveProperty('failure')
    expect(createSchedulesAuthor(tree({ resultMaxBytes: 4096 }))).toHaveProperty('ok')
  })

  it.each([
    ['create', { definition: { ...DEFINITION, binding: { kind: 'explicit' } } }],
    ['create', { definition: DEFINITION, state: 'active' }],
    ['draft', { definition: DEFINITION }],
    ['pause', { schedule: 'not-an-id', revision: 1 }],
    ['update', { schedule: ID, revision: 1 }],
    ['update', { schedule: ID, revision: 1, label: 'a', instruction: { purpose: 'b' } }],
    ['list', { limit: 500 }],
    ['preview', {}],
    ['preview', { definition: DEFINITION, schedule: ID }],
  ])('refuses %s %j before any service is asked', async (command, params) => {
    const { schedulesParameterCodec } = await import('@omne-harness/schedule-tools')
    const text = JSON.stringify(params)
    expect(
      schedulesParameterCodec(command as never).parse({
        original: text,
        effective: text,
        complete: true,
      }),
    ).toHaveProperty('failure')
  })

  it('reads without writing: preview names the calendar of each time; show and list name the author', async () => {
    const service = services([])
    const execution = scope(bound(service))
    expect(await run(parse('preview', { definition: DEFINITION, count: 3 }), execution)).toContain(
      '"calendar":"cn-legal-holidays"',
    )
    expect(await run(parse('show', { schedule: ID }), execution)).toMatch(
      /^done Schedules show\n.*"author":"agent session=session-1 call=/s,
    )
    expect(await run(parse('list', {}), execution)).toMatch(/^done Schedules list/)
    expect(
      await run(parse('recover', { operation: '3f9a1c2e-5b7d-4e8f-9a0b-1c2d3e4f5a6b' }), execution),
    ).toMatch(/^done Schedules recover/)
    expect(service.asked).toEqual([])
  })

  it('answers help with the menu', async () => {
    const execution = scope(bound(services([])))
    expect(await run(parse('help', {}), execution)).toMatch(/^done Schedules help\n/)
  })
})

describe('binding one call', () => {
  it.each([
    ['no commands', { commands: () => undefined }, 'unavailable'],
    ['no queries', { queries: () => undefined }, 'unavailable'],
    ['no context', { context: async (): Promise<undefined> => undefined }, 'unavailable'],
    [
      'a context that throws',
      {
        context: async () => {
          throw new Error('down')
        },
      },
      'unavailable',
    ],
    [
      'a context of another tenant',
      { context: async () => ({ owner: { kind: 'tenant', tenantId: 'tenant/o/b' } }) },
      'forbidden',
    ],
    [
      'a context that is not a tenant',
      { context: async () => ({ owner: { kind: 'system' } }) },
      'forbidden',
    ],
  ] as const)('does not reach the services for %s', async (_, override, reason) => {
    expect(await bound(services([]), override as never).faces()).toEqual({
      kind: 'unreachable',
      reason,
    })
  })

  it('keys each step of a call apart', () => {
    const one = bound(services([]))
    const other = bound(services([]), { call: 'call-2' })
    expect(one.operationKey('initial')).toMatch(/^tool:[0-9a-f]{48}$/)
    expect(one.operationKey('initial')).toBe(one.operationKey('initial'))
    expect(one.operationKey('again')).not.toBe(one.operationKey('initial'))
    expect(other.operationKey('initial')).not.toBe(one.operationKey('initial'))
    expect(one.now()).toBe('2026-11-17T00:00:00.000Z')
  })
})

describe('each human change as its domain command', () => {
  it.each([
    [
      'update',
      { schedule: ID, revision: 2, label: '新名字' },
      { action: 'update', patch: { kind: 'label', label: '新名字' } },
    ],
    [
      'update',
      { schedule: ID, revision: 2, instruction: { purpose: '写周报' } },
      {
        action: 'update',
        patch: { kind: 'executionText', instruction: { purpose: '写周报' }, label: null },
      },
    ],
    [
      'revise',
      { schedule: ID, revision: 2, definition: DEFINITION, reason: '改时间' },
      { action: 'reviseDraft', reason: '改时间', definition: { label: '交月报' } },
    ],
    [
      'replace',
      { schedule: ID, revision: 2, definition: DEFINITION, reason: '换规则' },
      { action: 'replace', reason: '换规则', successor: { label: '交月报' } },
    ],
    [
      'stop',
      { schedule: ID, revision: 2, reason: '不需要了' },
      { action: 'stop', reason: '不需要了' },
    ],
  ] as const)('%s %j', async (command, params, expected) => {
    const { service } = await once(parse(command, params), [committed(view())])
    expect(service.asked[0]?.input).toMatchObject({
      ...expected,
      scheduleId: ID,
      meta: { expectedRevision: 2 },
    })
    expect(service.asked[0]?.input.meta).not.toHaveProperty('consentRef')
  })

  it('refuses a definition the schedule refuses, before any write', async () => {
    const onceOnly = {
      ...DEFINITION,
      recurrence: { kind: 'once', localAt: '2026-12-01T09:00:00' },
      limits: { ...DEFINITION.limits, eligibleLimit: 3 },
    }
    const bad = await once(
      parse('revise', { schedule: ID, revision: 2, definition: onceOnly, reason: 'r' }),
      [],
    )
    expect(bad.text).toMatch(
      /^it did not run: one thing to correct\. definition\.limits\.eligibleLimit: .+; you gave 3\.$/u,
    )
    expect(bad.service.asked).toEqual([])
  })
})

describe('recover', () => {
  const OP = '3f9a1c2e-5b7d-4e8f-9a0b-1c2d3e4f5a6b'
  it.each([
    [
      { kind: 'ok', value: { kind: 'notCommitted' } },
      'done Schedules recover\n{"happened":false,"next":"the write did not happen; it can be sent again"}',
    ],
    [
      {
        kind: 'ok',
        value: {
          kind: 'rejected',
          error: {
            code: 'revision_conflict',
            message: 'm',
            retryable: false,
            requestId: 'r',
            details: {},
          },
        },
      },
      'done Schedules recover\n{"happened":false,"refused":"revision_conflict: m"}',
    ],
    [
      { kind: 'ok', value: { kind: 'pending' } },
      `it: whether the write happened is not known. Look with Schedules recover in a minute, with operation ${OP}, before you send it again.`,
    ],
    [
      {
        kind: 'error',
        error: {
          code: 'provider_failure',
          message: 'm',
          retryable: true,
          requestId: 'r',
          details: {},
        },
      },
      'it broke inside: what this rests on cannot be read now (m). This is a fault of the tool, not of your call. Nothing was done.',
    ],
  ])('answers %j, never sending the write again', async (answer, line) => {
    const service = services([])
    ;(service.commands as any).queryOperation = async () => answer
    expect(await run(parse('recover', { operation: OP }), scope(bound(service)))).toBe(line)
    expect(service.asked).toEqual([])
  })
})

const tree = (value: unknown) => {
  const read = readJsonText(JSON.stringify(value), {
    maxBytes: 1024,
    maxDepth: 4,
    maxItems: 8,
    maxMembers: 8,
    maxStringLength: 64,
    maxNumberLength: 16,
  })
  if (read.kind !== 'ok') throw new Error('tree')
  return read.value
}

describe('system features', () => {
  const catalog = ScheduleFeatureCatalogSchema.parse({
    features: [
      {
        name: 'daily-digest',
        version: 2,
        title: '每日摘要',
        description: '每天早上汇总昨天的事',
        controllable: true,
        parameters: { hour: { kind: 'number', title: '几点', default: 9 } },
        staggerWindowMs: 600000,
        policyVersion: 'p-1',
      },
    ],
  })
  const subscription = ScheduleSubscriptionSchema.parse({
    feature: 'daily-digest',
    featureVersion: 2,
    parameters: { hour: 8 },
    staggerOffsetMs: 250000,
    policyVersion: 'p-1',
  })
  const next = ScheduleCandidateSchema.parse({
    sourceKeys: ['daily'],
    originalLocals: ['2026-11-30T08:00:00'],
    adjustedLocal: '2026-11-30T08:00:00',
    scheduledAt: '2026-11-30T00:00:00.000Z',
    dueAt: '2026-11-30T00:04:10.000Z',
    utcOffset: '+08:00',
    dstDisposition: 'unique',
    dateExplanation: [],
    basis: {
      calendarId: null,
      calendarVersionId: null,
      timezone: 'Asia/Shanghai',
      tzdbVersion: '2025b',
      publicationGeneration: null,
      environmentRevision: null,
      ruleEngineVersion: 'r1',
      definitionRevision: 0,
    },
    eligibleOrdinal: 1,
  })
  const subscribed = view('active', { nextOccurrence: next, subscription })
  const answered = (command: string) =>
    `done Schedules ${command}\n${JSON.stringify({
      schedule: ID,
      label: '交月报',
      control: 'active',
      revision: 1,
      author: `agent session=session-1 call=${CALL}`,
      next: {
        at: '2026-11-30T00:00:00.000Z',
        local: '2026-11-30T08:00:00',
        calendar: null,
        version: null,
        dueAt: '2026-11-30T00:04:10.000Z',
      },
      subscription: {
        feature: 'daily-digest',
        featureVersion: 2,
        parameters: { hour: 8 },
        staggerOffsetMs: 250000,
        policyVersion: 'p-1',
      },
      operation: 'op-1',
    })}`

  it('lists the features of the point with their parameters and defaults; a catalog it cannot read fails the call, never an empty list', async () => {
    const service = services([])
    const asked: unknown[] = []
    ;(service.queries as { features: ScheduleQueries['features'] }).features = async (
      _c,
      input,
    ) => {
      asked.push(input)
      return { kind: 'ok', value: catalog }
    }
    expect(await run(parse('features', {}), scope(bound(service)))).toBe(
      `done Schedules features\n${JSON.stringify({
        items: [
          {
            name: 'daily-digest',
            version: 2,
            title: '每日摘要',
            description: '每天早上汇总昨天的事',
            controllable: true,
            parameters: { hour: { kind: 'number', title: '几点', default: 9 } },
            staggerWindowMs: 600000,
            policyVersion: 'p-1',
          },
        ],
      })}`,
    )
    expect(asked).toEqual([{}])
    ;(service.queries as { features: ScheduleQueries['features'] }).features = async () => ({
      kind: 'error',
      error: {
        code: 'provider_failure',
        message: 'point',
        retryable: true,
        requestId: CALL,
        details: {},
      },
    })
    const failed = await ending(
      schedulesExecutor.execute(parse('features', {}), null, scope(bound(service)).context),
    )
    expect(failed).toEqual({
      failed:
        'it broke inside: what this rests on cannot be read now (point). This is a fault of the tool, not of your call. Nothing was done.',
    })
    expect(service.asked).toEqual([])
  })

  it('subscribes with the parameters given, the defaults standing for the rest, and answers the schedule it made', async () => {
    const { service, text } = await once(parse('subscribe', { feature: 'daily-digest' }), [
      committed(subscribed),
    ])
    expect(text).toBe(answered('subscribe'))
    expect(service.asked).toEqual([
      {
        kind: 'subscribe',
        input: {
          feature: 'daily-digest',
          parameters: {},
          meta: {
            operationKey: expect.stringMatching(/^tool:[0-9a-f]{48}$/),
            expectedRevision: null,
          },
        },
      },
    ])
  })

  it('changes the parameters of a subscription by its schedule and the revision read', async () => {
    const { service, text } = await once(
      parse('subscribe', { schedule: ID, revision: 3, parameters: { hour: 7 } }),
      [committed(subscribed)],
    )
    expect(text).toBe(answered('subscribe'))
    expect(service.asked).toEqual([
      {
        kind: 'changeSubscription',
        input: {
          scheduleId: ID,
          parameters: { hour: 7 },
          meta: { operationKey: expect.stringMatching(/^tool:[0-9a-f]{48}$/), expectedRevision: 3 },
        },
      },
    ])
  })

  it.each([
    [{}],
    [{ feature: 'daily-digest', schedule: ID, revision: 1 }],
    [{ feature: 'daily-digest', revision: 1 }],
    [{ schedule: ID, revision: 1 }],
    [{ schedule: ID, parameters: { hour: 7 } }],
    [{ feature: 'daily-digest', parameters: { hour: { at: 7 } } }],
  ])('refuses subscribe %j before any service is asked', params => {
    const text = JSON.stringify(params)
    expect(
      schedulesParameterCodec('subscribe').parse({
        original: text,
        effective: text,
        complete: true,
      }),
    ).toHaveProperty('failure')
  })

  it('reads features under the read gate and subscribes under the gate that brings schedules into effect', () => {
    const created = createSchedulesAuthor(tree({ resultMaxBytes: 4096 }))
    if ('failure' in created) throw new Error(JSON.stringify(created.failure))
    if (readToolRegistration(created.ok)?.kind !== 'commands') throw new Error('commands')
    const definition = deriveDefinition(
      {
        asset: { name: 'Schedules', adoption: schedulesToolModule.executor },
        requiredCapabilities: [],
      },
      created.ok.facts,
    )
    if (definition.kind !== 'commands') throw new Error('commands')
    const gateOf = (name: string) => {
      const release = definition.commands.find(item => item.name === name)?.release
      return release !== undefined && 'gate' in release ? release.gate : undefined
    }
    expect(['features', 'subscribe', 'create', 'list'].map(gateOf)).toEqual([
      'read',
      'activate',
      'activate',
      'read',
    ])
  })
})
