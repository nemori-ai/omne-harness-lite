import {
  sessionExecutionStatusKey,
  type ReadExecutionStatus,
} from '../src/cordis/execution-status.ts'
import { Context, Service } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  AgentJournalEntries,
  AgentMaterials,
  Material,
  ReceivedEntry,
} from '@omne-harness/agent-contract'
import { sampleReceivedModelResult } from '@omne-harness/agent-contract/testing'
import {
  agentJournalEntriesKey,
  agentJournalKey,
  agentMaterialsKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import type { ContentBlock } from '@omne-harness/content-block'
import { fail, succeed } from '@omne-harness/operation-result'
import type { WorkSnapshot } from '@omne-harness/session-contract'
import type {
  SessionFaces,
  SessionFailure,
  SessionTransactionPort,
} from '@omne-harness/session-contract'
import { memoryOtherAccess } from '@omne-harness/session-contract/testing'
import { backgroundInputId } from '@omne-harness/session-contract'
import {
  SessionService,
  sessionTransactionsKey,
} from '@omne-harness/session-cordis-contract/cordis'
import { decodeToolResultVersion } from '@omne-harness/tool-contract/provider'
import {
  createSessionToolLogConsumptionPlugin,
  type SessionToolLogConsumptionInput,
  type ToolDeliveryReader,
} from '../src/cordis/tool-log-consumption.ts'
import { ok, operation, operationId, scene } from './fixtures/common-journal.ts'
import { issue } from './fixtures/loop-writes.ts'
import { cancel } from './fixtures/progression.ts'
import { toolCall } from './fixtures/tool-call.ts'
import {
  OUTCOME_CONTENT,
  SCHEMA,
  deliveryOf,
  json,
  materialOf,
  outcomeMaterial,
  placeholderEntry,
  placeholderMaterial,
  reader,
  resultEntry,
  textOf,
} from './fixtures/tool-delivery.ts'

type Consumer = ReceivedEntry['consumer']

async function toolScene(
  name: string,
  bind = true,
  at: (execution: string) => Partial<Consumer> = () => ({}),
) {
  const s = await scene(name)
  const tool = toolCall(s.access.tenant, name, at(String(s.execution)))
  const waits = [{ kind: 'producer' as const, pending: tool.pending }]
  await issue(s, 'pending', [tool.pending], { events: [{ kind: 'waiting', waits }] })
  const bindCall = async () =>
    ok(
      await s.backend.controls.interpret({
        ...s.access,
        execution: s.execution,
        sequence: '1',
        operation: operationId('waiting'),
      }),
    )
  if (bind) await bindCall()
  return {
    ...s,
    name,
    account: tool.entry,
    result: resultEntry(tool.entry),
    call: tool.call,
    bindCall,
  }
}
type ToolScene = Awaited<ReturnType<typeof toolScene>>

async function receive(
  s: ToolScene,
  entry: ReceivedEntry,
  label: string,
  material?: Material<ContentBlock>,
) {
  const { material: _material, ...draft } = entry
  const received = s.view.received
  if (received === null) throw new Error('fixture: the provider serves received commits')
  return ok(
    await received.commit({
      ...s.access,
      execution: s.execution,
      operation: operation(`receive-${label}`),
      entry: draft,
      material: material ?? materialOf(s.access.tenant, draft),
    }),
  )
}

function entriesKinds(s: ToolScene): string[] {
  return s.backend.controls
    .entriesOf(s.access.tenant, s.access.session)
    .filter(entry => entry.origin.via === 'same-log-entries')
    .map(entry => entry.kind)
}

type Wraps = Partial<{
  load: ReadExecutionStatus<string>
  entries: AgentJournalEntries<string>['read']
  read: AgentMaterials<string, ContentBlock>['read']
  commitEntries: SessionTransactionPort<string>['commitEntries']
  /** What the work read answers, given what the store holds. */
  work: (snapshot: WorkSnapshot) => WorkSnapshot
  call: SessionTransactionPort<string>['readCall']
}>
const ALL = ['Session', 'Journal', 'Materials', 'Transactions'] as const

type Options = Readonly<{
  wraps?: Wraps
  mountOnly?: readonly (typeof ALL)[number][]
  reader?: ToolDeliveryReader | null
  config?: Readonly<{ timeoutMs?: number; retryBackoffMs?: number }>
  coordinator?: SessionToolLogConsumptionInput['coordinator']
}>

async function assembled(s: ToolScene, options: Options = {}) {
  const { wraps = {}, mountOnly = ALL } = options
  const ctx = new Context()
  const logged: { type: string; text: string }[] = []
  ctx.logger.exporter({
    levels: { default: 2 },
    export: message => logged.push({ type: message.type, text: String(message.args[0]) }),
  })
  const callers: unknown[] = []
  const commits: Parameters<SessionTransactionPort<string>['commitEntries']>[0][] = []
  const reads = { work: 0, load: 0, material: 0 }
  const work = {
    readWork: (access: Parameters<SessionTransactionPort<string>['readWork']>[0]) => {
      reads.work += 1
      return s.backend.transactions
        .readWork(access)
        .then(answer =>
          'ok' in answer && wraps.work !== undefined ? succeed(wraps.work(answer.ok)) : answer,
        )
    },
    readCall: (input: Parameters<SessionTransactionPort<string>['readCall']>[0]) =>
      (wraps.call ?? s.backend.transactions.readCall)(input),
  }
  class Session extends SessionService<unknown> {
    get work(): SessionFaces<unknown>['work'] {
      callers.push(this[Service.resolveConfig]())
      return work as unknown as SessionFaces<unknown>['work']
    }
    readonly management = {} as SessionFaces<unknown>['management']
    readonly reconciliation = {} as SessionFaces<unknown>['reconciliation']
    readonly history = {} as SessionFaces<unknown>['history']
  }
  class Journal extends Service {
    constructor(scope: Context) {
      super(scope, agentJournalKey)
    }
  }
  class Status extends Service {
    constructor(scope: Context) {
      super(scope, sessionExecutionStatusKey)
    }
    readonly read: ReadExecutionStatus<string> = input => {
      reads.load += 1
      return (wraps.load ?? s.view.status)(input)
    }
  }
  class Entries extends Service {
    constructor(scope: Context) {
      super(scope, agentJournalEntriesKey)
    }
    readonly read: AgentJournalEntries<string>['read'] = input =>
      (wraps.entries ?? s.view.entries.read)(input)
    readonly receivedOf: AgentJournalEntries<string>['receivedOf'] = input =>
      s.view.entries.receivedOf(input)
  }
  class Materials extends Service {
    constructor(scope: Context) {
      super(scope, agentMaterialsKey)
    }
    readonly read: AgentMaterials<string, ContentBlock>['read'] = input => {
      reads.material += 1
      return (wraps.read ?? s.view.materials.read)(input)
    }
  }
  class Transactions extends Service {
    constructor(scope: Context) {
      super(scope, sessionTransactionsKey)
    }
    readonly commitEntries: SessionTransactionPort<string>['commitEntries'] = input => {
      commits.push(input)
      return (wraps.commitEntries ?? s.backend.transactions.commitEntries)(input)
    }
  }
  const services = { Session, Journal, Materials, Transactions } as const
  for (const name of mountOnly) await mount(ctx, services[name])
  await mount(ctx, Entries)
  await mount(ctx, Status)
  const consumption = createSessionToolLogConsumptionPlugin({
    toolDeliveries: options.reader === undefined ? reader : options.reader,
    ...(options.coordinator === undefined ? {} : { coordinator: options.coordinator }),
  })
  const plugin = await mount(ctx, consumption.plugin, options.config ?? {})
  const target = {
    principal: s.access.principal as unknown,
    tenant: s.access.tenant,
    session: s.access.session,
    execution: s.execution,
  }
  return {
    ctx,
    logged,
    services,
    callers,
    commits,
    reads,
    plugin,
    consume: (other: Partial<typeof target> = {}) => consumption.consume({ ...target, ...other }),
  }
}

const disposers: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose()
})

