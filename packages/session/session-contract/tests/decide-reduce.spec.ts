import fc from 'fast-check'
import { createHash } from 'node:crypto'
import {
  createMemorySessionHistorySource,
  TESTING_SOURCES,
  TESTING_SYSTEM_COMPONENT,
  testingIntakeGuards,
} from '@omne-harness/session-contract/testing'
import { describe, expect, it } from 'vitest'
import type { JsonValue } from '@omne-harness/json-text'
import { accountCodec, workspaceEquals } from '@omne-harness/legal-identity'
import {
  expectedRevision,
  decide,
  deriveDriveOperation,
  deriveSessionOperation,
  judgeAdvance,
  judgeCompletion,
  judgeIdle,
  judgeRunStart,
  openWork,
  reduce,
  attachedWorkspaces,
  listedWorkspaces,
  selectedResource,
  workspaceGeneration,
  handedGraphProblem,
  createInputSourceRegistry,
  prepareIntakeTerms,
  withIntakeTerms,
  type InputSourceName,
  LOOP_SELECTION_BLOCK,
  loopGraphDigest,
  loopSelection,
  loopSelectionBlock,
  loopSelections,
  loopSelectionText,
  resolveCascade,
  resolveControlScope,
  runCancelledBy,
  resolveOperation,
  routeInput,
  type AttachedWorkspace,
  type CommittedBatch,
  type DeclarationChange,
  type HistoryEntry,
  type GuardCommand,
  type SessionCommand,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  TESTING_DECLARATIONS,
  testingDerivedInputs,
  adoption,
  creation,
  evidence,
  memoryAccess,
  memoryOtherAccess,
  operationId,
  ordinaryInput,
  testingWorkspace,
} from '@omne-harness/session-contract/testing'
import { decodeEntry, encodeEntry } from '../src/entries.ts'
import type { SessionEntry } from '../src/entries.ts'
import { initializationGuards } from './initialization-fixture.ts'

// A store that holds no operation: no input a command names was withdrawn or admitted before.
const HOLDS_NOTHING = { withdrawn: false, admitted: null } as const

const access = memoryAccess('tester')
const history = createMemorySessionHistorySource()
const historyRows: HistoryEntry[] = []
const base = { tenant: access.tenant, session: access.session }

function commit(previous: WorkSnapshot | null, command: SessionCommand): WorkSnapshot {
  const own = command.kind === 'startRun' ? [] : initializationGuards(command, previous)
  const guards = [...own, ...testingIntakeGuards(command)]
  if (previous === null) historyRows.length = 0
  const material =
    previous === null
      ? undefined
      : history.read(
          previous,
          historyRows,
          command.kind === 'startRun'
            ? { kind: 'selected', inputs: previous.pending.slice(0, 1) }
            : command.kind === 'receive' && command.input.fact.kind === 'input-handover'
              ? { kind: 'selected', inputs: [command.input.fact.input] }
              : { kind: 'pending', inputs: previous.pending },
        )
  if (previous !== null && material !== undefined)
    previous = { ...previous, historyIndex: material.index }
  const decision = decide(previous, command, guards, null, {
    compaction: null,
    ingress: HOLDS_NOTHING,
    ...(material === undefined ? {} : { history: material.reads }),
  })
  if (decision.kind !== 'entries') throw new Error(`decide: ${JSON.stringify(decision)}`)
  const revision = String(
    previous === null ? 1 : Number(previous.revision) + 1,
  ) as WorkSnapshot['revision']
  const entries: HistoryEntry[] = decision.entries.map((entry, index) => ({
    ...entry,
    id: String(historyRows.length + index + 1) as HistoryEntry['id'],
    revision,
  }))
  const reduced = reduce(previous, { revision, entries }, material?.reads)
  historyRows.push(...entries)
  if (reduced.kind !== 'reduced') throw new Error(`reduce: ${reduced.diagnostic}`)
  return {
    ...reduced.snapshot,
    historyIndex: history.read(reduced.snapshot, historyRows, {
      kind: 'pending',
      inputs: reduced.snapshot.pending,
    }).index,
  }
}

const createCommand = (overrides: Partial<ReturnType<typeof creation>> = {}): SessionCommand => ({
  kind: 'create',
  input: { ...base, operation: operationId('create'), creation: creation(overrides) },
})

const ONE_SOURCE: ReturnType<typeof creation>['initialization'] = {
  sources: [
    { kind: 'execution-adoption', owner: 'login', item: 'account', protocol: adoption('login') },
  ],
  results: [],
}

describe('create and completeInitialization', () => {
  it('a creation with a source of its own is initializing until every item is ready', () => {
    const created = commit(null, createCommand({ initialization: ONE_SOURCE }))
    expect(created.lifecycle).toBe('initializing')
    expect(created.tasks).toEqual([
      expect.objectContaining({
        kind: 'initialization',
        item: 'account',
        owner: 'login',
        state: 'pending',
        originalOperation: operationId('create'),
      }),
    ])
    expect(judgeRunStart(created, 'interactive')).toEqual({ kind: 'not-ready' })
    const ready = commit(created, {
      kind: 'completeInitialization',
      input: {
        ...base,
        operation: operationId('init-1'),
        result: {
          item: 'account',
          owner: 'login',
          result: { kind: 'ready', evidence: evidence('login/ready') },
        },
      },
    })
    expect(ready.lifecycle).toBe('dormant')
    expect(ready.tasks).toEqual([])
  })

  it('a failed item keeps the task with its diagnostic and the session initializing is not claimed', () => {
    const created = commit(null, createCommand({ initialization: ONE_SOURCE }))
    const failed = commit(created, {
      kind: 'completeInitialization',
      input: {
        ...base,
        operation: operationId('init-1'),
        result: {
          item: 'account',
          owner: 'login',
          result: { kind: 'failed', diagnostic: 'no login', recovery: evidence('login/recovery') },
        },
      },
    })
    expect(failed.tasks).toEqual([
      expect.objectContaining({ state: 'failed', diagnostic: 'no login' }),
    ])
    expect(failed.lifecycle).toBe('initializing')
  })

  it('an item that is not pending is invalid', () => {
    const created = commit(null, createCommand())
    const decision = decide(
      created,
      {
        kind: 'completeInitialization',
        input: {
          ...base,
          operation: operationId('init-1'),
          result: {
            item: 'account',
            owner: 'login',
            result: { kind: 'ready', evidence: evidence('x') },
          },
        },
      },
      [],
      null,
      { compaction: null },
    )
    expect(decision).toEqual({
      kind: 'rejected',
      failure: { kind: 'invalid', field: 'result.item', reason: expect.any(String) },
    })
  })

  it('an initial input of the creation is accepted in the first batch', () => {
    const created = commit(null, createCommand({ initial: ordinaryInput('input-0') }))
    expect(created.pending).toEqual(['input-0'])
  })

  it('a creation on an existing session is invalid, and another tenant is denied', () => {
    const created = commit(null, createCommand())
    const second: SessionCommand = {
      kind: 'create',
      input: { ...base, operation: operationId('create-2'), creation: creation() },
    }
    expect(
      decide(created, second, [], null, { compaction: null, ingress: HOLDS_NOTHING }),
    ).toMatchObject({
      kind: 'rejected',
      failure: { kind: 'invalid', field: 'session' },
    })
    const other = memoryOtherAccess('stranger')
    const foreign: SessionCommand = {
      kind: 'accept',
      input: {
        tenant: other.tenant,
        session: other.session,
        operation: operationId('foreign'),
        value: ordinaryInput('x'),
      },
    }
    expect(
      decide(created, foreign, [], null, { compaction: null, ingress: HOLDS_NOTHING }),
    ).toEqual({
      kind: 'rejected',
      failure: { kind: 'denied', action: 'accept' },
    })
  })
})

const WORKSPACE_TEXT = 'wsp_c0nf0rmance000000000000000'
const workspace = () => testingWorkspace(WORKSPACE_TEXT)
const workspaceAttachment = { instance: 'host-1:/srv/work', basis: 'git:4f2a9c1' }

function decisionOf(
  command: SessionCommand,
  previous: WorkSnapshot | null = null,
  guards = [...initializationGuards(command, previous), ...testingIntakeGuards(command)],
) {
  return decide(previous, command, guards, null, { compaction: null, ingress: HOLDS_NOTHING })
}

function member(tree: JsonValue | undefined, key: string): JsonValue | undefined {
  return tree?.kind === 'object' ? tree.entries.find(entry => entry.key === key)?.value : undefined
}

function createdRows(edit: (payload: JsonValue) => JsonValue): CommittedBatch {
  const decision = decisionOf(createCommand({ workspace: workspace(), workspaceAttachment }))
  if (decision.kind !== 'entries') throw new Error(JSON.stringify(decision))
  const entries: HistoryEntry[] = decision.entries.map((entry, index) => ({
    ...entry,
    payload: edit(entry.payload),
    id: String(historyRows.length + index + 1) as HistoryEntry['id'],
    revision: '1' as HistoryEntry['revision'],
  }))
  return { revision: '1' as never, entries }
}

const PERSON = { who: 'person', session: 'this' } as const
const AGENT = { who: 'agent', session: 'this' } as const
const changeWorkspace = (
  value: unknown,
  attachment: unknown,
  drb?: unknown,
  rest: Partial<Extract<DeclarationChange, { kind: 'workspace' }>> = {},
): SessionCommand =>
  ({
    kind: 'change',
    input: {
      ...base,
      operation: operationId('change-workspace'),
      declaration: {
        kind: 'workspace',
        value,
        workspaceAttachment: attachment,
        ...(drb === undefined ? {} : { drb }),
        attached: [],
        by: PERSON,
        basis: evidence('select'),
        ...rest,
      },
    },
  }) as SessionCommand

