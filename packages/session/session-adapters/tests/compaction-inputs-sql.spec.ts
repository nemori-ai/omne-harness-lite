import { contextEpochOf } from '../src/cordis/history-epoch.ts'
import { expect, it } from 'vitest'
import { decodeActionId } from '@omne-harness/agent-contract'
import { sampleCompactionInput } from '@omne-harness/agent-contract/testing'
import { succeed } from '@omne-harness/operation-result'
import { judgeMessage, parseRecordEntryRef, projectMessage } from '@omne-harness/message'
import { operationId } from '@omne-harness/session-contract/testing'
import type { SqlStorage } from '@omne-harness/sql-contract'
import {
  SESSION_COMPACTION_INPUT_CHECK_HANDLER,
  SESSION_FROZEN_MESSAGES_HANDLER,
} from '@omne-harness/session-storage-sql/participants'
import { unpackText } from '@omne-harness/sql-contract/worker'
import {
  createSqlCompactionInputs,
  type SessionCompactionInputsOptions,
} from '../src/cordis/compaction-inputs-sql.ts'
import { sqlScene, takeInputs, type SqlScene } from './fixtures/sql-scene.ts'
import { evidence, ok } from './fixtures/common-journal.ts'

function options(s: SqlScene): SessionCompactionInputsOptions<string> {
  return {
    storage: s.storage,
    combination: s.combination,
    tenantDomainLookup: { lookup: async () => ({ kind: 'ready', domain: s.domain }) },
    sessionAccessCheck: { check: async () => ({ kind: 'allowed', evidence: s.grant }) },
    sessionOf: async () => succeed(s.access.session),
  }
}

async function inputOf(s: SqlScene) {
  ok(await s.view.loopJournal.openLoop(s.openInput))
  await takeInputs(s, s.view)
  const { outputMessageId: _allocatedByHolder, ...sample } = sampleCompactionInput()
  const page = ok(
    await s.port.history.readModelView({
      ...s.access,
      basis: null,
      after: null,
      pageBytes: 100000,
    }),
  )
  if (page.kind !== 'page' || page.rows.length === 0)
    throw new Error('expected model-visible input')
  const context = ok(
    await s.port.history.readCompactionContext({ ...s.access, basis: page.basis, coverTo: null }),
  )
  if (context.kind !== 'context') throw new Error('expected current history evidence')
  const { value } = context
  const entries = page.rows.flatMap(row => {
    const ref = parseRecordEntryRef(row.entry)
    if (ref === null) throw new Error('missing history identity')
    const projected = projectMessage(row.message, 'toModel')
    return projected === null
      ? []
      : [
          {
            ref,
            sequence: String(BigInt(row.seq) - 1n),
            message: projected.message,
            represented: [projected.message],
          },
        ]
  })
  const visible = new Set(entries.map(entry => entry.ref))
  const epoch = contextEpochOf(page.basis.epoch)
  if (epoch === undefined) throw new Error('fixture epoch')
  return {
    ...sample,
    history: {
      ...sample.history,
      epoch,
      origin: value.origin,
      upper: value.covered.at(-1)!.ref,
      base: value.base,
      entries,
      logOrder: [...value.covered, ...value.after].map(row => row.ref),
      protected: value.open.filter(ref => visible.has(ref)),
      barriers: value.open.filter(ref => !visible.has(ref)),
    },
  }
}

it.each(['compaction-input-sql', 'compaction-input-%0a'])(
  'recovers frozen input and checks access for %s',
  async name => {
    const s = await sqlScene(name, { storage: 'real' })
    try {
      const value = await inputOf(s)
      const configuration = options(s)
      const ref = ok(
        await createSqlCompactionInputs(configuration).freeze({
          ...s.access,
          execution: s.execution,
          preparation: ok(decodeActionId('prepare')),
          value,
        }),
      )
      const cold = createSqlCompactionInputs(configuration)
      expect(ok(await cold.read({ ...s.access, reference: ref })).history).toEqual(value.history)
      const denied = createSqlCompactionInputs({
        ...configuration,
        sessionAccessCheck: { check: async () => ({ kind: 'denied' }) },
      })
      expect(await denied.read({ ...s.access, reference: ref })).toHaveProperty(
        'failure.kind',
        'denied',
      )
    } finally {
      await s.close()
    }
  },
)

