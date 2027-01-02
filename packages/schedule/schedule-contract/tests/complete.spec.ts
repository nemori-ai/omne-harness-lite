import { describe, expect, it } from 'vitest'
import {
  completeAgentWork,
  directoryWrittenIn,
  completeDefinition,
  DEFAULT_AGENT_RESULT_POLICY,
  SchedulePurposeAsWrittenSchema,
  SchedulePurposeSchema,
  ScheduleWorkAsWrittenSchema,
  ScheduleWorkSchema,
  SESSION_PUBLICATION,
  type ScheduleSessionDefaults,
} from '@omne-harness/schedule-contract'

const MODES = {
  permission: 'never',
  environmentAdoptionRef: 'env@1',
  collaboration: 'co-work',
} as const
const WORKSPACE = { workspaceRef: 'w', instanceRef: 'i', basisRef: 'b' }
const HERE: ScheduleSessionDefaults = {
  current: 'session-7',
  forNew: { agentDefinitionRef: 'coding', modes: MODES, workspace: WORKSPACE },
}
const PERSON: ScheduleSessionDefaults = {
  current: null,
  forNew: { agentDefinitionRef: 'coding', modes: MODES, workspace: null },
}
const NOWHERE: ScheduleSessionDefaults = { current: null, forNew: null }
const instruction = { purpose: '写周报' }
const REST = { materials: [], returnTo: null, resultPolicy: DEFAULT_AGENT_RESULT_POLICY }
const agent = (session: unknown, more: object = {}) => ({
  kind: 'agent',
  instruction,
  session,
  ...more,
})
const completed = (work: unknown, defaults: ScheduleSessionDefaults) => {
  const answer = completeAgentWork(work, defaults)
  if (answer.kind !== 'completed') throw new Error(JSON.stringify(answer))
  return answer.work
}