describe('the workspace selection: a sixth-family WorkspaceId with its attachment, or neither', () => {
  it('a creation with a legal workspace and a full attachment keeps both through the log', () => {
    const command = createCommand({ workspace: workspace(), workspaceAttachment })
    const decision = decisionOf(command)
    if (decision.kind !== 'entries') throw new Error(JSON.stringify(decision))
    const written = member(member(decision.entries[0]?.payload, 'creation'), 'workspace')
    expect(written).toEqual({ kind: 'string', value: WORKSPACE_TEXT })
    const created = commit(null, command)
    expect(created.creation.workspaceAttachment).toEqual(workspaceAttachment)
    const kept = created.creation.workspace
    expect(kept !== null && workspaceEquals(kept, workspace())).toBe(true)
  })

  const editCreation =
    (key: string, value?: JsonValue) =>
    (payload: JsonValue): JsonValue => {
      if (payload.kind !== 'object') return payload
      return {
        kind: 'object',
        entries: payload.entries.map(entry => {
          if (entry.key !== 'creation' || entry.value.kind !== 'object') return entry
          const rest = entry.value.entries.filter(item => item.key !== key)
          return {
            key: entry.key,
            value: {
              kind: 'object',
              entries: value === undefined ? rest : [...rest, { key, value }],
            },
          }
        }),
      }
    }
  const withoutCreation = (payload: JsonValue): JsonValue =>
    payload.kind === 'object'
      ? { kind: 'object', entries: payload.entries.filter(entry => entry.key !== 'creation') }
      : payload
  const nullCreation = (payload: JsonValue): JsonValue =>
    payload.kind === 'object'
      ? {
          kind: 'object',
          entries: payload.entries.map(entry =>
            entry.key === 'creation' ? { key: entry.key, value: { kind: 'null' } } : entry,
          ),
        }
      : payload
  const revisionOne = (payload: JsonValue): JsonValue =>
    editCreation('workspaceAttachment')(editCreation('workspace', { kind: 'null' })(payload))

  it.each([
    [
      'its workspace text does not parse',
      editCreation('workspace', { kind: 'string', value: 'wsp_not-legal' }),
    ],
    ['it has no creation', withoutCreation],
    ['its creation is null', nullCreation],
    ['its creation has no workspace key', editCreation('workspace')],
    ['its creation has no workspace attachment key', editCreation('workspaceAttachment')],
    ['it is a revision-1 row: a null workspace and no attachment key', revisionOne],
  ])('a creation row is quarantined when %s', (_case, edit) => {
    expect(reduce(null, createdRows(edit))).toEqual({
      kind: 'quarantined',
      diagnostic: expect.any(String),
    })
  })

  it('encoding a creation whose workspace legal-identity did not mint throws', () => {
    const forged = { name: 'WorkspaceId', text: WORKSPACE_TEXT } as unknown as ReturnType<
      typeof workspace
    >
    const entry = {
      kind: 'session.created' as const,
      tenant: access.tenant,
      session: access.session,
      operation: operationId('create'),
      creation: creation({ workspace: forged, workspaceAttachment }),
      items: [],
    }
    expect(() =>
      encodeEntry(entry as unknown as SessionEntry, {
        owner: 'session',
        via: 'direct',
        source: evidence('forged'),
      }),
    ).toThrow(TypeError)
  })

  const account = accountCodec.parse('acc_abcdefghjkmnpqrstvwxyz2345')
  if (!account.ok) throw new Error('the account sample does not parse')
  it.each([
    ['its wire text', WORKSPACE_TEXT],
    ['an identity of another family', account.value],
    [
      'a forged shape that legal-identity did not mint',
      { name: 'WorkspaceId', text: WORKSPACE_TEXT },
    ],
    ['an adoption', adoption('workspace')],
  ])('a creation whose workspace is %s is invalid', (_case, forged) => {
    expect(
      decisionOf(createCommand({ workspace: forged as never, workspaceAttachment }), null, []),
    ).toEqual({
      kind: 'rejected',
      failure: { kind: 'invalid', field: 'creation.workspace', reason: expect.any(String) },
    })
  })

  it.each([
    ['no attachment', null, 'creation.workspaceAttachment'],
    ['a missing attachment key', undefined, 'creation.workspaceAttachment'],
    ['an attachment that is a string', 'host-1:/srv/work', 'creation.workspaceAttachment'],
    ['an attachment that is a number', 7, 'creation.workspaceAttachment'],
    [
      'an empty instance',
      { ...workspaceAttachment, instance: '' },
      'creation.workspaceAttachment.instance',
    ],
    [
      'an instance that is not text',
      { ...workspaceAttachment, instance: 7 },
      'creation.workspaceAttachment.instance',
    ],
    ['an empty basis', { ...workspaceAttachment, basis: '' }, 'creation.workspaceAttachment.basis'],
    [
      'a basis that is not text',
      { ...workspaceAttachment, basis: null },
      'creation.workspaceAttachment.basis',
    ],
  ])('a creation with a workspace and %s is invalid', (_case, attached, field) => {
    expect(
      decisionOf(
        createCommand({ workspace: workspace(), workspaceAttachment: attached as never }),
        null,
        [],
      ),
    ).toEqual({ kind: 'rejected', failure: { kind: 'invalid', field, reason: expect.any(String) } })
  })

  it.each([
    ['an attachment', workspaceAttachment],
    ['a missing attachment key', undefined],
  ])('a creation with no workspace and %s is invalid', (_case, attached) => {
    expect(
      decisionOf(
        createCommand({ workspace: null, workspaceAttachment: attached as never }),
        null,
        [],
      ),
    ).toEqual({
      kind: 'rejected',
      failure: {
        kind: 'invalid',
        field: 'creation.workspaceAttachment',
        reason: expect.any(String),
      },
    })
  })

  it.each([
    ['an empty name', { name: '', basis: evidence('model') }],
    ['incomplete evidence', { name: 'route', basis: { ...evidence('model'), digest: '' } }],
  ])('rejects a creation whose initial model has %s', (_case, initialModelSelection) => {
    expect(decisionOf(createCommand({ initialModelSelection }), null, [])).toMatchObject({
      kind: 'rejected',
      failure: {
        kind: 'invalid',
        field: 'creation.initialModelSelection',
        reason: 'empty name or incomplete evidence',
      },
    })
  })

  it('rejects a non-uniform effort before it can enter the session journal', () => {
    const selection = { name: 'route', basis: evidence('model'), reasoningEffort: 'ultra' as never }
    expect(decisionOf(createCommand({ initialModelSelection: selection }), null, [])).toMatchObject(
      {
        kind: 'rejected',
        failure: {
          kind: 'invalid',
          field: 'creation.initialModelSelection.reasoningEffort',
          reason: 'invalid reasoning effort',
        },
      },
    )
    const created = commit(null, createCommand())
    expect(
      decisionOf(
        {
          kind: 'change',
          input: {
            ...base,
            operation: operationId('select-effort'),
            declaration: { kind: 'model', ...selection },
          },
        },
        created,
      ),
    ).toMatchObject({
      kind: 'rejected',
      failure: { kind: 'invalid', field: 'declaration.reasoningEffort' },
    })
  })

  it('workspace changes use the same validation and valid declarations commit', () => {
    const created = commit(null, createCommand())
    expect(decisionOf(changeWorkspace(WORKSPACE_TEXT, workspaceAttachment), created)).toMatchObject(
      { failure: { kind: 'invalid', field: 'declaration.value' } },
    )
    expect(decisionOf(changeWorkspace(workspace(), null), created)).toMatchObject({
      failure: { kind: 'invalid', field: 'declaration.workspaceAttachment' },
    })
    expect(
      decisionOf(changeWorkspace(workspace(), { ...workspaceAttachment, basis: '' }), created),
    ).toMatchObject({
      failure: { kind: 'invalid', field: 'declaration.workspaceAttachment.basis' },
    })
    expect(decisionOf(changeWorkspace(null, workspaceAttachment), created)).toMatchObject({
      failure: { kind: 'invalid', field: 'declaration.workspaceAttachment' },
    })
    for (const legal of [
      changeWorkspace(workspace(), workspaceAttachment),
      changeWorkspace(null, null),
      {
        kind: 'change',
        input: {
          ...base,
          operation: operationId('change-model'),
          declaration: { kind: 'model', name: 'other-model', basis: evidence('model') },
        },
      } satisfies SessionCommand,
    ])
      expect(decisionOf(legal, created)).toMatchObject({
        kind: 'entries',
      })
  })
})

const changeLoop = (name: unknown, authorization: unknown = evidence('loop')): SessionCommand =>
  ({
    kind: 'change',
    input: {
      ...base,
      operation: operationId(`change-loop-${String(name)}`),
      declaration: { kind: 'loop', name, authorization },
    },
  }) as SessionCommand

const changeModel = (name: string): SessionCommand => ({
  kind: 'change',
  input: {
    ...base,
    operation: operationId(`change-model-${name}`),
    declaration: { kind: 'model', name, basis: evidence('model') },
  },
})

const NONE = { kind: 'none' }
const named = (name: string) => ({ kind: 'named', name })