async function mount(ctx: Context, plugin: Parameters<Context['plugin']>[0], config?: unknown) {
  const fiber = await ctx.plugin(plugin, config)
  disposers.push(() => fiber.dispose())
  return fiber
}

function progressOf(s: ToolScene) {
  return s.backend.transactions
    .readWork(s.access)
    .then(work => ok(work).entriesProgress?.find(item => item.channel === 'tool-received'))
}

describe('a Tool received entry becomes one entries-channel Session batch', () => {
  it('a result with an account: receive(execution) and receive(account), and the progress, read as coordinator', async () => {
    const s = await toolScene('result')
    await receive(s, s.result, 'result')
    const f = await assembled(s)

    const answer = ok(await f.consume())

    expect(answer).toMatchObject({ committed: true, waiting: 0, progress: { through: '1' } })
    expect(entriesKinds(s)).toEqual([
      'call.execution-fact',
      'account.linked',
      'entries.interpreted',
    ])
    expect(await progressOf(s)).toMatchObject({ through: '1', execution: s.execution })
    expect(f.commits).toHaveLength(1)
    const observation = f.commits[0]!.observation
    expect(observation.channel).toBe('tool-received')
    const [item] = observation.items
    const stored = ok(
      await s.view.entries.read({ ...s.access, execution: s.execution, after: null, limit: 100 }),
    ).items.map(listed => listed.entry)
    expect(item?.fact).toEqual(stored.find(entry => entry.kind === 'received')?.material)
    expect(item?.interpretation).toEqual([
      {
        kind: 'execution',
        producer: { kind: 'tool', call: s.account.delivery.key.reference },
        source: item?.fact,
      },
      {
        kind: 'account',
        producer: { kind: 'tool', call: s.account.delivery.key.reference },
        source: item?.fact,
      },
    ])
    expect(f.callers.length).toBeGreaterThan(0)
    expect(
      f.callers.every(caller => (caller as { caller?: unknown }).caller === 'coordinator'),
    ).toBe(true)
  })

  it('the files a result says were touched go with its execution, without the lines that changed', async () => {
    const s = await toolScene('touched')
    const { material: _material, ...draft } = s.result
    const stamp = { sizeBytes: 3, modifiedMs: 1 }
    const version = `sha256:${'a'.repeat(64)}` as const
    const place = { workspace: 'wsp_1', instance: 'wsi_1' }
    const files = [
      { kind: 'read', atMs: 1, path: 'a', version, stamp },
      {
        kind: 'written',
        atMs: 2,
        path: 'b',
        before: 'absent',
        version,
        stamp,
        lines: { places: [], more: 1 },
      },
      { kind: 'moved', atMs: 3, from: 'b', path: 'c', isDirectory: false, stamp },
      { kind: 'removed', atMs: 4, path: 'a', isDirectory: false, before: version },
    ] as const
    const fileTouches = { instances: [{ ...place, files }], isWhole: true }
    const touched = materialOf(s.access.tenant, draft, value => {
      const { delivery } = value as { delivery: { value: object } }
      return withDelivery(value, { value: { ...delivery.value, fileTouches } })
    })
    await receive(s, s.result, 'touched', touched)
    const f = await assembled(s)

    ok(await f.consume())

    expect(f.commits[0]?.observation.items[0]?.interpretation[0]).toMatchObject({
      kind: 'execution',
      fileTouches: [
        {
          ...place,
          files: [
            { kind: 'seen', atMs: 1, path: 'a', version, stamp },
            { kind: 'seen', atMs: 2, path: 'b', version, stamp },
            {
              kind: 'moved',
              atMs: 3,
              from: 'b',
              path: 'c',
              isDirectory: false,
              version: null,
              stamp,
            },
            { kind: 'gone', atMs: 4, path: 'a', isDirectory: false },
          ],
        },
      ],
    })
    const work = ok(await s.backend.transactions.readWork(s.access))
    expect(work.touchedFiles).toEqual([
      { ...place, kind: 'gone', atMs: 3, sinceMs: 2, path: 'b', isDirectory: false },
      { ...place, kind: 'seen', atMs: 3, sinceMs: 2, path: 'c', version, stamp },
      { ...place, kind: 'gone', atMs: 4, sinceMs: 1, path: 'a', isDirectory: false },
    ])
  })

  it('the directories a call entered are told for each workspace with the batch of the call, also of a result kept before it could enter several', async () => {
    const visit = { workspace: 'w', instance: 'a', generation: '0', directories: ['/a'] }
    const several = [visit, { ...visit, instance: 'b', directories: ['/b'] }]
    for (const [name, more, told] of [
      ['entered', { directoryVisits: several }, several],
      ['entered-one', { directoryVisit: visit }, [visit]],
    ] as const) {
      const s = await toolScene(name)
      const { material: _material, ...draft } = s.result
      const entered = materialOf(s.access.tenant, draft, value => {
        const { delivery } = value as { delivery: { value: object } }
        return withDelivery(value, { value: { ...delivery.value, ...more } })
      })
      await receive(s, s.result, name, entered)
      const f = await assembled(s)
      ok(await f.consume())
      const [interpreted] = f.commits[0]?.observation.items[0]?.interpretation ?? []
      const batch = expect.any(String) as string
      expect(interpreted).toMatchObject({ directoryVisits: told.map(each => ({ ...each, batch })) })
      expect(interpreted).not.toHaveProperty('directoryVisit')
    }
  })

  it('a result that tells of no file, only that something may be missing, says nothing of files', async () => {
    const s = await toolScene('unsure')
    const { material: _material, ...draft } = s.result
    const touched = materialOf(s.access.tenant, draft, value => {
      const { delivery } = value as { delivery: { value: object } }
      const fileTouches = { instances: [], isWhole: false }
      return withDelivery(value, { value: { ...delivery.value, fileTouches } })
    })
    await receive(s, s.result, 'unsure', touched)
    const f = await assembled(s)
    ok(await f.consume())
    const [interpreted] = f.commits[0]?.observation.items[0]?.interpretation ?? []
    expect(interpreted).toMatchObject({ kind: 'execution' })
    expect(interpreted).not.toHaveProperty('fileTouches')
  })

  it('a result without an account gives no account link: no report is not zero', async () => {
    const s = await toolScene('no-account')
    await receive(s, resultEntry(s.account, false), 'unreported')
    const f = await assembled(s)

    ok(await f.consume())

    expect(entriesKinds(s)).toEqual(['call.execution-fact', 'entries.interpreted'])
  })

  it('an account delivery after the result is the next item and links the account', async () => {
    const s = await toolScene('account')
    await receive(s, s.result, 'result')
    const f = await assembled(s)
    ok(await f.consume())
    await receive(s, s.account, 'account')

    const answer = ok(await f.consume())

    expect(answer).toMatchObject({ committed: true, progress: { through: '2' } })
    expect(f.commits[1]?.observation).toMatchObject({ after: '1', through: '2' })
    expect(f.commits[1]?.start).toMatchObject({ kind: 'saved', progress: { through: '1' } })
    expect(entriesKinds(s).slice(3)).toEqual(['account.linked', 'entries.interpreted'])
  })

  it('a result of a call that left the work snapshot is still interpreted: the binding is asked from Session', async () => {
    const s = await toolScene('left')
    await receive(s, s.result, 'result')
    const f = await assembled(s, {
      wraps: { work: snapshot => ({ ...snapshot, consumptions: [], callRegistrations: [] }) },
    })
    expect(ok(await f.consume())).toMatchObject({ committed: true, progress: { through: '1' } })
    expect(entriesKinds(s)).toEqual([
      'call.execution-fact',
      'account.linked',
      'entries.interpreted',
    ])
  })

  it('a binding that Session cannot read answers its failure: the result is not taken for one of an unbound call', async () => {
    const s = await toolScene('unread')
    await receive(s, s.result, 'result')
    const f = await assembled(s, {
      wraps: {
        call: async () =>
          fail({ kind: 'unavailable', owner: 'session', diagnostic: 'the store is down' }),
      },
    })
    expect(await f.consume()).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: 'the store is down' },
    })
    expect(f.commits).toHaveLength(0)
  })

  it('Model entries of the same execution are not this channel', async () => {
    const s = await toolScene('model-entry')
    const f = await assembled(s, {
      wraps: {
        entries: async input => {
          const read = await s.view.entries.read(input)
          if ('failure' in read) return read
          const model = sampleReceivedModelResult(s.access.tenant, s.name)
          const sequence = String(read.ok.items.length + 1)
          return succeed({ ...read.ok, items: [...read.ok.items, { sequence, entry: model }] })
        },
      },
    })

    expect(ok(await f.consume())).toEqual({ progress: null, committed: false, waiting: 0 })
    expect(f.reads.material).toBe(0)
    expect(f.commits).toHaveLength(0)
  })
})