it('refuses an incomplete current history even when every supplied message is authentic', async () => {
  const s = await sqlScene('compaction-input-incomplete')
  try {
    const message = judgeMessage({
      ...sampleCompactionInput().history.entries[0]!.message,
      role: 'system_reminder',
    })
    if (!('ok' in message)) throw new Error('expected reminder')
    const snapshot = ok(await s.port.readWork(s.access))
    ok(
      await s.port.commit({
        access: s.access,
        command: {
          kind: 'commitDerived',
          input: {
            ...s.access,
            operation: operationId('reminder'),
            expected: snapshot.revision,
            value: { kind: 'context-reminder', message: message.ok, source: evidence('reminder') },
          },
        },
        guards: [],
      }),
    )
    const value = await inputOf(s)
    const omitted = {
      ...value,
      history: { ...value.history, entries: value.history.entries.slice(0, -1) },
    }
    expect(
      await createSqlCompactionInputs(options(s)).freeze({
        ...s.access,
        execution: s.execution,
        preparation: ok(decodeActionId('prepare')),
        value: omitted,
      }),
    ).toHaveProperty('failure.kind', 'invalid')
  } finally {
    await s.close()
  }
})

it('recognizes a lost publication receipt under its original operation', async () => {
  const s = await sqlScene('compaction-input-unknown')
  try {
    const value = await inputOf(s)
    s.controls?.loseNextReply()
    const ref = ok(
      await createSqlCompactionInputs(options(s)).freeze({
        ...s.access,
        execution: s.execution,
        preparation: ok(decodeActionId('prepare')),
        value,
      }),
    )
    expect(
      ok(await createSqlCompactionInputs(options(s)).read({ ...s.access, reference: ref })).history,
    ).toEqual(value.history)
  } finally {
    await s.close()
  }
})

it('recovers the model-visible projection from original log references without exposing private blocks', async () => {
  const s = await sqlScene('compaction-input-visibility')
  try {
    const sample = sampleCompactionInput().history.entries[0]!.message
    const message = judgeMessage({
      ...sample,
      role: 'system_reminder',
      blocks: [
        ...sample.blocks,
        {
          kind: 'text',
          id: 'private',
          visibility: { toHuman: true, toModel: false },
          text: 'private log annotation',
        },
      ],
    })
    if (!('ok' in message)) throw new Error('fixture reminder')
    const snapshot = ok(await s.port.readWork(s.access))
    ok(
      await s.port.commit({
        access: s.access,
        command: {
          kind: 'commitDerived',
          input: {
            ...s.access,
            operation: operationId('visible-reminder'),
            expected: snapshot.revision,
            value: { kind: 'context-reminder', message: message.ok, source: evidence('reminder') },
          },
        },
        guards: [],
      }),
    )
    const value = await inputOf(s)
    const ref = ok(
      await createSqlCompactionInputs(options(s)).freeze({
        ...s.access,
        execution: s.execution,
        preparation: ok(decodeActionId('prepare')),
        value,
      }),
    )
    const cold = ok(
      await createSqlCompactionInputs(options(s)).read({ ...s.access, reference: ref }),
    )
    expect(cold.history).toEqual(value.history)
    expect(JSON.stringify(cold)).not.toContain('private log annotation')
    const original = ok(
      await s.port.history.readModelView({
        ...s.access,
        basis: null,
        after: null,
        pageBytes: 100000,
      }),
    )
    expect(JSON.stringify(original)).toContain('private log annotation')
  } finally {
    await s.close()
  }
})