describe('the loop a session has selected', () => {
  it('is none until one is selected, then the last selection; default clears it', () => {
    const created = commit(null, createCommand())
    expect(loopSelection(created)).toEqual(NONE)
    const chosen = commit(created, changeLoop('careful'))
    expect(loopSelection(chosen)).toEqual(named('careful'))
    const again = commit(chosen, changeLoop('planner'))
    expect(loopSelection(again)).toEqual(named('planner'))
    expect(loopSelection(commit(again, changeLoop(null)))).toEqual(NONE)
  })

  it('is read from the loop changes alone, whatever else changed', () => {
    const created = commit(null, createCommand())
    expect(loopSelection(commit(created, changeModel('other-model')))).toEqual(NONE)
    const chosen = commit(created, changeLoop('careful'))
    expect(loopSelection(commit(chosen, changeModel('other-model')))).toEqual(named('careful'))
  })

  it('is written as its own entry, and leaves the declarations revision alone', () => {
    const created = commit(null, createCommand())
    const decision = decisionOf(changeLoop('careful'), created)
    if (decision.kind !== 'entries') throw new Error(JSON.stringify(decision))
    expect(decision.entries.map(entry => entry.kind)).toEqual(['session.loop-selected'])
    expect(commit(created, changeLoop('careful')).revisions.declarations).toBe(
      created.revisions.declarations,
    )
  })

  it('refuses an empty name or a choice without evidence, and keeps the selection', () => {
    const chosen = commit(commit(null, createCommand()), changeLoop('careful'))
    expect(decisionOf(changeLoop(''), chosen)).toMatchObject({
      kind: 'rejected',
      failure: { kind: 'invalid', field: 'declaration.name', reason: 'empty loop selection' },
    })
    expect(decisionOf(changeModel(''), chosen)).toMatchObject({
      failure: { kind: 'invalid', field: 'declaration.name', reason: 'empty model selection' },
    })
    expect(
      decisionOf(changeLoop('planner', { ...evidence('loop'), digest: '' }), chosen),
    ).toMatchObject({
      kind: 'rejected',
      failure: { kind: 'invalid', field: 'declaration' },
    })
    expect(loopSelection(chosen)).toEqual(named('careful'))
  })
})

describe('the loop selection a loop reads: the one now and the one before the last reselection (C103)', () => {
  const careful = { name: 'careful', basis: evidence('loop') }
  const pair = (current: unknown, previous: unknown) => ({ current, previous })

  it('steps back one reselection at a time, and none before any', () => {
    expect(loopSelections(commit(null, createCommand()))).toEqual(pair(NONE, NONE))
    const created = commit(null, createCommand({ initialLoop: careful }))
    expect(loopSelections(created)).toEqual(pair(named('careful'), NONE))
    const chosen = commit(created, changeLoop('planner'))
    expect(loopSelections(chosen)).toEqual(pair(named('planner'), named('careful')))
    const live = commit(chosen, changeLoop('live'))
    expect(loopSelections(live)).toEqual(pair(named('live'), named('planner')))
    const cleared = commit(live, changeLoop(null))
    expect(loopSelections(cleared)).toEqual(pair(NONE, named('live')))
    expect(loopSelectionBlock(cleared)).toEqual({ current: null, previous: 'live' })
    expect(LOOP_SELECTION_BLOCK).toBe('session.loop-selection')
  })

  it('reads a graph the session was created with by its digest', () => {
    const graph = JSON.parse('{"nodes":{},"start":"take","vars":{}}') as JsonValue
    const digest = loopGraphDigest(graph)
    const created = commit(null, {
      kind: 'create',
      input: {
        ...base,
        operation: operationId('create'),
        creation: creation({ initialLoop: { digest, basis: evidence('loop') } } as never),
        loopGraph: graph,
      },
    } as SessionCommand)
    expect(loopSelections(created)).toEqual(pair({ kind: 'graph', digest }, NONE))
    expect(loopSelectionBlock(created)).toEqual({ current: digest, previous: null })
  })

  it('is, before the last reselection, what the session selected without it', () => {
    const step = fc.oneof(
      fc.constantFrom('a', 'b', 'live', null).map(name => ({ loop: name })),
      fc.constantFrom('m1', 'm2').map(model => ({ model })),
    )
    const script = fc.record({
      initial: fc.option(fc.constantFrom('a', 'b'), { nil: undefined }),
      steps: fc.array(step, { maxLength: 6 }),
    })
    const seen = new Set<string>()
    const replay = (initial: string | undefined, steps: readonly Record<string, unknown>[]) => {
      const loop = initial === undefined ? {} : { initialLoop: { ...careful, name: initial } }
      let snapshot = commit(null, createCommand(loop))
      for (const [at, one] of steps.entries()) {
        const operation = operationId(`step-${at}`)
        const declaration =
          'loop' in one
            ? { kind: 'loop', name: one.loop, authorization: evidence('loop') }
            : { kind: 'model', name: one.model, basis: evidence('model') }
        snapshot = commit(snapshot, {
          kind: 'change',
          input: { ...base, operation, declaration },
        } as SessionCommand)
      }
      return snapshot
    }
    fc.assert(
      fc.property(script, ({ initial, steps }) => {
        seen.add(JSON.stringify({ initial, steps }))
        const now = replay(initial, steps)
        const last = steps.findLastIndex(one => 'loop' in one)
        const without = last === -1 ? null : replay(initial, steps.toSpliced(last, 1))
        expect(loopSelections(now)).toEqual({
          current: loopSelection(now),
          previous: without === null ? NONE : loopSelection(without),
        })
      }),
      { numRuns: 100 },
    )
    console.info(`loop selections: ${seen.size} distinct scripts`)
    expect(seen.size).toBeGreaterThan(50)
  })
})

describe('the loop a session is created with (SE-45)', () => {
  const careful = { name: 'careful', basis: evidence('loop') }

  it('is the selection until the session selects another; a cleared selection does not fall back to it', () => {
    const created = commit(null, createCommand({ initialLoop: careful }))
    expect(loopSelection(created)).toEqual(named('careful'))
    expect(loopSelection(commit(created, changeModel('other-model')))).toEqual(named('careful'))
    const again = commit(created, changeLoop('planner'))
    expect(loopSelection(again)).toEqual(named('planner'))
    expect(loopSelection(commit(again, changeLoop(null)))).toEqual(NONE)
    expect(loopSelection(commit(created, changeLoop(null)))).toEqual(NONE)
  })

  it.each([
    ['an empty name', { ...careful, name: '' }],
    [
      'a judgment without complete evidence',
      { ...careful, basis: { ...careful.basis, digest: '' } },
    ],
  ])(
    'is refused with %s: the creation says which loop it carries and by which judgment',
    (_case, initialLoop) => {
      expect(decisionOf(createCommand({ initialLoop }), null, [])).toMatchObject({
        kind: 'rejected',
        failure: {
          kind: 'invalid',
          field: 'creation.initialLoop',
          reason: 'empty name or incomplete evidence',
        },
      })
    },
  )
})

describe('a graph handed in with the creation (C304)', () => {
  // The digest is the SHA-256 of the graph written with its keys in order; worked out by hand here.
  const text = '{"nodes":{"take":{"kind":"take"}},"start":"take","vars":{}}'
  const graph = JSON.parse(text) as JsonValue
  const another = JSON.parse(text.replace('"start":"take"', '"start":"other"')) as JsonValue
  const digest = `sha256:${createHash('sha256').update(text).digest('hex')}`
  const handed = { digest, basis: evidence('loop') }
  const careful = { name: 'careful', basis: evidence('loop') }
  const creating = (initialLoop: unknown, loopGraph?: unknown): SessionCommand =>
    ({
      kind: 'create',
      input: {
        ...base,
        operation: operationId('create'),
        creation: creation({ initialLoop } as never),
        ...(loopGraph === undefined ? {} : { loopGraph }),
      },
    }) as SessionCommand
  const refusal = (field: string, reason: string) => ({
    kind: 'rejected',
    failure: { kind: 'invalid', field, reason },
  })

  it('reads as one text: the digest, as a name reads as the name and none as null', () => {
    expect(loopSelectionText({ kind: 'graph', digest })).toBe(digest)
    expect(loopSelectionText({ kind: 'named', name: 'careful' })).toBe('careful')
    expect(loopSelectionText({ kind: 'none' })).toBeNull()
  })

  it('is selected by its digest', () => {
    expect(loopSelection(commit(null, creating(handed, graph)))).toEqual({ kind: 'graph', digest })
  })

  it('passes intake with the very graph its digest names, and only so', () => {
    expect(handedGraphProblem(handed, graph)).toBeNull()
    expect(handedGraphProblem(undefined, undefined)).toBeNull()
    expect(handedGraphProblem(careful, undefined)).toBeNull()
  })

  it.each([
    ['the graph is not handed in', handed, undefined, 'the graph the loop names is not handed in'],
    ['another graph is handed in', handed, another, 'the graph differs from its digest'],
    ['no loop names the graph', undefined, graph, 'no loop of the creation names the graph'],
    ['a named loop is beside it', careful, graph, 'no loop of the creation names the graph'],
  ])('is turned away at intake when %s', (_case, initialLoop, loopGraph, reason) => {
    expect(handedGraphProblem(initialLoop as never, loopGraph)).toEqual({
      field: 'loopGraph',
      reason,
    })
  })

  it.each([
    [
      'the judgment has no complete evidence',
      { digest, basis: { ...handed.basis, digest: '' } },
      'empty digest or incomplete evidence',
    ],
    [
      'the digest is empty',
      { digest: '', basis: handed.basis },
      'empty digest or incomplete evidence',
    ],
    ['it names a loop and a graph both', { ...handed, name: 'careful' }, 'both a name and a graph'],
  ])('is refused as recorded when %s', (_case, initialLoop, reason) => {
    expect(decisionOf(creating(initialLoop, graph), null, [])).toMatchObject(
      refusal('creation.initialLoop', reason),
    )
  })

  it('keeps the session on its graph: selecting a loop, or clearing it, is refused', () => {
    const created = commit(null, creating(handed, graph))
    for (const name of ['careful', null])
      expect(decisionOf(changeLoop(name), created)).toMatchObject(
        refusal('declaration', 'the session runs the graph it was created with'),
      )
    expect(decisionOf(changeModel('other-model'), created)).toMatchObject({ kind: 'entries' })
    expect(loopSelection(created)).toEqual({ kind: 'graph', digest })
  })
})