describe('completing agent work before it is read by the schema', () => {
  it('the default result policy is one the schema takes: for the owner, published in the session of the Job, silent, not archived', () => {
    expect(DEFAULT_AGENT_RESULT_POLICY).toEqual({
      audience: { kind: 'userDeliverable', target: { kind: 'owner' } },
      publication: { kind: 'provider', providerRef: SESSION_PUBLICATION },
      resultSeriesId: null,
      attention: 'silent',
      archive: { kind: 'none' },
    })
    expect(SESSION_PUBLICATION).toBe('session')
  })

  it('a session that exists named by its id stays as written, whoever asks', () => {
    const written = agent({ mode: 'existing', sessionRef: 's-1' }, REST)
    for (const defaults of [HERE, PERSON, NOWHERE])
      expect(completed(written, defaults)).toEqual(written)
  })

  it('`current` becomes the session the caller is in; what is saved is that session, and the schema takes it', () => {
    const work = completed(agent({ mode: 'existing', sessionRef: 'current' }), HERE)
    expect(work).toEqual(agent({ mode: 'existing', sessionRef: 'session-7' }, REST))
    expect(ScheduleWorkSchema.parse(work)).toEqual(work)
  })

  it('refuses `current` from a caller that is in no session', () => {
    for (const defaults of [PERSON, NOWHERE])
      expect(
        completeAgentWork(agent({ mode: 'existing', sessionRef: 'current' }), defaults),
      ).toEqual({
        kind: 'refused',
        reason:
          'session.sessionRef: current names the session of the caller, and this caller is in none',
      })
  })

  it('a new session takes each of the three it leaves out from the defaults, and keeps what it writes', () => {
    expect(completed(agent({ mode: 'new' }), HERE)).toEqual(
      agent(
        { mode: 'new', agentDefinitionRef: 'coding', modes: MODES, workspace: WORKSPACE },
        REST,
      ),
    )
    const own = { ...MODES, permission: 'bypass-permissions' }
    expect(
      completed(
        agent({ mode: 'new', agentDefinitionRef: 'review', modes: own, workspace: null }),
        HERE,
      ),
    ).toEqual(
      agent({ mode: 'new', agentDefinitionRef: 'review', modes: own, workspace: null }, REST),
    )
    expect(completed(agent({ mode: 'new', agentDefinitionRef: 'review' }), PERSON)).toEqual(
      agent({ mode: 'new', agentDefinitionRef: 'review', modes: MODES, workspace: null }, REST),
    )
    expect(ScheduleWorkSchema.safeParse(completed(agent({ mode: 'new' }), HERE)).success).toBe(true)
  })

  it('a new session that selects a DRB takes the definition and modes it leaves out, and no workspace', () => {
    const work = completed(agent({ mode: 'new', drbRef: 'drb_1' }), HERE)
    expect(work).toEqual(
      agent(
        {
          mode: 'new',
          agentDefinitionRef: 'coding',
          modes: MODES,
          workspace: null,
          drbRef: 'drb_1',
        },
        REST,
      ),
    )
    expect(ScheduleWorkSchema.parse(work)).toEqual(work)
  })

  it('a new session that leaves its resource out takes the one the session of the caller selects, workspace or DRB; one it writes stands alone', () => {
    const inDrb: ScheduleSessionDefaults = {
      current: 'session-7',
      forNew: { agentDefinitionRef: 'coding', modes: MODES, workspace: null, drbRef: 'drb_7' },
    }
    const session = (more: object) => ({
      mode: 'new',
      agentDefinitionRef: 'coding',
      modes: MODES,
      ...more,
    })
    const left = completed(agent({ mode: 'new' }), inDrb)
    expect([
      left,
      completed(agent({ mode: 'new', workspace: WORKSPACE }), inDrb),
      completed(agent({ mode: 'new', workspace: null }), inDrb),
      completed(agent({ mode: 'new', drbRef: 'drb_1' }), inDrb),
      completed(agent({ mode: 'new', drbRef: 'drb_1' }), HERE),
    ]).toEqual([
      agent(session({ workspace: null, drbRef: 'drb_7' }), REST),
      agent(session({ workspace: WORKSPACE }), REST),
      agent(session({ workspace: null }), REST),
      agent(session({ workspace: null, drbRef: 'drb_1' }), REST),
      agent(session({ workspace: null, drbRef: 'drb_1' }), REST),
    ])
    expect(ScheduleWorkSchema.parse(left)).toEqual(left)
  })

  it('a new session takes no place from a session whose workspaces were all taken away: it is refused until it writes one', () => {
    const emptied: ScheduleSessionDefaults = {
      current: 'session-7',
      forNew: { agentDefinitionRef: 'coding', modes: MODES, workspace: null, emptied: true },
    }
    expect(completeAgentWork(agent({ mode: 'new' }), emptied)).toEqual({
      kind: 'refused',
      reason: expect.stringContaining('name the workspace or the DRB'),
    })
    for (const place of [{ workspace: WORKSPACE }, { drbRef: 'drb_1' }])
      expect(completed(agent({ mode: 'new', ...place }), emptied)).toEqual(
        completed(agent({ mode: 'new', ...place }), HERE),
      )
  })

  it('a new session does not take a DRB that holds a copy: it is refused until it writes a place', () => {
    const inCopy: ScheduleSessionDefaults = {
      current: 'session-7',
      forNew: {
        agentDefinitionRef: 'coding',
        modes: MODES,
        workspace: null,
        drbRef: 'drb_7',
        holdsCopy: true,
      },
    }
    expect(completeAgentWork(agent({ mode: 'new' }), inCopy)).toEqual({
      kind: 'refused',
      reason: expect.stringMatching(/isolated copy.*name the workspace or the DRB/u),
    })
    expect(completed(agent({ mode: 'new', workspace: WORKSPACE }), inCopy)).toEqual(
      completed(agent({ mode: 'new', workspace: WORKSPACE }), HERE),
    )
  })

  it('a new session selects a workspace or a DRB, not both', () => {
    const session = {
      mode: 'new',
      agentDefinitionRef: 'coding',
      modes: MODES,
      workspace: WORKSPACE,
      drbRef: 'd',
    }
    const both = agent(session, REST)
    const issues = (schema: typeof ScheduleWorkSchema | typeof ScheduleWorkAsWrittenSchema) => {
      const parsed = schema.safeParse(both)
      return parsed.success ? [] : parsed.error.issues.map(issue => issue.message)
    }
    expect([issues(ScheduleWorkSchema), issues(ScheduleWorkAsWrittenSchema)]).toEqual([
      ['A new session selects a workspace or a DRB, not both'],
      ['A new session selects a workspace or a DRB, not both'],
    ])
    const one = agent({ ...session, workspace: null }, REST)
    expect(ScheduleWorkSchema.parse(one)).toEqual(one)
  })

  it('has no basis to complete a new session when the defaults could not be read, and none is needed when all three are written', () => {
    expect(completeAgentWork(agent({ mode: 'new' }), NOWHERE)).toEqual({
      kind: 'basis-unavailable',
    })
    expect(completeAgentWork(agent({ mode: 'new', workspace: null }), NOWHERE)).toEqual({
      kind: 'basis-unavailable',
    })
    const whole = { mode: 'new', agentDefinitionRef: 'coding', modes: MODES, workspace: null }
    expect(completed(agent(whole), NOWHERE)).toEqual(agent(whole, REST))
  })

  it('puts the workspace at the directory that is written in its place, and never leaves the directory or takes another for it', () => {
    const directory = '/work/library'
    const work = agent({ mode: 'new', workspace: directory })
    const at = { workspaceRef: 'w-9', instanceRef: 'i-9', basisRef: 'b-9' }
    const told = (workspace: typeof at | 'unread' | null, here = directory) =>
      completeAgentWork(work, { ...HERE, at: { directory: here, workspace } })
    const session = { mode: 'new', agentDefinitionRef: 'coding', modes: MODES, workspace: at }
    expect(told(at)).toEqual({ kind: 'completed', work: agent(session, REST) })
    expect(told(null)).toMatchObject({
      kind: 'refused',
      reason: expect.stringMatching(/^session\.workspace: /u),
    })
    const unread = { kind: 'basis-unavailable' }
    expect([told('unread'), told(at, '/other'), completeAgentWork(work, HERE)]).toEqual([
      unread,
      unread,
      unread,
    ])
    expect(directoryWrittenIn(work)).toBe(directory)
    expect(directoryWrittenIn({ purpose: { kind: 'execution', work } })).toBe(directory)
    for (const other of [agent(session), agent({ mode: 'new' }), { purpose: {} }, null, 'x'])
      expect(directoryWrittenIn(other)).toBeNull()
    expect(ScheduleWorkAsWrittenSchema.safeParse(work).success).toBe(true)
    expect(
      ScheduleWorkSchema.safeParse(agent({ ...session, workspace: directory }, REST)).success,
    ).toBe(false)
  })

  it('keeps the materials, the return target and the result policy that are written', () => {
    const written = {
      materials: [{ resourceRef: 'r', versionRef: 'v' }],
      returnTo: { kind: 'external', targetRef: 't' },
      resultPolicy: { ...DEFAULT_AGENT_RESULT_POLICY, attention: 'notify' },
    }
    expect(completed(agent({ mode: 'existing', sessionRef: 's-1' }, written), HERE)).toEqual(
      agent({ mode: 'existing', sessionRef: 's-1' }, written),
    )
  })

  it('a return to `current` is to the session the caller is in, the same as a session named `current`', () => {
    const back = { returnTo: { kind: 'external', targetRef: 'current' } }
    const work = completed(agent({ mode: 'new' }, back), HERE)
    expect(work).toMatchObject({ returnTo: { kind: 'external', targetRef: 'session-7' } })
    expect(ScheduleWorkSchema.parse(work)).toEqual(work)
    for (const defaults of [PERSON, NOWHERE])
      expect(
        completeAgentWork(agent({ mode: 'existing', sessionRef: 's-1' }, back), defaults),
      ).toEqual({
        kind: 'refused',
        reason:
          'returnTo.targetRef: current names the session of the caller, and this caller is in none',
      })
  })

  it.each([
    ['program work', { kind: 'program', programRef: 'p', input: {} }],
    ['agent work without a session', { kind: 'agent', instruction }],
    ['program work that carries a session', { kind: 'program', session: { mode: 'new' } }],
    ['a session of a mode it does not know', agent({ mode: 'elsewhere' })],
    ['what is no object', 'work'],
    ['null', null],
    ['a list', [agent({ mode: 'new' })]],
  ])('leaves %s as it is for the schema to judge', (_, work) => {
    expect(completeAgentWork(work, HERE)).toEqual({ kind: 'completed', work })
  })
})