describe('reading again is recognized', () => {
  it('commits nothing, reads no material and answers the saved progress', async () => {
    const s = await toolScene('again')
    await receive(s, s.result, 'result')
    const f = await assembled(s)
    const first = ok(await f.consume())
    const materials = f.reads.material

    const second = ok(await f.consume())

    expect(second).toEqual({ progress: first.progress, committed: false, waiting: 0 })
    expect(f.commits).toHaveLength(1)
    expect(f.reads.material).toBe(materials)
    expect(entriesKinds(s).filter(kind => kind === 'entries.interpreted')).toHaveLength(1)
  })

  it('a lost reply of the commit is recognized under the same operation; Session holds one batch', async () => {
    const s = await toolScene('lost-reply')
    await receive(s, s.result, 'result')
    let lose = true
    const f = await assembled(s, {
      wraps: {
        commitEntries: async input => {
          const answer = await s.backend.transactions.commitEntries(input)
          if (lose && 'ok' in answer) {
            lose = false
            return fail({ kind: 'commit-unknown', operation: input.observation.operation })
          }
          return answer
        },
      },
    })

    const answer = ok(await f.consume())

    expect(answer).toMatchObject({ committed: true, progress: { through: '1' } })
    expect(f.commits).toHaveLength(2)
    expect(f.commits[1]).toEqual(f.commits[0])
    expect(f.commits[0]?.observation.operation).toMatch(/^ad06_[0-9a-f]{64}$/)
    expect(entriesKinds(s).filter(kind => kind === 'entries.interpreted')).toHaveLength(1)
  })

  it('another commit that moved the channel first: the plugin reads the progress again and goes on', async () => {
    const s = await toolScene('changed')
    await receive(s, s.result, 'result')
    let refuse = true
    const f = await assembled(s, {
      wraps: {
        commitEntries: async input => {
          if (refuse) {
            refuse = false
            return fail({ kind: 'changed', revision: '0' as never })
          }
          return s.backend.transactions.commitEntries(input)
        },
      },
    })

    expect(ok(await f.consume())).toMatchObject({ committed: true, progress: { through: '1' } })
    expect(f.reads.work).toBe(3)
  })
})

describe('TOOL-SETTLEMENT-SCHEMA: without an adopted reading of the material', () => {
  it('a Tool result answers unavailable, reads no material and commits nothing', async () => {
    const s = await toolScene('unadopted')
    await receive(s, s.result, 'result')
    const f = await assembled(s, { reader: null })

    expect(await f.consume()).toMatchObject({
      failure: {
        kind: 'unavailable',
        diagnostic: expect.stringContaining('TOOL-SETTLEMENT-SCHEMA'),
      },
    })
    expect(f.reads.material).toBe(0)
    expect(f.commits).toHaveLength(0)
    expect(await progressOf(s)).toBeUndefined()
  })

  it('a Tool account delivery answers unavailable as well', async () => {
    const s = await toolScene('unadopted-account')
    await receive(s, s.account, 'account')
    const f = await assembled(s, { reader: null })

    expect(await f.consume()).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(f.commits).toHaveLength(0)
  })
})