describe('the workspace a session stands at', () => {
  const other = () => testingWorkspace('wsp_00000000000000000000000002')
  const elsewhere = { instance: 'host-1:/srv/other', basis: 'unpinned' }
  const NEVER = { kind: 'none', why: 'never' }
  const entriesOf = (command: SessionCommand, previous: WorkSnapshot) => {
    const decision = decisionOf(command, previous)
    if (decision.kind !== 'entries') throw new Error(JSON.stringify(decision))
    return decision.entries.length
  }

  it('is none for a session created without one', () => {
    expect(selectedResource(commit(null, createCommand()))).toEqual(NEVER)
  })

  it('is what it was created with, then its last change, and none once it is taken away', () => {
    const created = commit(null, createCommand({ workspace: workspace(), workspaceAttachment }))
    expect(selectedResource(created)).toEqual({
      kind: 'workspace',
      workspace: workspace(),
      attachment: workspaceAttachment,
    })
    const moved = commit(created, changeWorkspace(other(), elsewhere))
    const there = { kind: 'workspace', workspace: other(), attachment: elsewhere }
    expect(selectedResource(moved)).toEqual(there)
    expect(moved.revisions.workspace).toBe('1')
    // A later change of another kind is not a change of the workspace.
    const remodelled = commit(moved, {
      kind: 'change',
      input: {
        ...base,
        operation: operationId('change-model-after-workspace'),
        declaration: { kind: 'model', name: 'other-model', basis: evidence('model') },
      },
    })
    expect(remodelled.changes?.at(-1)?.kind).toBe('model')
    expect(selectedResource(remodelled)).toEqual(there)
    const cleared = commit(moved, changeWorkspace(null, null))
    expect(selectedResource(cleared)).toEqual({ kind: 'none', why: 'opted-out' })
    expect(cleared.revisions.workspace).toBe('2')
  })

  it('stands at a DRB in place of a workspace: created with it, changed to it, and away from it', () => {
    const drb = { drb: 'drb_1', basis: 'in-use@3' }
    const created = commit(null, createCommand({ drb }))
    expect(selectedResource(created)).toEqual({ kind: 'drb', ...drb })
    const attached = commit(created, changeWorkspace(workspace(), workspaceAttachment))
    expect(selectedResource(attached)).toEqual({
      kind: 'workspace',
      workspace: workspace(),
      attachment: workspaceAttachment,
    })
    const other = { drb: 'drb_2', basis: 'in-use@1' }
    const reselected = commit(attached, changeWorkspace(null, null, other))
    expect(selectedResource(reselected)).toEqual({ kind: 'drb', ...other })
    expect(reselected.revisions.workspace).toBe('2')
    expect(workspaceGeneration(reselected)).toBe('2')
    const away = commit(reselected, changeWorkspace(null, null))
    expect(selectedResource(away)).toEqual({ kind: 'none', why: 'opted-out' })
  })

  it('refuses a DRB selected with a workspace, and one without its identity or its basis', () => {
    const none = commit(null, createCommand())
    const both = changeWorkspace(workspace(), workspaceAttachment, { drb: 'drb_1', basis: 'b' })
    expect(decisionOf(both, none)).toMatchObject({
      kind: 'rejected',
      failure: {
        kind: 'invalid',
        field: 'declaration.drb',
        reason: 'a DRB selected with a workspace',
      },
    })
    for (const [drb, field] of [
      [{ drb: '', basis: 'b' }, 'declaration.drb.drb'],
      [{ drb: 'drb_1', basis: '' }, 'declaration.drb.basis'],
      [{ drb: 'drb_1' }, 'declaration.drb.basis'],
      ['drb_1', 'declaration.drb'],
    ] as const)
      expect(decisionOf(changeWorkspace(null, null, drb), none), field).toMatchObject({
        kind: 'rejected',
        failure: { kind: 'invalid', field },
      })
    expect(decisionOf(createCommand({ drb: { drb: 'drb_1', basis: '' } }))).toMatchObject({
      kind: 'rejected',
      failure: { kind: 'invalid', field: 'creation.drb.basis' },
    })
    expect(
      decisionOf(
        createCommand({
          workspace: workspace(),
          workspaceAttachment,
          drb: { drb: 'd', basis: 'b' },
        }),
      ),
    ).toMatchObject({ kind: 'rejected', failure: { kind: 'invalid', field: 'creation.drb' } })
    expect(selectedResource(none)).toEqual(NEVER)
  })

  it('says field and reason of each refusal of a selection, in a creation and in a change', () => {
    const none = commit(null, createCommand())
    const badWorkspace = { name: 'WorkspaceId', text: WORKSPACE_TEXT }
    const table: readonly (readonly [unknown, unknown, unknown, string, string])[] = [
      [workspace(), undefined, undefined, 'workspaceAttachment', 'the field is missing'],
      [null, undefined, undefined, 'workspaceAttachment', 'the field is missing'],
      [
        null,
        workspaceAttachment,
        undefined,
        'workspaceAttachment',
        'an attachment without a workspace',
      ],
      [badWorkspace, workspaceAttachment, undefined, 'workspace', 'not a legal WorkspaceId'],
      [
        workspace(),
        null,
        undefined,
        'workspaceAttachment',
        'a workspace without an attachment object',
      ],
      [
        workspace(),
        'host-1',
        undefined,
        'workspaceAttachment',
        'a workspace without an attachment object',
      ],
      [
        workspace(),
        { ...workspaceAttachment, instance: 7 },
        undefined,
        'workspaceAttachment.instance',
        'type',
      ],
      [
        workspace(),
        { ...workspaceAttachment, basis: '' },
        undefined,
        'workspaceAttachment.basis',
        'empty',
      ],
      [null, null, null, 'drb', 'not a selected DRB'],
      [null, null, 'drb_1', 'drb', 'not a selected DRB'],
      [null, null, { drb: 7, basis: 'b' }, 'drb.drb', 'type'],
      [null, null, { drb: 'drb_1', basis: '' }, 'drb.basis', 'empty'],
    ]
    for (const [value, attached, drb, field, reason] of table) {
      const failure = (prefix: string, suffix = field) => ({
        kind: 'rejected',
        failure: { kind: 'invalid', field: `${prefix}.${suffix}`, reason },
      })
      expect(decisionOf(changeWorkspace(value, attached, drb), none)).toEqual(
        failure('declaration', field === 'workspace' ? 'value' : field),
      )
      if (value === badWorkspace) continue
      expect(
        decisionOf(
          createCommand({
            workspace: value as never,
            workspaceAttachment: attached as never,
            drb: drb as never,
          }),
        ),
      ).toEqual(failure('creation'))
    }
  })

  const EMPTIED = { emptied: true } as const
  const named = (name: string, writable = true): AttachedWorkspace => ({
    workspace: WORKSPACE_TEXT,
    instance: `i-${name}`,
    name,
    writable,
  })
  const [shop, docs] = [named('shop'), named('docs')]
  const inDrb = (attached: readonly AttachedWorkspace[], drb = 'drb_1', basis = 'in-use@1') =>
    changeWorkspace(null, null, { drb, basis }, { attached })
  const inShop = () =>
    changeWorkspace(workspace(), workspaceAttachment, undefined, { attached: [shop] })
  const changeOf = (command: SessionCommand, previous: WorkSnapshot) => {
    const decision = decisionOf(command, previous)
    if (decision.kind !== 'entries') throw new Error(JSON.stringify(decision))
    const entry = decision.entries[0]
    const decoded = entry === undefined ? undefined : decodeEntry(entry as never)
    return decoded !== undefined && 'ok' in decoded ? decoded.ok : decoded
  }

  it('is one entry when it moves the session, and none when the session stands there already, whatever evidence comes with it', () => {
    const start = commit(null, createCommand())
    const again = { ...workspaceAttachment, basis: 'git:later' }
    const places: readonly (readonly [string, readonly SessionCommand[]])[] = [
      ['nothing', [changeWorkspace(null, null)]],
      ['all taken away', [changeWorkspace(null, null, undefined, EMPTIED)]],
      [
        'a workspace',
        [inShop(), changeWorkspace(workspace(), again, undefined, { attached: [shop] })],
      ],
      ['another instance of it', [changeWorkspace(workspace(), elsewhere)]],
      ['another workspace', [changeWorkspace(other(), workspaceAttachment)]],
      ['a DRB', [inDrb([shop, docs]), inDrb([shop, docs], 'drb_1', 'in-use@2')]],
      ['another DRB', [inDrb([shop, docs], 'drb_2')]],
    ]
    for (const [from, reached] of places) {
      const stands = from === 'nothing' ? start : commit(start, reached[0]!)
      for (const [to, commands] of places)
        for (const command of commands)
          expect([from, to, entriesOf(command, stands)]).toEqual([from, to, from === to ? 0 : 1])
    }
    expect(entriesOf(changeWorkspace(null, null), start)).toBe(0)
    expect(entriesOf(changeWorkspace(null, null, undefined, EMPTIED), start)).toBe(1)
  })

  it('is one entry when the DRB the session stays at brings other workspaces, another order, or one that is read only now', () => {
    const stands = commit(commit(null, createCommand()), inDrb([shop, docs]))
    const renamed = { ...docs, name: 'manual' }
    const elsewhereNamed = { ...docs, workspace: other().text }
    for (const attached of [
      [shop],
      [docs, shop],
      [shop, named('docs', false)],
      [shop, renamed],
      [shop, elsewhereNamed],
      [],
    ])
      expect(entriesOf(inDrb(attached), stands)).toBe(1)
  })

  it('stays where it is when the workspace it stands at is chosen again under another name', () => {
    const stands = commit(commit(null, createCommand()), inShop())
    const again = { attached: [{ ...shop, name: 'the shop' }] }
    expect(
      entriesOf(changeWorkspace(workspace(), workspaceAttachment, undefined, again), stands),
    ).toBe(0)
  })

  it('lists each workspace attached once, the main one first', () => {
    const notes = { ...named('notes'), workspace: other().text }
    const stands = commit(commit(null, createCommand()), inDrb([shop, notes, docs]))
    expect(listedWorkspaces(stands)).toEqual([
      { workspace: WORKSPACE_TEXT, name: 'shop' },
      { workspace: other().text, name: 'notes' },
    ])
  })

  it('keeps a workspace that did not answer in its place and marks it; whether it answers does not move the session', () => {
    const silent: AttachedWorkspace = { ...docs, name: 'the manual', unread: true }
    const start = commit(null, createCommand())
    expect(changeOf(inDrb([shop, silent]), start)).toMatchObject({ attached: [shop, silent] })
    const stands = commit(start, inDrb([shop, docs]))
    expect(entriesOf(inDrb([shop, silent]), stands)).toBe(0)
    expect(entriesOf(inDrb([shop, docs]), commit(start, inDrb([shop, silent])))).toBe(0)
    const below = { ...docs, subdirectory: 'drafts' }
    for (const attached of [
      [silent, shop],
      [shop],
      [shop, { ...silent, instance: 'i-other' }],
      [shop, below],
    ])
      expect(entriesOf(inDrb(attached), stands)).toBe(1)
  })

  it('tells nothing selected so far, a person who works without one, and all taken away apart; only a creation or a change says which', () => {
    const start = commit(null, createCommand())
    expect(selectedResource(start)).toEqual(NEVER)
    expect(selectedResource(commit(null, createCommand(EMPTIED)))).toEqual({
      kind: 'none',
      why: 'emptied',
    })
    const emptied = commit(commit(start, inShop()), changeWorkspace(null, null, undefined, EMPTIED))
    expect(selectedResource(emptied)).toEqual({ kind: 'none', why: 'emptied' })
    expect(selectedResource(commit(emptied, changeWorkspace(null, null)))).toEqual({
      kind: 'none',
      why: 'opted-out',
    })
    expect(selectedResource(commit(emptied, inShop()))).toMatchObject({ kind: 'workspace' })
  })

  it('keeps in its entry the workspaces before and after it, who made it and whether a Run was going', () => {
    const start = commit(
      null,
      createCommand({ workspace: workspace(), workspaceAttachment, attached: [shop] }),
    )
    expect(attachedWorkspaces(start)).toEqual([shop])
    const toBoth = changeOf(inDrb([shop, docs]), start)
    expect(toBoth).toMatchObject({
      kind: 'session.workspace-changed',
      drb: { drb: 'drb_1' },
      attached: [shop, docs],
      attachedBefore: [shop],
      by: PERSON,
      duringRun: false,
    })
    expect(toBoth).not.toHaveProperty('emptied')
    const both = commit(start, inDrb([shop, docs]))
    expect(attachedWorkspaces(both)).toEqual([shop, docs])
    const running = { ...both, run: { kind: 'active' } } as unknown as WorkSnapshot
    const away = changeWorkspace(null, null, undefined, { ...EMPTIED, by: AGENT })
    expect(changeOf(away, running)).toMatchObject({
      workspace: null,
      emptied: true,
      attached: [],
      attachedBefore: [shop, docs],
      by: AGENT,
      duringRun: true,
    })
    expect(attachedWorkspaces(commit(both, away))).toEqual([])
    const elsewhereBy = { who: 'agent', session: 'another' } as const
    const told = changeWorkspace(null, null, { drb: 'drb_1', basis: 'b' }, { by: elsewhereBy })
    expect(changeOf(told, both)).toMatchObject({
      attachedBefore: [shop, docs],
      attached: [],
      by: elsewhereBy,
    })
  })

  it('keeps what a person let go of, though the session stands where it did; nobody else lets go of anything', () => {
    const both = commit(commit(null, createCommand()), inDrb([shop, docs]))
    const frees = [{ mark: 'drb_1/m1#2', allows: '/docs' }]
    const drb = { drb: 'drb_1', basis: 'in-use@1' }
    const asked = (by: typeof PERSON | typeof AGENT) =>
      changeWorkspace(null, null, drb, { attached: [shop, docs], by, frees })
    expect(entriesOf(asked(PERSON), both)).toBe(1)
    expect(changeOf(asked(PERSON), both)).toMatchObject({ frees })
    expect(commit(both, asked(PERSON)).changes?.at(-1)).toMatchObject({ frees })
    const refused = decisionOf(asked(AGENT), both)
    expect(refused).toMatchObject({
      kind: 'rejected',
      failure: { kind: 'invalid', field: 'declaration.frees' },
    })
  })

  it('that were never written down are not read as none: the workspace selected is told by its identity, the ones of a DRB are not known; the same selection made again writes them down', () => {
    const drb = { drb: 'drb_1', basis: 'in-use@1' }
    const inOld = commit(null, createCommand({ workspace: workspace(), workspaceAttachment }))
    expect(listedWorkspaces(inOld)).toEqual([{ workspace: WORKSPACE_TEXT, name: null }])
    expect(changeOf(inShop(), inOld)).toMatchObject({
      attached: [shop],
      attachedBefore: [
        {
          workspace: WORKSPACE_TEXT,
          instance: workspaceAttachment.instance,
          writable: true,
          unread: true,
        },
      ],
    })
    const oldDrb = commit(null, createCommand({ drb }))
    expect(attachedWorkspaces(oldDrb)).toBeNull()
    expect(listedWorkspaces(oldDrb)).toBeNull()
    expect(changeOf(inDrb([]), oldDrb)).not.toHaveProperty('attachedBefore')
    for (const [old, again, names] of [
      [inOld, inShop(), ['shop']],
      [oldDrb, inDrb([shop, docs]), ['shop']],
      [oldDrb, inDrb([]), []],
    ] as const) {
      const written = commit(old, again)
      expect(listedWorkspaces(written)?.map(each => each.name)).toEqual(names)
      expect(entriesOf(again, written)).toBe(0)
    }
    for (const nowhere of [createCommand(), createCommand(EMPTIED)])
      expect(listedWorkspaces(commit(null, nowhere))).toEqual([])
  })

  it('is refused as changed when the session stands elsewhere than the one who asks saw, and nothing is written', () => {
    const never = commit(null, createCommand())
    const atShop = commit(never, inShop())
    const atDrb = commit(atShop, inDrb([docs]))
    const emptied = commit(atShop, changeWorkspace(null, null, undefined, EMPTIED))
    const optedOut = commit(atShop, changeWorkspace(null, null))
    const shopSeen = {
      kind: 'workspace',
      workspace: WORKSPACE_TEXT,
      instance: workspaceAttachment.instance,
    } as const
    const views = [
      [never, { kind: 'none', emptied: false }],
      [atShop, shopSeen],
      [atDrb, { kind: 'drb', drb: 'drb_1' }],
      [emptied, { kind: 'none', emptied: true }],
    ] as const
    for (const [at, snapshot] of [never, atShop, atDrb, emptied].entries())
      for (const [seenAt, [, seen]] of views.entries()) {
        const asked = decisionOf(
          changeWorkspace(other(), workspaceAttachment, undefined, { seen }),
          snapshot,
        )
        expect(asked.kind === 'rejected' ? asked.failure : 'taken').toEqual(
          at === seenAt ? 'taken' : { kind: 'changed', revision: snapshot.revision },
        )
      }
    expect(
      decisionOf(
        changeWorkspace(other(), workspaceAttachment, undefined, { seen: views[0][1] }),
        optedOut,
      ),
    ).toMatchObject({ kind: 'entries' })
    for (const [snapshot, seen] of [
      [atShop, { ...shopSeen, instance: elsewhere.instance }],
      [atShop, { ...shopSeen, workspace: other().text }],
      [atDrb, { kind: 'drb', drb: 'drb_2' }],
    ] as const)
      expect(decisionOf(changeWorkspace(null, null, undefined, { seen }), snapshot)).toEqual({
        kind: 'rejected',
        failure: { kind: 'changed', revision: snapshot.revision },
      })
  })

  it('is refused when an agent would work without a workspace, when what is selected contradicts what is attached, and in an archived session', () => {
    const start = commit(commit(null, createCommand()), inShop())
    const invalid = (field: string, reason: string) => ({
      kind: 'rejected',
      failure: { kind: 'invalid', field, reason },
    })
    expect(decisionOf(changeWorkspace(null, null, undefined, { by: AGENT }), start)).toEqual(
      invalid('declaration.by', 'only a person chooses to work without a workspace'),
    )
    const contradiction = 'what a session selected was not all taken away'
    for (const command of [
      changeWorkspace(other(), workspaceAttachment, undefined, EMPTIED),
      changeWorkspace(null, null, { drb: 'drb_1', basis: 'b' }, EMPTIED),
    ])
      expect(decisionOf(command, start)).toEqual(invalid('declaration', contradiction))
    expect(
      decisionOf(createCommand({ workspace: workspace(), workspaceAttachment, ...EMPTIED })),
    ).toEqual(invalid('creation', contradiction))
    const loose = 'workspaces attached to a session that selects nothing'
    expect(
      decisionOf(changeWorkspace(null, null, undefined, { ...EMPTIED, attached: [shop] }), start),
    ).toEqual(invalid('declaration', loose))
    expect(decisionOf(createCommand({ attached: [shop] }))).toEqual(invalid('creation', loose))

    const archived = { ...start, lifecycle: 'archived' } as WorkSnapshot
    for (const command of [inShop(), inDrb([docs]), changeWorkspace(null, null)])
      expect(decisionOf(command, archived)).toEqual({
        kind: 'rejected',
        failure: { kind: 'archived' },
      })
  })
})

