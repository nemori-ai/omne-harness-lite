import { afterEach, describe, expect, it } from 'vitest'
import type {
  FixedToolRequest,
  ToolCallDirectory,
  ToolDefinition,
  ToolFileTouch,
  ToolFileTouches,
} from '@omne-harness/tool-contract'
import { decodeToolResultVersion, type ToolTask } from '@omne-harness/tool-contract/provider'
import { testingWorkspace } from '@omne-harness/tool-contract/testing'
import { owedFileChanges } from '../src/ledger-file-changes.ts'
import { decideSettleLost } from '../src/ledger-lost.ts'
import { mintOf, putsOf, snapshotOfCall, type CallSnapshot } from './resumption-decider-values.ts'
import {
  adoption,
  available,
  callId,
  evidence,
  functionDefinition,
  ok,
  operationId,
  principalA,
  tenantA,
  text,
  textFactory,
} from './runtime-values.ts'
import { settlementFixture } from './settlement-values.ts'
import { admitCall, auditQueues, startHarness, toStarting } from './start-values.ts'

afterEach(auditQueues)

const id = testingWorkspace('wsp_00000000000000000000000001')
const pinned: ToolCallDirectory = {
  path: '/w',
  roots: [{ path: '/w', workspace: { id, instance: 'wsi_1', root: '/w' } }],
}
/** As a call pinned it before a session could have several roots. */
const earlier = (workspace: object | null) =>
  ({ path: '/w', workspace, files: {} }) as unknown as ToolCallDirectory
const file = { path: 'a', atMs: 1, version: null, stamp: null } as const
const read: ToolFileTouch = { kind: 'read', ...file }
const written: ToolFileTouch = { kind: 'written', ...file, before: null, lines: null }
const touching = (...files: readonly ToolFileTouch[]): ToolFileTouches => ({
  instances: [{ workspace: 'wsp_1', instance: 'wsi_1', files }],
  isWhole: true,
})
const NOT_SEEN: ToolFileTouches = { instances: [], isWhole: false }

const owedIn = (tasks: readonly ToolTask[]) => tasks.filter(({ kind }) => kind === 'file-changes')
const working = functionDefinition()
const environment = { adoption: adoption('environment'), value: null } as never
const inEnvironment = (over: Partial<ToolDefinition> = {}) =>
  functionDefinition({
    ...(over as object),
    declarations: { ...working.declarations, environment },
  })
const requestOf = (definition: ToolDefinition, directory?: ToolCallDirectory) =>
  ({
    availability: { ...available(definition), definition },
    command: null,
    ...(directory === undefined ? {} : { directory }),
  }) as unknown as FixedToolRequest

describe('what the end of a run owes being told', () => {
  const version = ok(decodeToolResultVersion('result-2'))
  const over = (touches?: ToolFileTouches) => ({ kind: 'over', result: version, touches }) as const
  const LOST = { kind: 'lost' } as const
  const nowhere: ToolCallDirectory = { path: '/w', roots: [{ path: '/w', workspace: null }] }
  const both = functionDefinition({ readOnly: true } as never)

  it.each([
    ['changes', requestOf(working, pinned), over(touching(read, written)), version],
    ['changes that are not all told', requestOf(working, pinned), over(NOT_SEEN), version],
    ['what was only read', requestOf(working, pinned), over(touching(read)), undefined],
    ['nothing seen', requestOf(working, pinned), over(), undefined],
    ['changes in no instance', requestOf(working, nowhere), over(NOT_SEEN), undefined],
    ['changes without a directory', requestOf(working), over(NOT_SEEN), undefined],
    ['a lost run', requestOf(inEnvironment(), pinned), LOST, null],
    [
      'a lost run that only reads',
      requestOf(inEnvironment({ readOnly: true } as never), pinned),
      LOST,
      undefined,
    ],
    ['a lost run in no environment', requestOf(working, pinned), LOST, undefined],
    ['a lost run in no instance', requestOf(inEnvironment(), nowhere), LOST, undefined],
    ['changes of a call said to be read-only', requestOf(both, pinned), over(NOT_SEEN), version],
  ] as const)('%s', (_, request, ended, result) => {
    const writes = owedFileChanges(request, operationId('ended'), ended)
    const task = { kind: 'file-changes', operation: 'ended', state: 'pending', diagnostic: null }
    expect(writes).toEqual(
      result === undefined
        ? []
        : [{ kind: 'put', record: { kind: 'task', task: { ...task, result } } }],
    )
  })
})