describe('failures stay failures and commit nothing', () => {
  it('a material of another schema is unavailable, never an execution fact', async () => {
    const s = await toolScene('unknown-schema')
    const { material: _material, ...draft } = s.result
    await receive(s, s.result, 'result', {
      kind: 'facts',
      schema: { ...SCHEMA, digest: 'test:other' },
      value: json({ tenant: textOf(s.access.tenant), delivery: deliveryOf(draft) }),
    })
    const f = await assembled(s)

    expect(await f.consume()).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(f.commits).toHaveLength(0)
  })

  it('a material that cannot be read keeps its failure: denied stays denied, the rest is unavailable', async () => {
    const s = await toolScene('unreadable')
    await receive(s, s.result, 'result')
    const denied = await assembled(s, {
      wraps: { read: async () => fail({ kind: 'denied', action: 'materials.read' }) },
    })
    expect(await denied.consume()).toMatchObject({ failure: { kind: 'denied' } })
    const lost = await assembled(s, {
      wraps: {
        read: async () => fail({ kind: 'unavailable', owner: 'store', diagnostic: 'gone' }),
      },
    })
    expect(await lost.consume()).toMatchObject({ failure: { kind: 'unavailable' } })
    expect([...denied.commits, ...lost.commits]).toHaveLength(0)
  })

  it.each([
    [
      'key',
      (value: Record<string, unknown>) => {
        const { key } = value.delivery as { key: Record<string, unknown> }
        return withDelivery(value, {
          key: { ...key, result: ok(decodeToolResultVersion('tres_2')) },
        })
      },
    ],
    [
      'consumer',
      (value: Record<string, unknown>) =>
        withDelivery(value, { consumer: { owner: 'x', work: 'x', position: 'x', purpose: 'x' } }),
    ],
    ['account', (value: Record<string, unknown>) => withDelivery(value, { account: null })],
  ])('a material that holds another %s than the entry is invalid', async (_field, change) => {
    const s = await toolScene(`other-${_field}`)
    await receive(s, s.result, 'result')
    const { material: _material, ...draft } = s.result
    const f = await assembled(s, {
      wraps: { read: async () => succeed(materialOf(s.access.tenant, draft, change)) },
    })

    expect(await f.consume()).toMatchObject({ failure: { kind: 'invalid' } })
    expect(f.commits).toHaveLength(0)
  })

  it('a material kept for another tenant is denied', async () => {
    const s = await toolScene('foreign-material')
    await receive(s, s.result, 'result')
    const { material: _material, ...draft } = s.result
    const f = await assembled(s, {
      wraps: {
        read: async () =>
          succeed(
            materialOf(s.access.tenant, draft, value => ({
              ...value,
              tenant: textOf(memoryOtherAccess('x', 'y').tenant),
            })),
          ),
      },
    })

    expect(await f.consume()).toMatchObject({ failure: { kind: 'denied' } })
    expect(f.commits).toHaveLength(0)
  })

  it('an entries read that fails answers unavailable, not an empty channel', async () => {
    const s = await toolScene('no-entries')
    await receive(s, s.result, 'result')
    const f = await assembled(s, {
      wraps: {
        entries: async () =>
          fail({ kind: 'unavailable', owner: 'agentJournalEntries', diagnostic: 'down' }),
      },
    })

    expect(await f.consume()).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(f.commits).toHaveLength(0)
  })

  it('a binding of another consumption is invalid', async () => {
    const s = await toolScene('binding')
    await receive(s, s.result, 'result')
    const f = await assembled(s, {
      wraps: {
        entries: async input => {
          const read = await s.view.entries.read(input)
          if ('failure' in read) return read
          return succeed({
            ...read.ok,
            items: read.ok.items.map(({ sequence, entry }) => ({
              sequence,
              entry:
                entry.kind === 'received'
                  ? { ...entry, consumption: 'other-consumption' as typeof entry.consumption }
                  : entry,
            })),
          })
        },
      },
    })

    expect(await f.consume()).toMatchObject({
      failure: { kind: 'invalid', field: expect.stringContaining('consumption') },
    })
    expect(f.commits).toHaveLength(0)
  })

  it('an execution no Run of the session started is unavailable and loads nothing', async () => {
    const s = await toolScene('foreign-execution')
    const f = await assembled(s)

    expect(await f.consume({ execution: 'not-this-session' as typeof s.execution })).toMatchObject({
      failure: { kind: 'unavailable', owner: 'session-history' },
    })
    expect(f.reads.load).toBe(0)
  })

  it('a commit that throws is commit-unknown, and the progress does not move', async () => {
    const s = await toolScene('throws')
    await receive(s, s.result, 'result')
    const f = await assembled(s, {
      wraps: {
        commitEntries: async () => {
          throw new Error('store went away')
        },
      },
    })

    expect(await f.consume()).toMatchObject({ failure: { kind: 'commit-unknown' } })
    expect(await progressOf(s)).toBeUndefined()
  })
})

function withDelivery(value: Record<string, unknown>, change: Record<string, unknown>) {
  return { ...value, delivery: { ...(value.delivery as Record<string, unknown>), ...change } }
}

function changedEntry(
  s: ToolScene,
  entry: ReceivedEntry,
  change: (entry: ReceivedEntry) => ReceivedEntry,
): Wraps {
  const { material: _material, ...draft } = change(entry)
  return {
    entries: async input => {
      const read = await s.view.entries.read(input)
      if ('failure' in read) return read
      return succeed({
        ...read.ok,
        items: read.ok.items.map(({ sequence, entry: item }) => ({
          sequence,
          entry: item.kind === 'received' ? { ...change(item), material: item.material } : item,
        })),
      })
    },
    read: async () => succeed(materialOf(s.access.tenant, draft)),
  }
}