describe('resolveOperation and the recall of decide', () => {
  it('recalls the same intent and conflicts on another', () => {
    const created = commit(null, createCommand())
    const receipt = {
      operation: operationId('create'),
      revision: created.revision,
      first: '1' as HistoryEntry['id'],
      last: '1' as HistoryEntry['id'],
      recovered: false,
      source: evidence('receipt'),
    }
    const digest = 'd1'
    expect(resolveOperation(null, operationId('create'), digest)).toEqual({ kind: 'new' })
    expect(
      resolveOperation(
        { operation: operationId('create'), digest, receipt },
        operationId('create'),
        digest,
      ),
    ).toEqual({ kind: 'recovered', receipt })
    expect(
      resolveOperation(
        { operation: operationId('create'), digest, receipt },
        operationId('create'),
        'd2',
      ),
    ).toEqual({ kind: 'conflict', operation: operationId('create') })
  })

  it('derives the same operation from the same elements and another from other elements', () => {
    const a = deriveSessionOperation({
      kind: 'startRun',
      session: access.session,
      first: 'input-1' as never,
      predecessor: null,
    })
    const b = deriveSessionOperation({
      kind: 'startRun',
      session: access.session,
      first: 'input-1' as never,
      predecessor: null,
    })
    const c = deriveSessionOperation({
      kind: 'startRun',
      session: access.session,
      first: 'input-2' as never,
      predecessor: null,
    })
    expect(a).toBe(b)
    expect(a).not.toBe(c)
    expect(a).toMatch(/^sop_[0-9a-f]{64}$/u)
    const fact = deriveSessionOperation({
      kind: 'fact',
      fact: {
        kind: 'input-handover',
        execution: 'e',
        input: 'input-1' as never,
        result: { kind: 'accepted', receipt: evidence('r1') },
      },
    })
    const sameFact = deriveSessionOperation({
      kind: 'fact',
      fact: {
        kind: 'input-handover',
        execution: 'e',
        input: 'input-1' as never,
        result: { kind: 'rejected', reason: 'x', rejection: evidence('r2') },
      },
    })
    expect(fact).toBe(sameFact)
    expect(
      deriveDriveOperation({ kind: 'submit', execution: 'e', input: 'input-1' as never }),
    ).toMatch(/^dop_/u)
  })

  it('gives each readback of one scope release its own operation, and the same readback the same one', () => {
    const readback = (record: string, revision: string, dispositions: readonly string[]) =>
      deriveSessionOperation({
        kind: 'fact',
        fact: {
          kind: 'scope-release',
          archive: operationId('archive'),
          scope: 'session-scope:a',
          dispositions: dispositions as never,
          source: { owner: 'release', record, revision, digest: `sha256:${revision}` },
        },
      })
    const pending = readback('task/scope', 'r1', ['pending'])
    expect(readback('task/scope', 'r1', ['pending'])).toBe(pending)
    expect(readback('task/scope', 'r2', ['released'])).not.toBe(pending)
    expect(readback('other/scope', 'r1', ['pending'])).not.toBe(pending)
  })
})