describe('completing the work of a definition', () => {
  const definition = (work: unknown) => ({
    label: 'x',
    purpose: { kind: 'execution', work, scope: { kind: 'fleet' } },
  })

  it('completes the work an execution carries and leaves the rest of the definition as written', () => {
    expect(
      completeDefinition(definition(agent({ mode: 'existing', sessionRef: 'current' })), HERE),
    ).toEqual({
      kind: 'completed',
      definition: definition(agent({ mode: 'existing', sessionRef: 'session-7' }, REST)),
    })
  })

  it('hands on a refusal and a missing basis', () => {
    expect(
      completeDefinition(definition(agent({ mode: 'existing', sessionRef: 'current' })), PERSON),
    ).toMatchObject({ kind: 'refused' })
    expect(completeDefinition(definition(agent({ mode: 'new' })), NOWHERE)).toEqual({
      kind: 'basis-unavailable',
    })
  })

  it('does not read the work of a purpose that is no execution', () => {
    const odd = { label: 'x', purpose: { kind: 'reminder', work: agent({ mode: 'new' }) } }
    expect(completeDefinition(odd, HERE)).toStrictEqual({ kind: 'completed', definition: odd })
    const bare = { label: 'x', purpose: { kind: 'reminder' } }
    expect(completeDefinition(bare, HERE)).toStrictEqual({ kind: 'completed', definition: bare })
  })

  it.each([
    [
      'a reminder',
      { label: 'x', purpose: { kind: 'reminder', content: { title: null, body: 'b' } } },
    ],
    ['a definition without a purpose', { label: 'x' }],
    ['what is no object', 7],
  ])('leaves %s as it is', (_, given) => {
    expect(completeDefinition(given, HERE)).toEqual({ kind: 'completed', definition: given })
  })
})