describe('the material check: what the entry does not name is never an execution fact', () => {
  it.each(['terminal', 'actualTerminal', 'effect'])(
    'a result material without %s holds no complete settlement: unavailable, nothing committed',
    async field => {
      const s = await toolScene(`unsettled-${field}`)
      const { material: _material, ...draft } = s.result
      await receive(
        s,
        s.result,
        'result',
        materialOf(s.access.tenant, draft, value => {
          const { [field]: _dropped, ...delivery } = value.delivery as Record<string, unknown>
          return { ...value, delivery }
        }),
      )
      const f = await assembled(s)

      expect(await f.consume()).toMatchObject({
        failure: { kind: 'unavailable', diagnostic: expect.stringContaining('settlement') },
      })
      expect(f.commits).toHaveLength(0)
      expect(entriesKinds(s)).toEqual([])
    },
  )

  it('an account entry whose material holds a settled result delivery is invalid', async () => {
    const s = await toolScene('other-kind')
    const { material: _material, ...draft } = s.account
    const { material: _result, ...resultDraft } = s.result
    const {
      key: _key,
      consumer: _consumer,
      account: _account,
      ...settled
    } = deliveryOf(resultDraft)
    await receive(
      s,
      s.account,
      'account',
      materialOf(s.access.tenant, draft, value => withDelivery(value, settled)),
    )
    const f = await assembled(s)

    expect(await f.consume()).toMatchObject({
      failure: { kind: 'invalid', reason: 'the material holds another delivery kind' },
    })
    expect(f.commits).toHaveLength(0)
  })

  it('an entry whose consumer is not the one Session bound to the call is invalid, though its consumption is', async () => {
    const s = await toolScene('binding-consumer')
    await receive(s, s.result, 'result')
    const f = await assembled(s, {
      wraps: changedEntry(s, s.result, entry => ({
        ...entry,
        consumer: { ...entry.consumer, position: 'pos-other' },
      })),
    })

    expect(await f.consume()).toEqual({
      failure: {
        kind: 'invalid',
        field: 'entries[0].consumer',
        reason: 'not the consumer Session bound to the call',
      },
    })
    expect(f.commits).toHaveLength(0)
  })

  it.each([
    [
      'an account of another call',
      'call-mismatch',
      (s: ToolScene) => s.result,
      (entry: ReceivedEntry): ReceivedEntry => {
        const { delivery } = entry
        if (delivery.producer !== 'tool' || !('account' in delivery) || delivery.account === null)
          throw new Error('fixture: a Tool delivery with an account')
        const subject = { ...delivery.account.subject, id: 'tcall_other' }
        return { ...entry, delivery: { ...delivery, account: { ...delivery.account, subject } } }
      },
    ],
    [
      'an account delivery whose key names another revision than its account',
      'revision-mismatch',
      (s: ToolScene) => s.account,
      (entry: ReceivedEntry): ReceivedEntry => {
        const { delivery } = entry
        if (
          delivery.producer !== 'tool' ||
          delivery.key.kind !== 'account' ||
          !('account' in delivery) ||
          !delivery.account
        )
          throw new Error('fixture: a Tool account delivery')
        const key = { ...delivery.key, revision: '1' }
        return { ...entry, delivery: { producer: 'tool', key, account: delivery.account } }
      },
    ],
  ])('%s fails the Tool delivery check and is invalid', async (_case, reason, pick, change) => {
    const s = await toolScene(`judged-${reason}`)
    const entry = pick(s)
    await receive(s, entry, 'delivery')
    const f = await assembled(s, { wraps: changedEntry(s, entry, change) })

    expect(await f.consume()).toMatchObject({
      failure: { kind: 'invalid', reason: expect.stringContaining(reason) },
    })
    expect(f.commits).toHaveLength(0)
  })
})

describe('the operation identity', () => {
  it('two independent reads of the same entries derive the same operation', async () => {
    const s = await toolScene('same-operation')
    await receive(s, s.result, 'result')
    const lost = await assembled(s, {
      wraps: {
        commitEntries: async () => {
          throw new Error('store went away')
        },
      },
    })
    expect(await lost.consume()).toMatchObject({ failure: { kind: 'commit-unknown' } })

    const next = await assembled(s)
    expect(ok(await next.consume())).toMatchObject({ committed: true })

    expect(next.commits[0]?.observation).not.toBe(lost.commits[0]?.observation)
    expect(next.commits[0]?.observation.operation).toBe(lost.commits[0]?.observation.operation)
  })
})

describe('a result that arrives after its Run is terminal', () => {
  it('is committed under the original consumption binding; what it means for the ended Run is Session’s', async () => {
    const s = await toolScene('late')
    const before = ok(await s.backend.transactions.readWork(s.access))
    if (before.run.kind !== 'active') throw new Error('fixture: an active Run')
    const run = before.run.run
    ok(await cancel(s))
    const { material: _material, ...draft } = s.result
    await receive(
      s,
      s.result,
      'late',
      materialOf(s.access.tenant, draft, value => withDelivery(value, { relation: 'late' })),
    )
    const f = await assembled(s)

    expect(ok(await f.consume())).toMatchObject({ committed: true, progress: { through: '1' } })

    const observation = f.commits[0]!.observation
    expect(observation.run).toBe(run)
    const call = { kind: 'tool', call: s.account.delivery.key.reference }
    expect(observation.items[0]?.interpretation).toMatchObject([
      { kind: 'execution', producer: call },
      { kind: 'account', producer: call },
    ])
    const after = ok(await s.backend.transactions.readWork(s.access))
    expect(after.run).toMatchObject({ kind: 'terminal', terminal: { run } })
    expect(after.consumptions.map(item => item.binding)).toEqual(
      before.consumptions.map(item => item.binding),
    )
    expect(entriesKinds(s)).toEqual([
      'call.execution-fact',
      'account.linked',
      'entries.interpreted',
    ])
  })
})

describe('an entry whose call Session has not bound', () => {
  it('waits: nothing is committed, and once Session binds the call the next read commits it', async () => {
    const s = await toolScene('unbound', false)
    await receive(s, s.result, 'result')
    const f = await assembled(s)

    expect(ok(await f.consume())).toEqual({ progress: null, committed: false, waiting: 1 })
    expect(f.commits).toHaveLength(0)

    await s.bindCall()
    expect(ok(await f.consume())).toMatchObject({ committed: true, waiting: 0 })
  })
})

describe('another tenant', () => {
  it('a target of another tenant is denied and reads no Agent record', async () => {
    const s = await toolScene('tenant')
    await receive(s, s.result, 'result')
    const f = await assembled(s)
    const other = memoryOtherAccess('intruder', s.access.session)

    expect(await f.consume({ tenant: other.tenant })).toMatchObject({
      failure: { kind: 'denied' },
    })
    expect(f.reads.load).toBe(0)
  })

  it('a load that does not answer in time is unavailable and commits nothing', async () => {
    const s = await toolScene('timeout')
    await receive(s, s.result, 'result')
    const f = await assembled(s, {
      config: { timeoutMs: 20 },
      wraps: { load: () => new Promise(() => {}) },
    })

    expect(await f.consume()).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: expect.stringContaining('20 ms') },
    })
    expect(f.commits).toHaveLength(0)
  })

  it('a commit that does not answer in time is commit-unknown, not a plain failure', async () => {
    const s = await toolScene('commit-timeout')
    await receive(s, s.result, 'result')
    const f = await assembled(s, {
      config: { timeoutMs: 20 },
      wraps: { commitEntries: () => new Promise(() => {}) },
    })

    expect(await f.consume()).toMatchObject({ failure: { kind: 'commit-unknown' } })
  })

  it('refuses a configuration that is not a positive timeout and a non-negative backoff', async () => {
    const plugin = createSessionToolLogConsumptionPlugin({ toolDeliveries: reader }).plugin
    const validate = plugin.Config['~standard'].validate
    expect(validate({ timeoutMs: 0 })).toMatchObject({ issues: [{ path: ['timeoutMs'] }] })
    expect(validate({ retryBackoffMs: -1 })).toMatchObject({
      issues: [{ path: ['retryBackoffMs'] }],
    })
    expect(validate(undefined)).toEqual({ value: {} })
    expect(validate({ timeoutMs: 5, retryBackoffMs: 0 })).toEqual({
      value: { timeoutMs: 5, retryBackoffMs: 0 },
    })
  })
})