it('freezes references to existing history and recovers them after the current epoch has moved', async () => {
  const s = await sqlScene('compaction-input-references')
  try {
    const value = await inputOf(s)
    const blobs = () =>
      s.controls?.select('SELECT payload FROM sl_blob').rows.map(row => {
        const cell = row[0]
        if (!(cell instanceof Uint8Array)) throw new Error('expected packed body')
        return unpackText(cell)
      }) ?? []
    // The Agent records already hold the message of the input the execution took.
    const before = new Set(blobs())
    const ref = ok(
      await createSqlCompactionInputs(options(s)).freeze({
        ...s.access,
        execution: s.execution,
        preparation: ok(decodeActionId('prepare')),
        value,
      }),
    )
    const stored = blobs().filter(payload => !before.has(payload))
    expect(stored.length).toBeGreaterThan(0)
    const body = value.history.entries[0]!.message.blocks.find(block => block.kind === 'text')
    if (body?.kind !== 'text') throw new Error('expected fixture text')
    expect(stored.some(payload => payload.includes(body.text))).toBe(false)
    s.controls?.select("UPDATE sl_journal SET epoch = 'later-epoch'")
    expect(
      ok(await createSqlCompactionInputs(options(s)).read({ ...s.access, reference: ref })).history,
    ).toEqual(value.history)
  } finally {
    await s.close()
  }
})