const valueWith = (fileTouches: ToolFileTouches) => ({
  content: [text('answer', 'done')],
  data: { kind: 'none' as const },
  original: { kind: 'none' as const },
  attachments: [],
  fileTouches,
})

it('a run that ends owes it in the commit that has its result', async () => {
  const f = await settlementFixture({ directory: pinned, value: valueWith(touching(written)) })
  ok(await f.preserve())
  const { result, tasks } = await f.load()
  expect(owedIn(tasks)).toMatchObject([{ state: 'pending', result: result?.version }])
  const kinds = f.commits.map(({ writes }) =>
    writes.flatMap(write => {
      if (write.kind !== 'put') return []
      const { record } = write
      return record.kind === 'task' ? [record.task.kind] : [record.kind]
    }),
  )
  expect(kinds.filter(each => each.includes('file-changes'))).toEqual([
    expect.arrayContaining(['result', 'file-changes']),
  ])
})

it('a call that is stopped owes nothing while it runs on, and what it changed once its run is over', async () => {
  const f = await settlementFixture({ directory: pinned, value: valueWith(touching(written)) })
  const intent = { kind: 'withdraw', reach: 'foreground-and-unadmitted' } as const
  const operation = operationId('withdraw')
  ok(await f.harness.commands.control({ ...f.access, operation, intent }))
  const withdrawn = await f.load()
  expect(withdrawn.state.phase).toBe('settled')
  expect(owedIn(withdrawn.tasks)).toEqual([])
  const settle = withdrawn.tasks.find(({ kind }) => kind === 'settle')
  if (settle?.kind !== 'settle') throw new Error('no settle task')
  const expected = withdrawn.state.revision
  ok(await f.ledger.commands.preserveResult({ ...f.input, expected, basis: settle.basis }))
  const { state, tasks } = await f.load()
  const late = state.supplements[0]?.result
  expect(late).toBeDefined()
  expect(owedIn(tasks)).toMatchObject([{ result: late }])
})

describe('a run that is lost', () => {
  const settleLost = (snapshot: CallSnapshot, directory: ToolCallDirectory = pinned) => {
    const { call } = snapshot
    if (call === null) throw new Error('no call')
    const request = { ...call.request, ...requestOf(inEnvironment(), directory) }
    const pinnedCall = { ...snapshot, call: { ...call, request } }
    const operation = operationId('op-c1/start/lost')
    const command = {
      principal: principalA,
      tenant: tenantA,
      call: callId('c1'),
      operation,
      continuity: evidence('state-lock'),
      inputDigest: 'digest',
    }
    const decide = (prepared: unknown) =>
      decideSettleLost(pinnedCall, command as never, prepared as never, mintOf(snapshot))
    const first = decide(null)
    if (first.kind !== 'prepare-synthetic') return first
    return decide({
      id: operationId('prepared-lost-c1'),
      operation,
      inputDigest: 'digest',
      need: first.need,
      basis: evidence('prepared-lost'),
      policy: null,
      state: {
        kind: 'prepared',
        value: { ...ok(textFactory().text('lost')), original: { kind: 'none' } },
      },
    })
  }
  const owedBy = (decided: ReturnType<typeof settleLost>) => {
    if (decided.kind !== 'commit') throw new Error(decided.kind)
    return putsOf(decided.writes as never, 'task')
      .map(record => record['task'] as ToolTask)
      .filter(({ kind }) => kind === 'file-changes')
  }

  it('owes that nobody saw what it did, from the moment it may have begun', async () => {
    const harness = startHarness()
    await admitCall(harness, 'c1')
    await toStarting(harness, 'c1')
    expect(owedBy(settleLost(await snapshotOfCall(harness)))).toMatchObject([{ result: null }])
  })

  it.each([
    [{ id, instance: 'wsi_1' }, [{ result: null }]],
    [null, []],
  ])('ends though its directory is of a form that is not read: %o', async (workspace, owed) => {
    const harness = startHarness()
    await admitCall(harness, 'c1')
    await toStarting(harness, 'c1')
    const decided = settleLost(await snapshotOfCall(harness), earlier(workspace))
    expect(decided).toMatchObject({ kind: 'commit', value: { phase: 'settled' } })
    expect(owedBy(decided)).toMatchObject(owed)
  })

  it('owes it as well when it was stopped before', async () => {
    const harness = startHarness()
    await admitCall(harness, 'c1')
    await harness.drive('c1')
    const operation = operationId('withdraw')
    const intent = { kind: 'withdraw', reach: 'foreground-and-unadmitted' } as const
    const access = { principal: principalA, tenant: tenantA, call: callId('c1') }
    ok(await harness.commands.control({ ...access, operation, intent }))
    const snapshot = await snapshotOfCall(harness)
    expect(snapshot.call?.state).toMatchObject({ phase: 'settled', execution: { kind: 'live' } })
    expect(owedBy(settleLost(snapshot))).toMatchObject([{ result: null }])
  })
})