describe('a result policy written in part', () => {
  const ARCHIVE = {
    kind: 'provider',
    providerRef: 'drb',
    targetRef: 'drb_1:products.keep:daily.md',
  }
  const policyOf = (work: unknown) => (work as { resultPolicy: unknown }).resultPolicy

  it('takes the defaults for what it leaves out: only the archive is written, the rest is published in the session of the Job, silent', () => {
    const written = agent({ mode: 'new' }, { resultPolicy: { archive: ARCHIVE } })
    expect(ScheduleWorkAsWrittenSchema.safeParse(written).success).toBe(true)
    const work = completed(written, HERE)
    expect(policyOf(work)).toEqual({ ...DEFAULT_AGENT_RESULT_POLICY, archive: ARCHIVE })
    expect(ScheduleWorkSchema.parse(work)).toEqual(work)
    expect(policyOf(completed(agent({ mode: 'new' }, { resultPolicy: {} }), HERE))).toEqual(
      DEFAULT_AGENT_RESULT_POLICY,
    )
  })

  it('keeps every field that is written, and a whole policy as it is', () => {
    const loud = { attention: 'notify', archive: ARCHIVE }
    const whole = { ...DEFAULT_AGENT_RESULT_POLICY, attention: 'inbox' }
    expect([
      policyOf(completed(agent({ mode: 'new' }, { resultPolicy: loud }), HERE)),
      policyOf(completed(agent({ mode: 'new' }, { resultPolicy: whole }), HERE)),
    ]).toEqual([{ ...DEFAULT_AGENT_RESULT_POLICY, ...loud }, whole])
  })

  it('is still refused when what it writes is not a policy: a field it does not know, a value that is none, or a combination the whole policy forbids', () => {
    const read = (resultPolicy: unknown) => {
      const written = agent({ mode: 'new' }, { resultPolicy })
      const work = completed(written, HERE)
      return [
        ScheduleWorkAsWrittenSchema.safeParse(written).success,
        ScheduleWorkSchema.safeParse(work).success,
      ]
    }
    expect([
      read({ archive: ARCHIVE, extra: 1 }),
      read({ attention: 'shout' }),
      read({ audience: { kind: 'masterInternal' } }),
      read('silent'),
    ]).toEqual([
      [false, false],
      [false, false],
      [true, false],
      [false, false],
    ])
  })
})

describe('work as its caller writes it', () => {
  const read = (work: unknown) => ScheduleWorkAsWrittenSchema.safeParse(work).success
  it('takes agent work that leaves out what its place fills in, and the whole work too', () => {
    expect(read(agent({ mode: 'new' }))).toBe(true)
    expect(read(agent({ mode: 'new', workspace: null }))).toBe(true)
    expect(read(agent({ mode: 'existing', sessionRef: 'current' }))).toBe(true)
    expect(read(completed(agent({ mode: 'new' }), HERE))).toBe(true)
    expect(read({ kind: 'program', programRef: 'p', input: {} })).toBe(true)
  })

  it.each([
    ['no instruction', { kind: 'agent', session: { mode: 'new' } }],
    ['no session', { kind: 'agent', instruction }],
    ['a session that exists without its id', agent({ mode: 'existing' })],
    ['a member it does not know', agent({ mode: 'new' }, { extra: 1 })],
    ['a member of the session it does not know', agent({ mode: 'new', extra: 1 })],
    ['modes that are not modes', agent({ mode: 'new', modes: { permission: 'always' } })],
    ['a program without its input', { kind: 'program', programRef: 'p' }],
  ])('refuses %s', (_, work) => {
    expect(read(work)).toBe(false)
  })

  it('reads a purpose as written with the same rest as a whole purpose: what it takes and completes is a purpose', () => {
    const rest = {
      scope: { kind: 'fleet' },
      catchUp: { kind: 'none' },
      overlap: 'skip',
      misfire: null,
    }
    const written = { kind: 'execution', work: agent({ mode: 'new' }), ...rest }
    expect(SchedulePurposeAsWrittenSchema.safeParse(written).success).toBe(true)
    expect(SchedulePurposeSchema.safeParse(written).success).toBe(false)
    const whole = { ...written, work: completed(written.work, HERE) }
    expect(SchedulePurposeSchema.safeParse(whole).success).toBe(true)
    const notifying = { ...written, notifications: [] }
    expect(SchedulePurposeAsWrittenSchema.safeParse(notifying).success).toBe(false)
    expect(SchedulePurposeSchema.safeParse({ ...whole, notifications: [] }).success).toBe(false)
    const tea = {
      kind: 'reminder',
      content: { title: null, body: 'tea' },
      admissionPolicy: 'reminder-window-v1',
      overlap: 'parallel',
    }
    expect(SchedulePurposeAsWrittenSchema.safeParse(tea).success).toBe(true)
  })
})