describe('reduce', () => {
  it('quarantines an unknown kind, a gap in revisions and a batch that does not start with the creation', () => {
    const created = commit(null, createCommand())
    const unknown: CommittedBatch = {
      revision: '2' as never,
      entries: [
        {
          id: '2' as never,
          revision: '2' as never,
          kind: 'session.exotic',
          schema: created.interpreter,
          payload: { kind: 'object', entries: [] },
          origin: { owner: 'session', via: null, source: evidence('x') },
        },
      ],
    }
    expect(reduce(created, unknown)).toEqual({
      kind: 'quarantined',
      diagnostic: expect.stringContaining('session.exotic'),
    })
    expect(reduce(created, { ...unknown, revision: '4' as never })).toMatchObject({
      kind: 'quarantined',
    })
    expect(reduce(null, unknown)).toMatchObject({ kind: 'quarantined' })
    expect(reduce(created, { revision: created.revision, entries: [] })).toMatchObject({
      kind: 'quarantined',
    })
  })
})

describe('the pure judgments at their edges', () => {
  const dormant = () => commit(null, createCommand())
  const accepted = () =>
    commit(dormant(), {
      kind: 'accept',
      input: { ...base, operation: operationId('accept'), value: ordinaryInput('input-1') },
    })
  const started = () =>
    commit(accepted(), {
      kind: 'startRun',
      input: {
        ...base,
        operation: operationId('start'),
        entry: 'interactive',
        candidate: creation().definition.candidate,
        instance: { owner: 'agent', id: 'i' },
      },
    })

  it('routeInput queues for the next Run while no Run is unfinished, and for the current one while one is', () => {
    expect(routeInput(dormant(), ordinaryInput('a'))).toEqual({
      kind: 'queue',
      destination: 'next-run',
    })
    expect(routeInput(started(), ordinaryInput('b'))).toEqual({
      kind: 'queue',
      destination: 'current-run',
    })
    expect(routeInput({ ...dormant(), lifecycle: 'archived' }, ordinaryInput('c'))).toEqual({
      kind: 'rejected',
      reason: 'archived',
    })
    const frozen = {
      ...dormant(),
      frozen: {
        cause: 'tool-shape-lost' as const,
        capability: 'probe',
        evidence: evidence('f'),
        commit: evidence('c'),
      },
    }
    expect(routeInput(frozen, ordinaryInput('d'))).toEqual({ kind: 'rejected', reason: 'frozen' })
    expect(
      routeInput(dormant(), {
        kind: 'card-decision',
        card: evidence('card'),
        decision: evidence('dec'),
        destination: evidence('dest'),
      }),
    ).toEqual({ kind: 'card', destination: evidence('dest') })
  })

  it('judgeAdvance refuses a stale attempt, a changed revision and a terminal Run', () => {
    const active = started()
    if (active.run.kind !== 'active' || active.run.advance === null) throw new Error('no advance')
    const { advance } = active.run
    expect(
      judgeAdvance(active, {
        kind: 'attempt',
        advance,
        expected: expectedRevision(active, 'release'),
      }),
    ).toEqual({
      kind: 'ok',
    })
    expect(judgeAdvance(active, { kind: 'attempt', advance, expected: '0' as never })).toEqual({
      kind: 'changed',
      revision: expectedRevision(active, 'release'),
    })
    expect(
      judgeAdvance(active, {
        kind: 'attempt',
        advance: { ...advance, attempt: 'other' as never },
        expected: expectedRevision(active, 'release'),
      }),
    ).toEqual({ kind: 'stale-advance', current: advance })
    expect(
      judgeAdvance(active, { kind: 'participation', execution: 'other', joint: 'message' }),
    ).toEqual({ kind: 'stale-advance', current: advance })
    expect(
      judgeAdvance(dormant(), { kind: 'participation', execution: 'x', joint: 'message' }),
    ).toEqual({ kind: 'stale-advance', current: null })
    const ended = commit(active, {
      kind: 'finishRun',
      input: {
        ...base,
        operation: operationId('finish'),
        run: advance.run,
        expected: expectedRevision(active, 'finishRun'),
        bounded: { kind: 'uninterpretable', evidence: evidence('u') },
      },
    })
    expect(ended.run).toMatchObject({ kind: 'terminal', terminal: { outcome: 'failed' } })
    expect(ended.lifecycle).toBe('dormant')
    expect(
      judgeAdvance(ended, {
        kind: 'bounded',
        run: advance.run,
        expected: ended.revision,
        basis: { kind: 'uninterpretable', evidence: evidence('u') },
      }),
    ).toMatchObject({ kind: 'terminal' })
  })

  it('judgeCompletion blocks on inputs accepted for the Run and not handed over', () => {
    const active = started()
    if (active.run.kind !== 'active') throw new Error('no run')
    const execution = active.run.execution.execution
    expect(judgeCompletion(active, execution)).toEqual({
      kind: 'blocked',
      pendingInputs: ['input-1'],
    })
    const handed = commit(active, {
      kind: 'receive',
      input: {
        ...base,
        operation: operationId('handover'),
        fact: {
          kind: 'input-handover',
          execution,
          input: 'input-1' as never,
          result: { kind: 'accepted', receipt: evidence('r') },
        },
      },
    })
    expect(judgeCompletion(handed, execution)).toEqual({ kind: 'allowed' })
    expect(openWork(handed)).toMatchObject({
      pending: ['input-1'],
      handed: ['input-1'],
      unreadEvents: [{ execution, after: '0' }],
    })
    expect(judgeCompletion(dormant(), 'none')).toEqual({ kind: 'allowed' })
  })

  // A Run that ends in failure cannot take the inputs still waiting for it: holding the end back
  // for them leaves the Run open for ever (the step limit met with a queued input).
  it('judgeCompletion lets a failed end through while inputs wait, and still holds a completion', () => {
    const active = started()
    if (active.run.kind !== 'active') throw new Error('no run')
    const execution = active.run.execution.execution
    expect(judgeCompletion(active, execution, 'failed')).toEqual({ kind: 'allowed' })
    expect(judgeCompletion(active, execution, 'complete')).toEqual({
      kind: 'blocked',
      pendingInputs: ['input-1'],
    })
    expect(judgeCompletion(active, execution, 'cancelled')).toEqual({
      kind: 'blocked',
      pendingInputs: ['input-1'],
    })
  })

  // The whole table at once: conclusion x pending x handed x deferred. A failed end is never held;
  // any other end is held by exactly the pending inputs that are neither handed nor deferred.
  it('judgeCompletion is total over conclusion, pending, handed and deferred inputs', () => {
    const active = started()
    if (active.run.kind !== 'active') throw new Error('no run')
    const { run } = active
    const execution = run.execution.execution
    const ids = ['a', 'b', 'c', 'd'] as const
    const subset = fc.subarray([...ids])
    fc.assert(
      fc.property(
        subset,
        subset,
        subset,
        fc.constantFrom('complete', 'failed', 'cancelled'),
        (pending, handed, deferred, conclusion) => {
          const snapshot = {
            ...active,
            pending: pending as never,
            handed: handed as never,
            deferredInputs: deferred.map(input => ({ input: input as never, run: run.run })),
          }
          const judged = judgeCompletion(snapshot, execution, conclusion)
          const waiting = pending.filter(
            input => !handed.includes(input) && !deferred.includes(input),
          )
          if (conclusion === 'failed' || waiting.length === 0)
            expect(judged).toEqual({ kind: 'allowed' })
          else expect(judged).toEqual({ kind: 'blocked', pendingInputs: waiting })
        },
      ),
      { numRuns: 500 },
    )
  })

  it('an input is accepted on the terms of the commit only: none, unavailable, refused and of another source', () => {
    const previous = dormant()
    const value = ordinaryInput('input-terms')
    const command: SessionCommand = {
      kind: 'accept',
      input: { ...base, operation: operationId('accept-terms'), value },
    }
    const decided = (guards: readonly GuardCommand[]) =>
      decide(previous, command, guards, null, { compaction: null, ingress: HOLDS_NOTHING })
    const unavailable = (reason: string) => ({
      kind: 'rejected',
      failure: {
        kind: 'unavailable',
        owner: 'session-intake',
        diagnostic: `the terms of this input are not available: ${reason}`,
      },
    })
    expect(decided([])).toEqual(unavailable('none prepared'))
    expect(decided(testingIntakeGuards(command, null))).toEqual(unavailable('subject-absent'))
    expect(decided(testingIntakeGuards(command, { kind: 'system', component: 'x' }))).toEqual({
      kind: 'rejected',
      failure: { kind: 'invalid', field: 'value.source', reason: 'subject-not-accepted' },
    })
    const system = { ...value, source: TESTING_SOURCES.system }
    const other = { ...command, input: { ...command.input, value: system } } as SessionCommand
    const component = { kind: 'system', component: TESTING_SYSTEM_COMPONENT } as const
    expect(decided(testingIntakeGuards(other, component))).toEqual({
      kind: 'rejected',
      failure: {
        kind: 'invalid',
        field: 'value.source',
        reason: 'the intake terms are of another source',
      },
    })
    expect(
      decide(previous, other, testingIntakeGuards(other, component), null, {
        compaction: null,
        ingress: HOLDS_NOTHING,
      }),
    ).toEqual({
      kind: 'rejected',
      failure: {
        kind: 'invalid',
        field: 'value.message.role',
        reason: 'this source authors system_reminder messages only',
      },
    })
    expect(decided(testingIntakeGuards(command)).kind).toBe('entries')
  })

  it('names no Run for a control that ended none', () => {
    const snapshot = dormant()
    expect(runCancelledBy(snapshot, operationId('archive'))).toBeNull()
    const run = 'run_other' as never
    const ended = {
      ...snapshot,
      run: {
        kind: 'terminal' as const,
        terminal: { run, outcome: 'cancelled' as const, evidence: evidence('another-control') },
      },
    }
    expect(runCancelledBy(ended, operationId('archive'))).toBeNull()
  })

  it('disabled idle and empty cascade have explicit decisions', () => {
    const snapshot = dormant()
    expect(
      resolveControlScope(snapshot, { kind: 'control', value: { kind: 'archive' } }),
    ).toMatchObject({ kind: 'scope', scopeRelease: true })
    expect(
      judgeIdle(snapshot, {
        observation: {
          kind: 'unknown',
          at: { at: 'x', protocol: creation().entryContract, source: evidence('s') },
          scope: evidence('sc'),
          source: evidence('so'),
        },
        policy: { kind: 'disabled' },
        coverage: {
          own: evidence('o'),
          relations: evidence('r'),
          children: [],
          calls: [],
          completeScope: evidence('c'),
        },
      }),
    ).toEqual({ kind: 'disabled' })
    expect(resolveCascade(snapshot, [])).toEqual([])
  })

  it('a rejected hand-over removes eligibility while exit reports remain observations', () => {
    const active = started()
    if (active.run.kind !== 'active') throw new Error('no run')
    const decision = decide(
      active,
      {
        kind: 'receive',
        input: {
          ...base,
          operation: operationId('x'),
          fact: { kind: 'agent-exit', advance: active.run.advance as never, source: evidence('e') },
        },
      },
      [],
      null,
      { compaction: null },
    )
    expect(decision).toMatchObject({
      kind: 'entries',
    })
    const rejected = commit(active, {
      kind: 'receive',
      input: {
        ...base,
        operation: operationId('reject'),
        fact: {
          kind: 'input-handover',
          execution: active.run.execution.execution,
          input: 'input-1' as never,
          result: { kind: 'rejected', reason: 'admission', rejection: evidence('rej') },
        },
      },
    })
    expect(rejected.pending).toEqual([])
  })

  it('an exit report must name an attempt this session started, under its own Run and instance', () => {
    const active = started()
    if (active.run.kind !== 'active' || active.run.advance === null) throw new Error('no advance')
    const { advance } = active.run
    const exit = (snapshot: WorkSnapshot, claimed: typeof advance) =>
      decide(
        snapshot,
        {
          kind: 'receive',
          input: {
            ...base,
            operation: operationId(`exit-${claimed.run}-${claimed.attempt}`),
            fact: { kind: 'agent-exit', advance: claimed, source: evidence('exit') },
          },
        },
        [],
        null,
        { compaction: null },
      )
    const forged: (typeof advance)[] = [
      { ...advance, run: 'no-such-run' as typeof advance.run },
      { ...advance, instance: { owner: 'agent', id: 'another-instance' } },
    ]
    for (const claimed of forged)
      expect(exit(active, claimed)).toMatchObject({
        kind: 'rejected',
        failure: { kind: 'invalid', field: 'fact.advance' },
      })
    expect(
      exit(active, { ...advance, attempt: 'never-started' as typeof advance.attempt }),
    ).toMatchObject({
      kind: 'rejected',
      failure: { kind: 'unavailable', owner: 'session-history' },
    })
    const ended = commit(active, {
      kind: 'finishRun',
      input: {
        ...base,
        operation: operationId('finish-before-exit'),
        run: advance.run,
        expected: expectedRevision(active, 'finishRun'),
        bounded: { kind: 'uninterpretable', evidence: evidence('u') },
      },
    })
    expect(ended.run.kind).toBe('terminal')
    const late = exit(ended, advance)
    expect(late.kind).toBe('entries')
    if (late.kind === 'entries')
      expect(late.entries.map(row => row.kind)).toEqual(['run.attempt-exited'])
    expect(exit(ended, forged[0] ?? advance)).toMatchObject({
      kind: 'rejected',
      failure: { kind: 'invalid', field: 'fact.advance' },
    })
    expect(
      exit(ended, { ...advance, attempt: 'never-started' as typeof advance.attempt }),
    ).toMatchObject({
      kind: 'rejected',
      failure: { kind: 'unavailable', owner: 'session-history' },
    })
  })
})