describe('AD-06 trigger: the event of the Journal plugin wakes the consumption', () => {
  const settle = () => new Promise<void>(resolve => setTimeout(resolve, 50))
  /** Past the first waits of a retry. */
  const quiet = () => new Promise<void>(resolve => setTimeout(resolve, 400))
  const coordinator = (s: ToolScene): SessionToolLogConsumptionInput['coordinator'] => {
    return async () => succeed(s.access.principal as unknown)
  }
  const published = (f: Awaited<ReturnType<typeof assembled>>, s: ToolScene) =>
    f.ctx.parallel(
      'session-adapters/agent-published',
      s.access.tenant,
      s.access.session,
      s.execution,
    )

  it('a received write followed by the event is consumed once, with no call to consume', async () => {
    const s = await toolScene('trigger')
    const f = await assembled(s, { coordinator: coordinator(s) })
    await receive(s, s.result, 'trigger')
    await published(f, s)
    await settle()
    expect(f.commits).toHaveLength(1)
    expect(await progressOf(s)).toMatchObject({ through: '1', execution: s.execution })
    expect(entriesKinds(s)).toEqual([
      'call.execution-fact',
      'account.linked',
      'entries.interpreted',
    ])
  })

  it('the same event again commits nothing more', async () => {
    const s = await toolScene('trigger-again')
    const f = await assembled(s, { coordinator: coordinator(s) })
    await receive(s, s.result, 'trigger-again')
    await published(f, s)
    await settle()
    await published(f, s)
    await published(f, s)
    await settle()
    expect(f.commits).toHaveLength(1)
    expect(entriesKinds(s)).toHaveLength(3)
  })

  it('the execution changes while its entries are read: that round commits nothing and warns nothing, and the round the change wakes commits the entries', async () => {
    const s = await toolScene('trigger-moved')
    let loads = 0
    const f = await assembled(s, {
      coordinator: coordinator(s),
      wraps: {
        load: async input => {
          loads += 1
          const loaded = await s.view.status(input)
          return 'ok' in loaded && loads === 2
            ? succeed({ ...loaded.ok, revision: `${loaded.ok.revision}-moved` as never })
            : loaded
        },
      },
    })
    const warned = () => f.logged.filter(line => line.type === 'warn').map(line => line.text)
    await receive(s, s.result, 'trigger-moved')
    await published(f, s)
    await settle()
    expect(loads).toBe(2)
    expect(f.commits).toHaveLength(0)
    expect(warned()).toEqual([])

    await published(f, s)
    await settle()
    expect(f.commits).toHaveLength(1)
    expect(await progressOf(s)).toMatchObject({ through: '1', execution: s.execution })
    expect(warned()).toEqual([])
  })

  const refusedOnce = (s: ToolScene, failure: SessionFailure) => {
    let refuse = true
    return async (input: Parameters<SessionTransactionPort<string>['commitEntries']>[0]) => {
      if (!refuse) return s.backend.transactions.commitEntries(input)
      refuse = false
      return fail(failure)
    }
  }

  it('a commit that answers unavailable is made again after a backoff, with no later event, and once', async () => {
    const s = await toolScene('trigger-retried')
    const commitEntries = refusedOnce(s, {
      kind: 'unavailable',
      owner: 'session-storage',
      diagnostic: 'rolled back',
    })
    const f = await assembled(s, { coordinator: coordinator(s), wraps: { commitEntries } })
    await receive(s, s.result, 'trigger-retried')
    await published(f, s)
    await vi.waitFor(async () => expect(await progressOf(s)).toMatchObject({ through: '1' }), {
      timeout: 5000,
    })
    await quiet()
    expect(f.commits).toHaveLength(2)
    expect(f.commits[1]?.observation).toEqual(f.commits[0]?.observation)
  })

  it('a commit that is refused for good is sent once', async () => {
    const s = await toolScene('trigger-refused-for-good')
    const commitEntries = refusedOnce(s, { kind: 'denied', action: 'commitEntries' })
    const f = await assembled(s, { coordinator: coordinator(s), wraps: { commitEntries } })
    await receive(s, s.result, 'trigger-refused-for-good')
    await published(f, s)
    await quiet()
    expect(f.commits).toHaveLength(1)
    expect(await progressOf(s)).toBeUndefined()
  })

  it('a commit that stood, though nobody was told so twice, still wakes the interpretation, and once', async () => {
    const s = await toolScene('trigger-unknown-stood')
    let unknown = 2
    const commitEntries: SessionTransactionPort<string>['commitEntries'] = async input => {
      const answer = await s.backend.transactions.commitEntries(input)
      if (unknown === 0) return answer
      unknown -= 1
      return fail({ kind: 'commit-unknown', operation: input.observation.operation })
    }
    const f = await assembled(s, { coordinator: coordinator(s), wraps: { commitEntries } })
    let woken = 0
    f.ctx.on('session-adapters/entries-consumed', () => void (woken += 1))
    await receive(s, s.result, 'trigger-unknown-stood')
    await published(f, s)
    await vi.waitFor(() => expect(woken).toBe(1), { timeout: 5000 })
    await quiet()
    expect(f.commits).toHaveLength(2)
    expect(woken).toBe(1)
  })

  it('an execution whose records are settled is asked about once: there is nothing to wait for', async () => {
    const s = await toolScene('trigger-settled')
    const load = async () => fail({ kind: 'terminal' as const })
    const f = await assembled(s, { coordinator: coordinator(s), wraps: { load } })
    await published(f, s)
    await quiet()
    expect(f.reads.load).toBe(1)
    expect(f.logged.filter(line => line.type === 'warn')).toEqual([])
  })

  it('a coordinator that cannot be asked now is asked again after a backoff, with no later event', async () => {
    const s = await toolScene('trigger-principal-later')
    let asked = 0
    const f = await assembled(s, {
      coordinator: async () => {
        asked += 1
        if (asked === 1) throw new Error('the directory is away')
        if (asked === 2)
          return fail({ kind: 'unavailable', owner: 'principals', diagnostic: 'starting' })
        return succeed(s.access.principal as unknown)
      },
    })
    await receive(s, s.result, 'trigger-principal-later')
    await published(f, s)
    await vi.waitFor(async () => expect(await progressOf(s)).toMatchObject({ through: '1' }), {
      timeout: 5000,
    })
    expect(asked).toBe(3)
    expect(f.commits).toHaveLength(1)
  })

  it('a material no reader here knows is read once: no wait brings one', async () => {
    const s = await toolScene('trigger-unadopted')
    const f = await assembled(s, { coordinator: coordinator(s), reader: null })
    await receive(s, s.result, 'trigger-unadopted')
    await published(f, s)
    await quiet()
    expect(f.reads.work).toBe(1)
  })

  it('a stopped plugin does not consume after the event', async () => {
    const s = await toolScene('trigger-stopped')
    const f = await assembled(s, { coordinator: coordinator(s) })
    await receive(s, s.result, 'trigger-stopped')
    await f.plugin.dispose()
    await published(f, s)
    await settle()
    expect(f.commits).toHaveLength(0)
  })

  it('an event whose work is under way when the plugin stops commits nothing', async () => {
    const s = await toolScene('trigger-in-flight')
    let release!: () => void
    const held = new Promise<void>(resolve => {
      release = resolve
    })
    let asked!: () => void
    const wasAsked = new Promise<void>(resolve => {
      asked = resolve
    })
    const f = await assembled(s, {
      coordinator: async () => {
        asked()
        await held
        return succeed(s.access.principal as unknown)
      },
    })
    await receive(s, s.result, 'trigger-in-flight')
    await published(f, s)
    await wasAsked
    await f.plugin.dispose()
    release()
    await settle()
    expect(f.commits).toHaveLength(0)
    expect(entriesKinds(s)).toEqual([])
  })

  it('a plugin given no coordinator has no trigger', async () => {
    const s = await toolScene('trigger-none')
    const f = await assembled(s)
    await receive(s, s.result, 'trigger-none')
    await published(f, s)
    await settle()
    expect(f.commits).toHaveLength(0)
  })

  it('a plugin given no coordinator says once that it consumes nothing by itself', async () => {
    const s = await toolScene('trigger-none-warn')
    const f = await assembled(s)
    const said = f.logged.filter(line => line.text.includes('AD-06 consumes nothing by itself'))
    expect(said).toHaveLength(1)
    expect(said[0]?.type).toBe('warn')
    const other = await toolScene('trigger-some-warn')
    const withCoordinator = await assembled(other, { coordinator: coordinator(other) })
    expect(withCoordinator.logged.filter(line => line.text.includes('AD-06'))).toEqual([])
  })

  it('a coordinator that refuses the principal commits nothing and reads no Agent record', async () => {
    const s = await toolScene('trigger-refused')
    const f = await assembled(s, {
      coordinator: async () => fail({ kind: 'denied', action: 'coordinator-principal' }),
    })
    await receive(s, s.result, 'trigger-refused')
    await published(f, s)
    await settle()
    expect(f.commits).toHaveLength(0)
    expect(f.reads).toEqual({ work: 0, load: 0, material: 0 })
  })
})