const reading = (s: SqlScene, read: SqlStorage['read']): SqlScene['storage'] =>
  new Proxy(s.storage, {
    get(target, key) {
      if (key === 'read') return read
      const value: unknown = Reflect.get(target, key)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })

async function remind(s: SqlScene, times: number) {
  const sample = sampleCompactionInput().history.entries[0]!.message
  const message = judgeMessage({ ...sample, role: 'system_reminder' })
  if (!('ok' in message)) throw new Error('fixture reminder')
  for (let at = 0; at < times; at += 1) {
    const snapshot = ok(await s.port.readWork(s.access))
    ok(
      await s.port.commit({
        access: s.access,
        command: {
          kind: 'commitDerived',
          input: {
            ...s.access,
            operation: operationId(`reminder-${at}`),
            expected: snapshot.revision,
            value: { kind: 'context-reminder', message: message.ok, source: evidence('reminder') },
          },
        },
        guards: [],
      }),
    )
  }
}

it('asks whether the frozen history is current in one size, however long the history is', async () => {
  const asked = async (name: string, reminders: number) => {
    const s = await sqlScene(name)
    try {
      await remind(s, reminders)
      const value = await inputOf(s)
      const sizes: number[] = []
      const storage = reading(s, request => {
        if (request.handler === SESSION_COMPACTION_INPUT_CHECK_HANDLER)
          sizes.push(JSON.stringify(request.input).length)
        return s.storage.read(request)
      })
      ok(
        await createSqlCompactionInputs({ ...options(s), storage }).freeze({
          ...s.access,
          execution: s.execution,
          preparation: ok(decodeActionId('prepare')),
          value,
        }),
      )
      return { entries: value.history.entries.length, sizes }
    } finally {
      await s.close()
    }
  }
  const short = await asked('compaction-input-short', 1)
  const long = await asked('compaction-input-longs', 40)
  expect(long.entries).toBe(short.entries + 39)
  expect(long.sizes).toEqual(short.sizes)
  expect(short.sizes).toHaveLength(1)
})

it('answers a read over a storage limit as invalid, not as a dependency to wait for', async () => {
  const s = await sqlScene('compaction-input-limit')
  try {
    const value = await inputOf(s)
    const frozen = async (reason: 'read_limit' | 'overloaded') =>
      createSqlCompactionInputs({
        ...options(s),
        storage: reading(s, async () => ({ kind: 'unavailable', reason }) as never),
      }).freeze({
        ...s.access,
        execution: s.execution,
        preparation: ok(decodeActionId('prepare')),
        value,
      })
    expect(await frozen('read_limit')).toHaveProperty('failure.kind', 'invalid')
    expect(await frozen('overloaded')).toHaveProperty('failure.kind', 'unavailable')
  } finally {
    await s.close()
  }
})

it('stores a frozen input larger than one command may be, and names it only once all of it is stored', async () => {
  const s = await sqlScene('compaction-input-large')
  try {
    const value = await inputOf(s)
    const [first, ...others] = value.history.entries
    const shown = (at: number, text: string) => {
      const judged = judgeMessage({
        ...first!.message,
        id: `msg_${String(at).padStart(22, '0')}`,
        blocks: [{ kind: 'text', id: 'said', text, visibility: { toModel: true, toHuman: true } }],
      })
      if (!('ok' in judged)) throw new Error('fixture message')
      return judged.ok
    }
    const large = Array.from({ length: 26 }, (_, at) => shown(at, `${at}`.repeat(20_000)))
    const small = Array.from({ length: 200 }, (_, at) => shown(at + 40, 'small'))
    const represented = [...large, ...small, shown(5_000, '"\\'.repeat(60_000))]
    const history = { ...value.history, entries: [{ ...first!, represented }, ...others] }
    const operations: string[] = []
    const bytes: number[] = []
    const sent: string[] = []
    const down = { at: 2 }
    const storage = new Proxy(s.storage, {
      get(target, key) {
        const own: unknown = Reflect.get(target, key)
        if (key === 'commit')
          return async (request: Parameters<SqlStorage['commit']>[0]) => {
            if (operations.length === down.at)
              return { kind: 'rejected_before_accept', reason: 'queue_full' }
            operations.push(request.identity.operation)
            sent.push(JSON.stringify(request.commands))
            bytes.push(Buffer.byteLength(sent.at(-1)!))
            return target.commit(request)
          }
        return typeof own === 'function' ? own.bind(target) : own
      },
    })
    const inputs = createSqlCompactionInputs({ ...options(s), storage })
    const request = {
      ...s.access,
      execution: s.execution,
      preparation: ok(decodeActionId('prepare')),
      value: { ...value, history },
    }
    expect(await inputs.freeze(request)).toHaveProperty('failure.kind', 'unavailable')
    down.at = -1
    const reference = ok(await inputs.freeze(request))
    expect(Math.max(...bytes)).toBeLessThan(1_048_576)
    expect(bytes.slice(2).reduce((sum, each) => sum + each)).toBeGreaterThan(1_048_576)
    expect(operations.slice(2, 4)).toEqual(operations.slice(0, 2))
    // What names the rest is stored with the last of it: a freeze that stopped half-way left nothing to read.
    const naming = sent.map(commands => commands.includes(reference.source.digest))
    expect(naming).toEqual(sent.map((_, at) => at === sent.length - 1))
    const cold = createSqlCompactionInputs(options(s))
    expect(ok(await cold.read({ ...s.access, reference })).history).toEqual(history)
  } finally {
    await s.close()
  }
})

it('tells a history that moved on, a body that is gone and a body that is another from what it froze', async () => {
  const s = await sqlScene('compaction-input-other')
  try {
    const value = await inputOf(s)
    const request = {
      ...s.access,
      execution: s.execution,
      preparation: ok(decodeActionId('prepare')),
      value,
    }
    const store = createSqlCompactionInputs(options(s))
    const moved = value.history.epoch.replace(/epoch:\d+/u, 'epoch:99')
    expect(moved).not.toBe(value.history.epoch)
    expect(
      await store.freeze({
        ...request,
        value: { ...value, history: { ...value.history, epoch: moved as never } },
      }),
    ).toEqual({ failure: { kind: 'changed' } })
    const reference = ok(await store.freeze(request))
    const readWith = (payload: string | null) =>
      createSqlCompactionInputs({
        ...options(s),
        storage: reading(s, async asked => {
          const read = await s.storage.read(asked)
          if (asked.handler !== SESSION_FROZEN_MESSAGES_HANDLER || read.kind !== 'read') return read
          const { messages, ...rest } = read.output as { messages: { entry: string }[] }
          const other = messages.map(({ entry }) => ({ entry, payload }))
          return { ...read, output: { ...rest, messages: other } as never }
        }),
      }).read({ ...s.access, reference })
    expect(await readWith(null)).toEqual({ failure: { kind: 'reclaimed' } })
    const another = { ...value.history.entries[0]!.message, id: `msg_${'9'.repeat(22)}` }
    expect(await readWith(JSON.stringify(another))).toEqual({
      failure: expect.objectContaining({ reason: 'a frozen body differs from its digest' }),
    })
    ok(await createSqlCompactionInputs(options(s)).read({ ...s.access, reference }))
  } finally {
    await s.close()
  }
})