describe('an input accepted with a reselection of the loop (SE-49)', () => {
  const LIVE = { loop: 'live', authorization: evidence('loop') }
  const accepting = (name: string, reselect: unknown, value = ordinaryInput(name)) =>
    ({
      kind: 'accept',
      input: { ...base, operation: operationId(`accept-${name}`), value, reselect },
    }) as SessionCommand
  const decided = (
    command: SessionCommand,
    previous: WorkSnapshot,
    subject?: Parameters<typeof testingIntakeGuards>[1],
  ) =>
    decide(previous, command, testingIntakeGuards(command, subject), null, {
      compaction: null,
      ingress: HOLDS_NOTHING,
    })
  const kinds = (decision: ReturnType<typeof decide>) =>
    decision.kind === 'entries' ? decision.entries.map(entry => entry.kind) : decision
  const refusal = (field: string, reason: string) => ({
    kind: 'rejected',
    failure: { kind: 'invalid', field, reason },
  })
  const routedOf = (decision: ReturnType<typeof decide>) => {
    if (decision.kind !== 'entries') throw new Error(JSON.stringify(decision))
    const routed = decision.entries.find(entry => entry.kind === 'intake.routed')
    const decoded = routed === undefined ? undefined : decodeEntry(routed as never)
    return decoded !== undefined && 'ok' in decoded ? decoded.ok : decoded
  }
  const running = () => {
    const accepted = commit(commit(null, createCommand()), {
      kind: 'accept',
      input: { ...base, operation: operationId('accept-first'), value: ordinaryInput('first') },
    })
    return commit(accepted, {
      kind: 'startRun',
      input: {
        ...base,
        operation: operationId('start'),
        entry: 'interactive',
        candidate: creation().definition.candidate,
        instance: { owner: 'agent', id: 'i' },
      },
    })
  }

  it('writes the reselection before the input, in the same shape a loop change writes, and both hold', () => {
    const created = commit(null, createCommand())
    const command = accepting('leg', LIVE)
    const decision = decided(command, created)
    expect(kinds(decision)).toEqual(['session.loop-selected', 'message.user', 'intake.routed'])
    const change: SessionCommand = {
      kind: 'change',
      input: {
        ...base,
        operation: operationId('accept-leg'),
        declaration: { kind: 'loop', name: 'live', authorization: LIVE.authorization },
      },
    }
    const changed = decisionOf(change, created, [])
    if (decision.kind !== 'entries' || changed.kind !== 'entries') throw new Error('no entries')
    expect(decision.entries[0]).toEqual(changed.entries[0])
    const reduced = commit(created, command)
    expect(loopSelection(reduced)).toEqual(named('live'))
    expect(reduced.pending).toEqual([ordinaryInput('leg').input])
  })

  it('writes no reselection when the session already runs that loop; the input is accepted as usual', () => {
    const chosen = commit(commit(null, createCommand()), changeLoop('live'))
    expect(kinds(decided(accepting('leg', LIVE), chosen))).toEqual([
      'message.user',
      'intake.routed',
    ])
    const reduced = commit(chosen, accepting('leg', LIVE))
    expect(loopSelection(reduced)).toEqual(named('live'))
    expect(reduced.pending).toEqual([ordinaryInput('leg').input])
  })

  it('while a run is unfinished the input waits for it to end, asked or not; the reselection is written', () => {
    const active = running()
    if (active.run.kind !== 'active') throw new Error('no active run')
    const command = accepting('leg', LIVE)
    const decision = decided(command, active)
    expect(kinds(decision)).toEqual(['session.loop-selected', 'message.user', 'intake.routed'])
    expect(routedOf(decision)).toHaveProperty('after', true)
    const reduced = commit(active, command)
    expect(reduced.deferredInputs).toEqual([
      { input: ordinaryInput('leg').input, run: active.run.run },
    ])
    expect(loopSelection(reduced)).toEqual(named('live'))
  })

  it('LegNeverInTextRun: while a run that started on another loop is unfinished, the leg waits for it to end', () => {
    const active = running()
    if (active.run.kind !== 'active') throw new Error('no active run')
    expect(active.run.loop).toEqual(NONE)
    const decision = decided(accepting('leg', LIVE), active)
    expect(routedOf(decision)).toHaveProperty('after', true)
    const reduced = commit(active, accepting('leg', LIVE))
    expect(reduced.deferredInputs).toEqual([
      { input: ordinaryInput('leg').input, run: active.run.run },
    ])
  })

  it("LegNeverInTextRun: while a run that started on the live loop is unfinished, the leg is that run's", () => {
    const live = commit(commit(null, createCommand()), changeLoop('live'))
    const accepted = commit(live, {
      kind: 'accept',
      input: { ...base, operation: operationId('accept-first'), value: ordinaryInput('first') },
    })
    const active = commit(accepted, {
      kind: 'startRun',
      input: {
        ...base,
        operation: operationId('start'),
        entry: 'interactive',
        candidate: creation().definition.candidate,
        instance: { owner: 'agent', id: 'i' },
      },
    })
    if (active.run.kind !== 'active') throw new Error('no active run')
    expect(active.run.loop).toEqual(named('live'))
    // The call ended and the front selected its loop back; the round is not over when the member calls again.
    const restored = commit(active, changeLoop('planner'))
    const decision = decided(accepting('leg', LIVE), restored)
    expect(kinds(decision)).toEqual(['session.loop-selected', 'message.user', 'intake.routed'])
    expect(routedOf(decision)).not.toHaveProperty('after')
    const reduced = commit(restored, accepting('leg', LIVE))
    expect(reduced.deferredInputs ?? []).toEqual([])
    expect(reduced.pending).toEqual([...restored.pending, ordinaryInput('leg').input])
    expect(loopSelection(reduced)).toEqual(named('live'))
  })

  it('LegImpliesLive: a leg of the source live.leg is pending exactly when the selection is live, and neither when refused', () => {
    const registry = createInputSourceRegistry()
    for (const declaration of TESTING_DECLARATIONS) registry.register(declaration)
    const LEG_SOURCE = 'live.leg' as InputSourceName
    registry.register({
      name: LEG_SOURCE,
      label: 'Live leg',
      accepts: { subject: 'member' },
      wake: 'always',
    })
    const guarded = (command: SessionCommand) =>
      withIntakeTerms(
        [],
        prepareIntakeTerms(command, {
          subject: { kind: 'member' },
          sources: registry,
          derived: testingDerivedInputs(registry),
          access: 'allowed',
        }),
      )
    const leg = { ...ordinaryInput('leg'), source: LEG_SOURCE }
    const created = commit(null, createCommand())
    const reduced = (command: SessionCommand) => {
      const decision = decide(created, command, guarded(command), null, {
        compaction: null,
        ingress: HOLDS_NOTHING,
      })
      if (decision.kind !== 'entries') return { decision, snapshot: created }
      const revision = String(Number(created.revision) + 1) as WorkSnapshot['revision']
      const rows = decision.entries.map((entry, index) => ({
        ...entry,
        id: String(1000 + index) as HistoryEntry['id'],
        revision,
      }))
      const after = reduce(created, { revision, entries: rows })
      if (after.kind !== 'reduced') throw new Error(after.diagnostic)
      return { decision, snapshot: after.snapshot }
    }
    const pressed = reduced(accepting('leg', LIVE, leg))
    expect(kinds(pressed.decision)).toEqual([
      'session.loop-selected',
      'message.user',
      'intake.routed',
    ])
    expect(loopSelection(pressed.snapshot)).toEqual(named('live'))
    expect(pressed.snapshot.pending).toEqual([leg.input])
    const refused = reduced(accepting('leg', { ...LIVE, loop: '' }, leg))
    expect(refused.decision).toEqual(refusal('reselect.loop', 'empty loop selection'))
    expect(loopSelection(refused.snapshot)).toEqual(NONE)
    expect(refused.snapshot.pending).toEqual([])
  })

  it('is refused whole, writing nothing, for an input not of the member, an empty name, incomplete evidence, a handed graph or an input that does not hold', () => {
    const created = commit(null, createCommand())
    const plain = ordinaryInput('sys')
    const reminder = {
      ...plain,
      source: TESTING_SOURCES.system,
      message: { ...plain.message, role: 'system_reminder' },
    } as typeof plain
    const system = { kind: 'system', component: TESTING_SYSTEM_COMPONENT } as const
    expect(kinds(decided(accepting('sys', undefined, reminder), created, system))).toEqual([
      'message.system_reminder',
      'intake.routed',
    ])
    expect(decided(accepting('sys', LIVE, reminder), created, system)).toEqual(
      refusal('reselect', 'only an input of the member may carry a reselection'),
    )
    const business = {
      kind: 'business',
      owner: 'x',
      input: evidence('b'),
      destination: evidence('d'),
    }
    expect(decided(accepting('biz', LIVE, business as never), created)).toEqual(
      refusal('reselect', 'only an input of the member may carry a reselection'),
    )
    expect(decided(accepting('leg', { ...LIVE, loop: '' }), created)).toEqual(
      refusal('reselect.loop', 'empty loop selection'),
    )
    const incomplete = { ...LIVE, authorization: { ...LIVE.authorization, digest: '' } }
    expect(decided(accepting('leg', incomplete), created)).toEqual(
      refusal('reselect', 'incomplete evidence'),
    )
    const text = '{"nodes":{"take":{"kind":"take"}},"start":"take","vars":{}}'
    const digest = `sha256:${createHash('sha256').update(text).digest('hex')}`
    const handed = commit(null, {
      kind: 'create',
      input: {
        ...base,
        operation: operationId('create'),
        creation: creation({ initialLoop: { digest, basis: evidence('loop') } }),
        loopGraph: JSON.parse(text) as JsonValue,
      },
    })
    expect(decided(accepting('leg', LIVE), handed)).toEqual(
      refusal('reselect', 'the session runs the graph it was created with'),
    )
    const accepted = commit(created, accepting('leg', undefined))
    expect(decided(accepting('leg', LIVE), accepted)).toEqual(
      refusal('value.input', 'an input of that identity was already accepted'),
    )
    expect(loopSelection(accepted)).toEqual(NONE)
  })
})