describe('loading and stopping on real Cordis 4.1.0', () => {
  it.each(ALL)('stays pending while %s is absent, and works once it arrives', async missing => {
    const s = await toolScene(`absent-${missing}`)
    await receive(s, s.result, 'result')
    const f = await assembled(s, { mountOnly: ALL.filter(name => name !== missing) })

    expect(await f.consume()).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(f.reads).toEqual({ work: 0, load: 0, material: 0 })

    await mount(f.ctx, f.services[missing])
    expect(ok(await f.consume())).toMatchObject({ committed: true })
  })

  it('after it stops, a call answers unavailable and reads nothing', async () => {
    const s = await toolScene('stopped')
    await receive(s, s.result, 'result')
    const f = await assembled(s)
    await f.plugin.dispose()

    expect(await f.consume()).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(f.reads).toEqual({ work: 0, load: 0, material: 0 })
  })

  it('a call waiting on a read when the plugin stops answers unavailable and commits nothing', async () => {
    const s = await toolScene('stop-in-flight')
    await receive(s, s.result, 'result')
    let release!: () => void
    const held = new Promise<void>(resolve => {
      release = resolve
    })
    let reached!: () => void
    const reading = new Promise<void>(resolve => {
      reached = resolve
    })
    const f = await assembled(s, {
      wraps: {
        read: async input => {
          reached()
          await held
          return s.view.materials.read(input)
        },
      },
    })

    const answer = f.consume()
    await reading
    await f.plugin.dispose()
    release()

    expect(await answer).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(f.commits).toHaveLength(0)
    expect(await progressOf(s)).toBeUndefined()
  })

  it('stopping in the backoff after a commit-unknown answers commit-unknown: the commit may have landed', async () => {
    const s = await toolScene('stop-after-unknown')
    await receive(s, s.result, 'result')
    let stop!: () => Promise<unknown>
    const f = await assembled(s, {
      wraps: {
        commitEntries: async input => {
          ok(await s.backend.transactions.commitEntries(input))
          await stop()
          return fail({ kind: 'commit-unknown', operation: input.observation.operation })
        },
      },
    })
    stop = () => f.plugin.dispose()

    const answer = await f.consume()

    expect(answer).toEqual({
      failure: { kind: 'commit-unknown', operation: f.commits[0]?.observation.operation },
    })
    expect(f.commits).toHaveLength(1)
    expect(await progressOf(s)).toMatchObject({ through: '1' })
  })
})

describe('a round reads only the entries after the saved position', () => {
  type ToolAccount = Extract<
    ReceivedEntry['delivery'],
    { producer: 'tool'; key: { kind: 'account' } }
  >
  const isToolAccount = (delivery: ReceivedEntry['delivery']): delivery is ToolAccount =>
    delivery.producer === 'tool' && delivery.key.kind === 'account'

  function accountAt(s: ToolScene, at: number): ReceivedEntry {
    const { delivery } = s.account
    if (!isToolAccount(delivery)) throw new Error('fixture: a Tool account entry')
    const revision = String(at)
    const key = { ...delivery.key, event: `event-${at}`, revision }
    return {
      ...s.account,
      delivery: { ...delivery, key, account: { ...delivery.account, revision } },
    }
  }

  async function lastRoundReads(prefix: number) {
    const s = await toolScene(`position-${prefix}`)
    await receive(s, s.result, 'result')
    const read: number[] = []
    const f = await assembled(s, {
      wraps: {
        entries: async input => {
          const page = await s.view.entries.read(input)
          if ('ok' in page) read.push(page.ok.items.length)
          return page
        },
      },
    })
    ok(await f.consume())
    for (let at = 1; at <= prefix; at += 1) {
      await receive(s, accountAt(s, at), `a${at}`)
      ok(await f.consume())
    }
    await receive(s, accountAt(s, prefix + 1), 'last')
    read.length = 0
    const answer = ok(await f.consume())
    expect(answer).toMatchObject({ committed: true, progress: { through: String(prefix + 2) } })
    return read.reduce((sum, items) => sum + items, 0)
  }

  it('the entries read by one round stay the same at three history lengths', async () => {
    const tiers = [await lastRoundReads(4), await lastRoundReads(16), await lastRoundReads(48)]

    expect(tiers).toEqual([1, 1, 1])
  })
})