it('a run whose directory is of a form that is not read ends with its result', async () => {
  const f = await settlementFixture({ directory: pinned, value: valueWith(NOT_SEEN) })
  const records = await f.records()
  const call = records.find(record => record.kind === 'call')
  if (call?.kind !== 'call') throw new Error('no call')
  const request = { ...call.call.request, directory: earlier({ id, instance: 'wsi_1' }) }
  const { tenant } = f.access
  await f.harness.memory.commit({
    domain: { kind: 'call', tenant, call: f.access.call },
    expected: await f.revision(),
    revision: String(BigInt(await f.revision()) + 1n) as never,
    writes: [{ kind: 'put', record: { ...call, call: { ...call.call, request } } }],
    asserts: [],
  })
  ok(await f.preserve())
  const { state, tasks } = await f.load()
  expect(state.phase).toBe('settled')
  expect(owedIn(tasks)).toHaveLength(1)
  const owed = ok(await f.ledger.fileChanges.owed({ tenant, call: f.access.call }))
  expect(owed?.pinned).toMatchObject([{ instance: 'wsi_1' }])
})

describe('the debt', () => {
  async function owing(touches = touching(read, written)) {
    let isAllowed = true
    const f = await settlementFixture({
      directory: pinned,
      value: valueWith(touches),
      wrapAccess: access => ({
        qualify: input =>
          isAllowed ? access.qualify(input) : Promise.resolve({ kind: 'denied', reason: 'gone' }),
      }),
    })
    ok(await f.preserve())
    isAllowed = false
    const { tenant, call } = f.access
    return { f, at: { tenant, call }, debts: f.ledger.fileChanges, touches }
  }

  it('is read and paid by the host itself, whatever the caller may still do', async () => {
    const { f, at, debts, touches } = await owing()
    expect(await f.ledger.commands.loadRecovery(f.access)).toHaveProperty('failure')
    const owed = ok(await debts.owed(at))
    expect(owed).toMatchObject({ ...at, touches, request: { directory: { path: '/w' } } })
    ok(await debts.told(owed!))
    expect(ok(await debts.owed(at))).toBeNull()
    expect((await f.records()).filter(({ kind }) => kind === 'call')).toHaveLength(1)
  })

  it('of which another was paid is still owed, and paying it twice changes nothing', async () => {
    const { f, at, debts } = await owing()
    ok(await debts.told({ ...at, operation: operationId('another') }))
    const owed = ok(await debts.owed(at))
    expect(owed).not.toBeNull()
    ok(await debts.told(owed!))
    const commits = f.commits.length
    ok(await debts.told(owed!))
    expect(f.commits).toHaveLength(commits)
  })

  it('is paid over whatever else was committed meanwhile, and is not when the store does not say so', async () => {
    const { f, at, debts } = await owing()
    const owed = ok(await debts.owed(at))!
    let isFirst = true
    f.interceptCommit(async input => {
      if (!isFirst) return f.harness.memory.commit(input)
      isFirst = false
      return { kind: 'conflict' } as never
    })
    ok(await debts.told(owed))
    expect(ok(await debts.owed(at))).toBeNull()

    const other = await owing()
    const theirs = ok(await other.debts.owed(other.at))!
    other.f.interceptCommit(async () => ({ kind: 'unavailable', diagnostic: 'down' }))
    expect(await other.debts.told(theirs)).toHaveProperty('failure')
    other.f.interceptCommit(null)
    expect(ok(await other.debts.owed(other.at))).toEqual(theirs)
  })

  it('of a call the ledger does not hold is none', async () => {
    const { debts, at } = await owing()
    expect(ok(await debts.owed({ ...at, call: callId('unknown') }))).toBeNull()
  })
})