describe('a backgrounded call: the placeholder and the outcome', () => {
  const resultMaterial = (s: ToolScene) => outcomeMaterial(s.access.tenant, s.result)

  const producerOf = (s: ToolScene) => ({
    kind: 'tool' as const,
    call: s.account.delivery.key.reference,
  })

  async function placed(name: string) {
    const s = await toolScene(name)
    const entry = placeholderEntry(s.account)
    await receive(s, entry, 'placeholder', placeholderMaterial(s.access.tenant, entry))
    return s
  }

  it('a placeholder commits call.backgrounded and lists the consumption among the placeholders', async () => {
    const s = await placed('bg-placeholder')
    const f = await assembled(s)
    expect(ok(await f.consume())).toMatchObject({ committed: true, progress: { through: '1' } })
    expect(entriesKinds(s)).toEqual(['call.backgrounded', 'entries.interpreted'])
    expect(f.commits[0]!.observation.items[0]!.interpretation).toEqual([
      {
        kind: 'backgrounded',
        producer: producerOf(s),
        source: f.commits[0]!.observation.items[0]!.fact,
        label: { intent: 'build', tool: 'Shell', command: 'execute', preview: 'pnpm build' },
        how: 'control',
      },
    ])
    const work = ok(await s.backend.transactions.readWork(s.access))
    expect(work.backgroundPlaceholders).toEqual([s.account.consumption])
  })

  it('the outcome settles and accepts one system reminder in one commit; a replay adds nothing', async () => {
    const s = await placed('bg-outcome')
    const f = await assembled(s)
    ok(await f.consume())
    await receive(s, s.result, 'result', resultMaterial(s))
    const before = s.backend.controls.entriesOf(s.access.tenant, s.access.session).length
    expect(ok(await f.consume())).toMatchObject({ committed: true, progress: { through: '2' } })
    const added = s.backend.controls.entriesOf(s.access.tenant, s.access.session).slice(before)
    expect(added.map(entry => entry.kind)).toEqual([
      'call.execution-fact',
      'account.linked',
      'call.background-settled',
      'message.system_reminder',
      'intake.routed',
      'entries.interpreted',
    ])
    expect(new Set(added.map(entry => entry.revision)).size).toBe(1)
    const input = backgroundInputId(producerOf(s), 'tres_1')
    const work = ok(await s.backend.transactions.readWork(s.access))
    expect(work.backgroundPlaceholders).toEqual([])
    expect(work.pending.filter(item => item === input)).toHaveLength(1)
    const stored = ok(await s.backend.transactions.readInput({ ...s.access, input }))
    expect(stored.message.role).toBe('system_reminder')
    const [named, head, ...rest] = stored.message.blocks
    expect((named as { text: string }).text).toMatch(
      /^This is background call b1 \(Shell execute: /u,
    )
    expect(head).toMatchObject({ kind: 'text' })
    expect((head as { text: string }).text).toContain(`The background call ${s.call} completed`)
    expect(rest).toEqual([OUTCOME_CONTENT])

    expect(ok(await f.consume())).toMatchObject({ committed: false })
    const again = ok(await s.backend.transactions.readWork(s.access))
    expect(again.pending.filter(item => item === input)).toHaveLength(1)
    expect(s.backend.controls.entriesOf(s.access.tenant, s.access.session)).toHaveLength(
      before + added.length,
    )
  })

  it('hands over what the tool said the call came to beside the reminder, which does not say it', async () => {
    const s = await placed('bg-brief')
    const f = await assembled(s)
    ok(await f.consume())
    const said = outcomeMaterial(s.access.tenant, s.result, { brief: '12 条都过' })
    await receive(s, s.result, 'result', said)
    ok(await f.consume())
    const input = backgroundInputId(producerOf(s), 'tres_1')
    const routed = s.backend.controls
      .entriesOf(s.access.tenant, s.access.session)
      .filter(entry => entry.kind === 'intake.routed')
    expect(JSON.stringify(routed.at(-1)?.payload)).toContain('12 条都过')
    const stored = ok(await s.backend.transactions.readInput({ ...s.access, input }))
    expect(JSON.stringify(stored.message)).not.toContain('12 条都过')
  })

  // A node of a loop that waits for its own call keeps the outcome: Agent says so of the consumer.
  it('the outcome of a call a loop node waits for names the execution that waits, settles the call and admits no input while its Run goes on', async () => {
    const s = await toolScene('bg-awaited', true, work => ({
      owner: '@omne-harness/agent',
      work,
      position: 'loop-call-2',
      purpose: 'action',
    }))
    const entry = placeholderEntry(s.account)
    await receive(s, entry, 'placeholder', placeholderMaterial(s.access.tenant, entry))
    const f = await assembled(s)
    ok(await f.consume())
    expect(ok(await s.backend.transactions.readWork(s.access)).backgroundPlaceholders).toEqual([
      s.account.consumption,
    ])
    await receive(s, s.result, 'result', resultMaterial(s))
    const before = s.backend.controls.entriesOf(s.access.tenant, s.access.session).length
    ok(await f.consume())
    expect(f.commits.at(-1)!.observation.items[0]!.interpretation.at(-1)).toMatchObject({
      kind: 'background-outcome',
      ended: 'completed',
      awaitedBy: String(s.execution),
    })
    const added = s.backend.controls.entriesOf(s.access.tenant, s.access.session).slice(before)
    expect(added.map(item => item.kind)).toEqual([
      'call.execution-fact',
      'account.linked',
      'call.background-settled',
      'entries.interpreted',
    ])
    const work = ok(await s.backend.transactions.readWork(s.access))
    expect(work.backgroundPlaceholders).toEqual([])
    expect(work.pending).not.toContain(backgroundInputId(producerOf(s), 'tres_1'))
  })

  it.each([
    ['an action a model proposed', { position: 'step-1/tool/0' }],
    ['a consumer of another owner', { owner: 'another-owner' }],
    ['a consumer of another purpose', { purpose: 'result' }],
  ])(
    'the outcome of %s names nobody who waits: it is handed over as before',
    async (_name, part) => {
      const s = await toolScene(`bg-handed-${String(Object.keys(part)[0])}`, true, work => ({
        owner: '@omne-harness/agent',
        work,
        position: 'loop-call-2',
        purpose: 'action',
        ...part,
      }))
      const entry = placeholderEntry(s.account)
      await receive(s, entry, 'placeholder', placeholderMaterial(s.access.tenant, entry))
      await receive(s, s.result, 'result', resultMaterial(s))
      const f = await assembled(s)
      ok(await f.consume())
      const outcome = f.commits[0]!.observation.items[1]!.interpretation.at(-1)
      expect(outcome).toMatchObject({ kind: 'background-outcome' })
      expect(outcome).not.toHaveProperty('awaitedBy')
      const work = ok(await s.backend.transactions.readWork(s.access))
      expect(work.pending).toContain(backgroundInputId(producerOf(s), 'tres_1'))
    },
  )

  it('a placeholder and the outcome read in one range commit together', async () => {
    const s = await placed('bg-range')
    await receive(s, s.result, 'result', resultMaterial(s))
    const f = await assembled(s)
    ok(await f.consume())
    expect(f.commits).toHaveLength(1)
    expect(
      f.commits[0]!.observation.items.map(item => item.interpretation.map(part => part.kind)),
    ).toEqual([['backgrounded'], ['execution', 'account', 'background-outcome']])
    const work = ok(await s.backend.transactions.readWork(s.access))
    expect(work.pending).toContain(backgroundInputId(producerOf(s), 'tres_1'))
  })
})
