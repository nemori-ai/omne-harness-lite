import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  recordKey,
  type LedgerCommitInput,
  type LedgerDomain,
  type LedgerRecord,
  type ToolLedgerStore,
} from '@omne-harness/tool'
import { isLasting } from '@omne-harness/canonical-json/record'
import { createMemoryToolLedgerStore } from '@omne-harness/tool/testing'
import { decodeToolRevision } from '@omne-harness/tool-contract/provider'
import { createSqlToolLedgerStore } from '../src/index.ts'
import { DUE_KEPT } from '../src/due-index.ts'
import { judged, keeping, LedgerKeeper, snapshotOf } from '../src/ledger-keeper.ts'
import { openApp, TENANT_A } from './fixtures/app.ts'
import { fixedRequest } from './fixtures/ledger.ts'

function revision(text: string) {
  const decoded = decodeToolRevision(text)
  if ('failure' in decoded) throw new Error('fixture revision is not legal')
  return decoded.ok
}
const DOMAIN: LedgerDomain = { kind: 'host', tenant: TENANT_A, key: 'kept' }
const OTHER: LedgerDomain = { kind: 'host', tenant: TENANT_A, key: 'other' }
const host = (key: string, value: unknown = key): LedgerRecord => ({
  kind: 'host',
  host: { key, value },
})
function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const member of Object.values(value)) frozen(member)
    Object.freeze(value)
  }
  return value
}
const keyOf = (name: string) => recordKey(host(name))

describe('the tool a record names', () => {
  const asked = (key: string, change: object = {}): LedgerRecord => {
    const request = structuredClone(fixedRequest())
    const { availability } = request
    const definition = { ...availability.definition, ...change }
    return {
      kind: 'host',
      host: {
        key,
        value: key,
        request: { ...request, availability: { ...availability, definition } },
      },
    } as LedgerRecord
  }
  const toolOf = (record: LedgerRecord) =>
    record.kind === 'host' ? record.host.request?.availability.definition : undefined

  it('is one object for every record of that tool, and another for a tool that differs', () => {
    const keeper = new LedgerKeeper()
    const [a, b, other] = [asked('a'), asked('b'), asked('c', { name: 'Another' })].map(
      keeper.stored,
    ) as [LedgerRecord, LedgerRecord, LedgerRecord]
    expect(toolOf(a)).toBeDefined()
    expect(toolOf(a)).toBe(toolOf(b))
    expect(toolOf(other)).not.toBe(toolOf(a))
    expect(b).toEqual(JSON.parse(JSON.stringify(asked('b'))))
    expect(Object.isFrozen(b) && isLasting(b)).toBe(true)
  })

  it('leaves a record that names none, or names the one held, as it is', () => {
    const keeper = new LedgerKeeper()
    const [plain, first] = [keeper.stored(host('a')), keeper.stored(asked('a'))]
    expect(keeper.stored(plain)).toBe(plain)
    expect(keeper.stored(first)).toBe(first)
  })
})

function scene() {
  const memory = createMemoryToolLedgerStore()
  const trips = { read: 0, readRecord: 0, commit: 0, due: 0 }
  const raw: Pick<ToolLedgerStore, 'read' | 'readRecord' | 'commit' | 'due'> = {
    due: (tenant, now, limit) => {
      trips.due += 1
      return memory.due(tenant, now, limit)
    },
    read: domain => {
      trips.read += 1
      return memory.read(domain)
    },
    readRecord: (domain, key) => {
      trips.readRecord += 1
      return memory.readRecord(domain, key)
    },
    commit: input => {
      trips.commit += 1
      return memory.commit(input)
    },
  }
  const keeper = new LedgerKeeper()
  const store = keeping(keeper, raw)
  let next = 0
  const put = async (via: typeof store, domain: LedgerDomain, ...records: LedgerRecord[]) => {
    const current = await memory.read(domain)
    if (current.kind !== 'complete') throw new Error('fixture read failed')
    next += 1
    const input: LedgerCommitInput = {
      domain,
      expected: current.revision,
      revision: revision(`${100 + next}`),
      writes: records.map(record => ({ kind: 'put', record })),
    }
    return via.commit(input)
  }
  const names = async (domain: LedgerDomain = DOMAIN) => {
    const answer = await store.read(domain)
    if (answer.kind !== 'complete') throw new Error(`read answered ${answer.kind}`)
    return answer.records.map(record => recordKey(record))
  }
  return {
    memory,
    trips,
    raw,
    keeper,
    store,
    put,
    names,
  }
}

it('a record read at the revision of a whole snapshot leaves it whole', () => {
  const whole = snapshotOf({ kind: 'complete', revision: revision('7'), records: [host('a')] })
  const after = judged(
    whole,
    { kind: 'complete', revision: revision('7'), record: host('a') },
    keyOf('a'),
  )
  expect(after.whole).toBe(true)
})

describe('reads after a whole read or a commit', () => {
  it('answer from the snapshot without a round trip', async () => {
    const s = scene()
    await s.put(s.store, DOMAIN, host('a'))
    expect(await s.names()).toEqual([keyOf('a')])
    const before = { ...s.trips }
    expect(await s.names()).toEqual([keyOf('a')])
    const one = await s.store.readRecord(DOMAIN, keyOf('a'))
    expect(one).toMatchObject({ kind: 'complete', record: host('a') })
    expect(s.trips).toEqual(before)
  })

  it('see every commit that went through the keeper at once, record for record like a cold read', async () => {
    const s = scene()
    await s.put(s.store, DOMAIN, host('b'))
    await s.names()
    await s.put(s.store, DOMAIN, host('a'), host('c', { deep: [1, { x: undefined }] }))
    const current = await s.memory.read(DOMAIN)
    if (current.kind !== 'complete') throw new Error('fixture read failed')
    await s.store.commit({
      domain: DOMAIN,
      expected: current.revision,
      revision: revision('500'),
      writes: [{ kind: 'delete', key: keyOf('c') }],
    })
    const reads = s.trips.read
    const kept = await s.store.read(DOMAIN)
    expect(s.trips.read).toBe(reads)
    const cold = await s.memory.read(DOMAIN)
    if (cold.kind !== 'complete' || kept.kind !== 'complete') throw new Error('read failed')
    expect(kept.revision).toBe(cold.revision)
    expect(kept.records).toEqual([host('a'), host('b')])
    expect(kept.records).toEqual(
      [...cold.records].sort((left, right) => (recordKey(left) < recordKey(right) ? -1 : 1)),
    )
  })

  it('hand out the kept record itself, frozen through and through, not a copy of it', async () => {
    const s = scene()
    await s.put(s.store, DOMAIN, host('a', { deep: [1, { x: 2 }] }))
    await s.names()
    const first = await s.store.read(DOMAIN)
    const second = await s.store.read(DOMAIN)
    const one = await s.store.readRecord(DOMAIN, keyOf('a'))
    if (first.kind !== 'complete' || second.kind !== 'complete' || one.kind !== 'complete')
      throw new Error('read failed')
    const [record] = first.records
    expect(second.records[0]).toBe(record)
    expect(one.record).toBe(record)
    const value = (record as { host: { value: { deep: [number, object] } } }).host.value
    expect([record, value, value.deep, value.deep[1]].every(part => Object.isFrozen(part))).toBe(
      true,
    )
  })

  it('keep the parts of a record that can never change as they were handed in, and copy the rest', async () => {
    const s = scene()
    const lasting = Object.freeze({ long: Object.freeze(['x', Object.freeze({ y: 1 })]) })
    const open = { z: 1 }
    await s.put(s.store, DOMAIN, host('a', { lasting, open }))
    await s.names()
    open.z = 2
    const one = await s.store.readRecord(DOMAIN, keyOf('a'))
    if (one.kind !== 'complete') throw new Error('read failed')
    const kept = one.record as { host: { value: { lasting: object; open: object } } }
    expect(kept.host.value.lasting).toBe(lasting)
    expect(kept.host.value.open).toEqual({ z: 1 })
  })

  it('count the bytes of their JSON text, however many records share a part', () => {
    const shared = fc.jsonValue({ noUnicodeString: false, maxDepth: 3 })
    fc.assert(
      fc.property(shared, fc.array(shared, { maxLength: 4 }), (part, own) => {
        const records = own.map((value, at) => host(`k${String(at)}`, { part, value }))
        const read = { kind: 'complete' as const, revision: revision('1') }
        const texts = records.map(record => Buffer.byteLength(JSON.stringify(record), 'utf8'))
        const total = texts.reduce((sum, bytes) => sum + bytes, 0)
        expect(snapshotOf({ ...read, records }).bytes).toBe(total)
        const lasting = frozen(structuredClone(records))
        expect(snapshotOf({ ...read, records: lasting }).bytes).toBe(total)
        expect(snapshotOf({ ...read, records: lasting }).bytes).toBe(total)
      }),
    )
  })

  it('are shared by every store over the same keeper', async () => {
    const s = scene()
    const second = keeping(s.keeper, s.raw)
    await s.put(s.store, DOMAIN, host('a'))
    await s.names()
    await s.put(second, DOMAIN, host('b'))
    const before = { ...s.trips }
    expect(await s.names()).toEqual([keyOf('a'), keyOf('b')])
    expect(s.trips).toEqual(before)
  })
})

describe('a read of one record of a domain that was never read whole', () => {
  it('asks the store for that record only, and answers it from the snapshot afterwards', async () => {
    const s = scene()
    await s.put(s.raw, DOMAIN, host('a'), host('b'))
    const first = await s.store.readRecord(DOMAIN, keyOf('a'))
    expect(first).toMatchObject({ kind: 'complete', record: host('a') })
    expect(s.trips).toMatchObject({ read: 0, readRecord: 1 })
    expect(await s.store.readRecord(DOMAIN, keyOf('a'))).toEqual(first)
    expect(s.trips).toMatchObject({ read: 0, readRecord: 1 })
  })

  it('does not make the domain known: a whole read asks the store once, then none', async () => {
    const s = scene()
    await s.put(s.raw, DOMAIN, host('a'), host('b'))
    await s.store.readRecord(DOMAIN, keyOf('a'))
    expect(await s.names()).toEqual([keyOf('a'), keyOf('b')])
    expect(await s.names()).toEqual([keyOf('a'), keyOf('b')])
    expect(s.trips.read).toBe(1)
  })

  it('stays known through a commit of the keeper: the written record is answered without a round trip', async () => {
    const s = scene()
    await s.put(s.raw, DOMAIN, host('a', 1), host('b'))
    await s.store.readRecord(DOMAIN, keyOf('a'))
    await s.put(s.store, DOMAIN, host('a', 2), host('c'))
    const before = { ...s.trips }
    expect(await s.store.readRecord(DOMAIN, keyOf('a'))).toMatchObject({ record: host('a', 2) })
    expect(await s.store.readRecord(DOMAIN, keyOf('c'))).toMatchObject({ record: host('c') })
    expect(s.trips).toEqual(before)
    expect(await s.store.readRecord(DOMAIN, keyOf('b'))).toMatchObject({ record: host('b') })
    expect(s.trips.readRecord).toBe(before.readRecord + 1)
  })

  it('is replaced by an answer at another revision', async () => {
    const s = scene()
    await s.put(s.raw, DOMAIN, host('a', 1), host('b', 1))
    await s.store.readRecord(DOMAIN, keyOf('a'))
    await s.put(s.raw, DOMAIN, host('a', 2), host('b', 2))
    expect(await s.store.readRecord(DOMAIN, keyOf('b'))).toMatchObject({ record: host('b', 2) })
    expect(await s.store.readRecord(DOMAIN, keyOf('a'))).toMatchObject({ record: host('a', 2) })
  })
})

function gated(s: ReturnType<typeof scene>) {
  let release: () => void = () => undefined
  let applied: () => void = () => undefined
  const open = new Promise<void>(resolve => {
    release = resolve
  })
  const done = new Promise<void>(resolve => {
    applied = resolve
  })
  const raw: typeof s.raw = {
    ...s.raw,
    commit: async input => {
      const answer = await s.raw.commit(input)
      applied()
      await open
      return answer
    },
  }
  return { raw, applied: done, release: () => release() }
}

describe('a domain this process created', () => {
  it('is known whole from the commit that created it, without a read, and answers as the store does', async () => {
    const s = scene()
    expect(await s.put(s.store, DOMAIN, host('a', { deep: [1, { x: 2 }] }))).toEqual({
      kind: 'committed',
    })
    expect(s.trips).toEqual({ read: 0, readRecord: 0, commit: 1, due: 0 })
    expect(await s.names()).toEqual([keyOf('a')])
    expect(await s.store.readRecord(DOMAIN, keyOf('a'))).toEqual(
      await s.memory.readRecord(DOMAIN, keyOf('a')),
    )
    expect(await s.store.readRecord(DOMAIN, keyOf('none'))).toEqual(
      await s.memory.readRecord(DOMAIN, keyOf('none')),
    )
    expect(await s.store.read(DOMAIN)).toEqual(await s.memory.read(DOMAIN))
    expect(s.trips).toEqual({ read: 0, readRecord: 0, commit: 1, due: 0 })
  })

  it('stays whole through the commits that follow, field for field like a read of the store', async () => {
    const s = scene()
    await s.put(s.store, DOMAIN, host('a', { deep: [1, { x: 2 }] }))
    for (let round = 0; round < 10; round += 1) {
      const key = `k${String(round % 4)}`
      if (round % 3 === 1) {
        const current = await s.memory.read(DOMAIN)
        if (current.kind !== 'complete') throw new Error('fixture read failed')
        await s.store.commit({
          domain: DOMAIN,
          expected: current.revision,
          revision: revision(`${1_000 + round}`),
          writes: [{ kind: 'delete', key: keyOf(key) }],
        })
        continue
      }
      await s.put(s.store, DOMAIN, host(key, { round }))
    }
    const before = { ...s.trips }
    const kept = await s.store.read(DOMAIN)
    const cold = await s.memory.read(DOMAIN)
    if (kept.kind !== 'complete' || cold.kind !== 'complete') throw new Error('read failed')
    const byKey = (left: LedgerRecord, right: LedgerRecord) =>
      recordKey(left) < recordKey(right) ? -1 : recordKey(left) > recordKey(right) ? 1 : 0
    expect([...kept.records].sort(byKey)).toEqual([...cold.records].sort(byKey))
    expect(kept.revision).toBe(cold.revision)
    for (const key of ['k0', 'k1', 'k2', 'k3', 'a', 'none'])
      expect(await s.store.readRecord(DOMAIN, keyOf(key))).toEqual(
        await s.memory.readRecord(DOMAIN, keyOf(key)),
      )
    expect(s.trips).toEqual(before)
  })

  it('is not answered from memory after a commit of it answered unknown', async () => {
    const s = scene()
    await s.put(s.store, DOMAIN, host('a'))
    expect(await s.names()).toEqual([keyOf('a')])
    s.memory.injectCommit('unknown-dropped')
    expect((await s.put(s.store, DOMAIN, host('b'))).kind).toBe('unknown')
    const before = { ...s.trips }
    expect(await s.names()).toEqual([keyOf('a')])
    expect(await s.store.readRecord(DOMAIN, keyOf('b'))).toMatchObject({ record: null })
    expect(s.trips.read).toBe(before.read + 1)
    expect(s.trips.readRecord).toBe(before.readRecord + 1)
  })
})

describe('the answer "absent"', () => {
  it('for a key a whole snapshot lacks comes from the snapshot, at its revision, as a cold read answers', async () => {
    const s = scene()
    await s.put(s.store, DOMAIN, host('a'))
    await s.names()
    const before = { ...s.trips }
    const answer = await s.store.readRecord(DOMAIN, keyOf('none'))
    expect(s.trips).toEqual(before)
    expect(answer).toEqual(await s.memory.readRecord(DOMAIN, keyOf('none')))
  })

  it('for a domain without records comes from the empty whole snapshot after one read', async () => {
    const s = scene()
    expect(await s.names()).toEqual([])
    const before = { ...s.trips }
    expect(await s.store.read(DOMAIN)).toEqual(await s.memory.read(DOMAIN))
    expect(await s.store.readRecord(DOMAIN, keyOf('none'))).toMatchObject({ record: null })
    expect(s.trips).toEqual(before)
  })

  it('at revision 0 for one record makes the domain known whole and empty', async () => {
    const s = scene()
    expect(await s.store.readRecord(DOMAIN, keyOf('a'))).toEqual({
      kind: 'complete',
      revision: '0',
      record: null,
    })
    const before = { ...s.trips }
    expect(await s.store.read(DOMAIN)).toEqual({ kind: 'complete', revision: '0', records: [] })
    expect(await s.store.readRecord(DOMAIN, keyOf('b'))).toMatchObject({ record: null })
    await s.put(s.store, DOMAIN, host('b'))
    expect(await s.names()).toEqual([keyOf('b')])
    expect(await s.store.readRecord(DOMAIN, keyOf('c'))).toMatchObject({ record: null })
    expect({ read: s.trips.read, readRecord: s.trips.readRecord }).toEqual({
      read: before.read,
      readRecord: before.readRecord,
    })
  })

  it('while a commit of the domain is in flight is the answer of the store, and is not kept', async () => {
    const s = scene()
    await s.put(s.store, DOMAIN, host('a'))
    await s.names()
    const slow = gated(s)
    const writer = keeping(s.keeper, slow.raw)
    const commit = s.put(writer, DOMAIN, host('late'))
    await slow.applied
    expect(await s.store.readRecord(DOMAIN, keyOf('late'))).toMatchObject({ record: host('late') })
    expect(await s.store.read(DOMAIN)).toEqual(await s.memory.read(DOMAIN))
    const asked = { ...s.trips }
    slow.release()
    expect((await commit).kind).toBe('committed')
    expect(await s.names()).toEqual([keyOf('a'), keyOf('late')])
    expect(await s.store.readRecord(DOMAIN, keyOf('none'))).toMatchObject({ record: null })
    expect({ read: s.trips.read, readRecord: s.trips.readRecord }).toEqual({
      read: asked.read,
      readRecord: asked.readRecord,
    })
  })

  it('in another domain is not held back by a commit in flight', async () => {
    const s = scene()
    expect(await s.names(OTHER)).toEqual([])
    await s.put(s.store, DOMAIN, host('a'))
    const slow = gated(s)
    const commit = s.put(keeping(s.keeper, slow.raw), DOMAIN, host('b'))
    await slow.applied
    const before = { ...s.trips }
    expect(await s.store.readRecord(OTHER, keyOf('none'))).toMatchObject({ record: null })
    expect(s.trips).toEqual(before)
    slow.release()
    await commit
  })
})

const at = (minute: number) => `2026-12-01T00:${String(minute).padStart(2, '0')}:00.000Z` as never
const LAST = '9999-12-31T23:59:59.999Z' as never

describe('the due read', () => {
  async function schedule(
    s: ReturnType<typeof scene>,
    via: ReturnType<typeof scene>['store'],
    domain: LedgerDomain,
    writes: LedgerCommitInput['writes'],
  ) {
    const current = await s.memory.read(domain)
    if (current.kind !== 'complete') throw new Error('fixture read failed')
    const drop = writes.some(write => write.kind === 'drop')
    return via.commit({
      domain,
      expected: current.revision,
      revision: drop ? revision('0') : revision(`${Number(current.revision) + 1}`),
      writes,
    })
  }

  it('loads the index of the tenant once and folds every commit of the keeper into it, as a cold read answers', async () => {
    const s = scene()
    await schedule(s, s.store, DOMAIN, [{ kind: 'schedule', key: 't1', dueAt: at(5) }])
    expect(await s.store.due(TENANT_A, LAST, 100)).toEqual(await s.memory.due(TENANT_A, LAST, 100))
    expect(s.trips.due).toBe(1)
    await schedule(s, s.store, OTHER, [{ kind: 'schedule', key: 't2', dueAt: at(1) }])
    await schedule(s, s.store, DOMAIN, [
      { kind: 'schedule', key: 't1', dueAt: at(9) },
      { kind: 'schedule', key: 't3', dueAt: at(3) },
    ])
    await schedule(s, s.store, OTHER, [{ kind: 'unschedule', key: 't2' }])
    for (const [now, limit] of [
      [LAST, 100],
      [at(4), 100],
      [LAST, 1],
      [at(0), 5],
    ] as const)
      expect(await s.store.due(TENANT_A, now, limit)).toEqual(
        await s.memory.due(TENANT_A, now, limit),
      )
    await schedule(s, s.store, DOMAIN, [{ kind: 'drop' }])
    expect(await s.store.due(TENANT_A, LAST, 100)).toEqual({ kind: 'complete', entries: [] })
    expect(s.trips.due).toBe(1)
  })

  it('asks the store while a commit that changes the index is in flight, and does not keep that answer', async () => {
    const s = scene()
    expect(await s.store.due(TENANT_A, LAST, 100)).toEqual({ kind: 'complete', entries: [] })
    const slow = gated(s)
    const writer = keeping(s.keeper, slow.raw)
    const commit = schedule(s, writer, DOMAIN, [{ kind: 'schedule', key: 't1', dueAt: at(5) }])
    await slow.applied
    expect(await s.store.due(TENANT_A, LAST, 100)).toEqual(await s.memory.due(TENANT_A, LAST, 100))
    expect(s.trips.due).toBe(2)
    slow.release()
    expect((await commit).kind).toBe('committed')
    expect(await s.store.due(TENANT_A, LAST, 100)).toEqual(await s.memory.due(TENANT_A, LAST, 100))
    expect(s.trips.due).toBe(2)
  })

  it('is not held back by a commit in flight that leaves the index alone', async () => {
    const s = scene()
    await s.store.due(TENANT_A, LAST, 100)
    const slow = gated(s)
    const commit = s.put(keeping(s.keeper, slow.raw), DOMAIN, host('a'))
    await slow.applied
    await s.store.due(TENANT_A, LAST, 100)
    expect(s.trips.due).toBe(1)
    slow.release()
    await commit
  })

  it('after a commit that changes the index answered unknown asks the store: a write that lands later is seen', async () => {
    const s = scene()
    await s.store.due(TENANT_A, LAST, 100)
    s.memory.injectCommit('unknown-dropped')
    const lost = await schedule(s, s.store, DOMAIN, [{ kind: 'schedule', key: 't1', dueAt: at(5) }])
    expect(lost.kind).toBe('unknown')
    expect(await s.store.due(TENANT_A, LAST, 100)).toEqual({ kind: 'complete', entries: [] })
    await schedule(s, s.raw, DOMAIN, [{ kind: 'schedule', key: 't1', dueAt: at(5) }])
    expect(await s.store.due(TENANT_A, LAST, 100)).toEqual(await s.memory.due(TENANT_A, LAST, 100))
    expect(await s.store.due(TENANT_A, LAST, 100)).toMatchObject({ entries: [{ key: 't1' }] })
  })

  it('keeps an index only from a read that cannot have been cut', async () => {
    const tripsWith = async (count: number) => {
      const s = scene()
      await schedule(
        s,
        s.raw,
        DOMAIN,
        Array.from({ length: count }, (_, index) => ({
          kind: 'schedule' as const,
          key: `t${String(index)}`,
          dueAt: at(1),
        })),
      )
      for (let round = 0; round < 2; round += 1)
        expect(await s.store.due(TENANT_A, LAST, 3)).toEqual(await s.memory.due(TENANT_A, LAST, 3))
      return s.trips.due
    }
    expect(await tripsWith(DUE_KEPT - 1)).toBe(1)
    expect(await tripsWith(DUE_KEPT)).toBe(4)
  })

  it('folds a write into the entries of its own domain and key only', async () => {
    const s = scene()
    const QUEUE: LedgerDomain = { kind: 'queue', tenant: TENANT_A, key: 'kept' }
    const key = keyOf('r')
    await schedule(s, s.store, DOMAIN, [{ kind: 'schedule', key, dueAt: at(1) }])
    await schedule(s, s.store, QUEUE, [
      { kind: 'put', record: host('r') },
      { kind: 'schedule', key, dueAt: at(2) },
    ])
    expect(await s.store.due(TENANT_A, LAST, 100)).toEqual(await s.memory.due(TENANT_A, LAST, 100))
    const deleted = await schedule(s, s.store, QUEUE, [
      { kind: 'delete', key },
      { kind: 'schedule', key: 'later', dueAt: at(9) },
    ])
    expect(deleted.kind).toBe('committed')
    await schedule(s, s.store, DOMAIN, [{ kind: 'drop' }])
    expect(await s.store.due(TENANT_A, LAST, 100)).toEqual(await s.memory.due(TENANT_A, LAST, 100))
    expect(await s.store.due(TENANT_A, LAST, 100)).toMatchObject({
      entries: [{ key }, { key: 'later' }],
    })
    expect(s.trips.due).toBe(1)
  })
})

describe('one domain written by its callers in different shapes', () => {
  it('is one snapshot: a commit through one shape is seen through the other', async () => {
    const s = scene()
    const reordered = { key: DOMAIN.key, tenant: DOMAIN.tenant, kind: 'host' } as LedgerDomain
    expect(await s.names(reordered)).toEqual([])
    await s.put(s.store, DOMAIN, host('a'))
    expect(await s.store.readRecord(reordered, keyOf('a'))).toMatchObject({ record: host('a') })
    expect(await s.names(reordered)).toEqual([keyOf('a')])
  })
})

describe('a commit that did not go through the keeper', () => {
  it('is not seen by a read of the snapshot', async () => {
    const s = scene()
    await s.put(s.store, DOMAIN, host('a'))
    await s.names()
    await s.put(s.raw, DOMAIN, host('b'))
    const before = { ...s.trips }
    expect(await s.names()).toEqual([keyOf('a')])
    expect(s.trips).toEqual(before)
  })

  it('refuses the next write on the snapshot once; the snapshot goes and the next read is whole', async () => {
    const s = scene()
    await s.put(s.store, DOMAIN, host('a'))
    const stale = await s.store.read(DOMAIN)
    if (stale.kind !== 'complete') throw new Error('fixture read failed')
    await s.put(s.raw, DOMAIN, host('b'))
    const refused = await s.store.commit({
      domain: DOMAIN,
      expected: stale.revision,
      revision: revision('900'),
      writes: [{ kind: 'put', record: host('c') }],
    })
    expect(refused.kind).toBe('conflict')
    expect(await s.names()).toEqual([keyOf('a'), keyOf('b')])
  })

  it('on an asserted domain refutes the snapshot of that domain', async () => {
    const s = scene()
    await s.put(s.store, OTHER, host('guard'))
    const guard = await s.store.read(OTHER)
    if (guard.kind !== 'complete') throw new Error('fixture read failed')
    await s.put(s.raw, OTHER, host('moved'))
    const refused = await s.store.commit({
      domain: DOMAIN,
      expected: revision('0'),
      revision: revision('1'),
      writes: [{ kind: 'put', record: host('a') }],
      asserts: [{ domain: OTHER, revision: guard.revision }],
    })
    expect(refused.kind).toBe('conflict')
    expect(await s.names(OTHER)).toEqual([keyOf('guard'), keyOf('moved')])
  })
})

describe('a commit answer that tells nothing', () => {
  it.each(['unknown-applied', 'unknown-dropped'] as const)(
    '%s: the snapshot goes and the next read is the store',
    async fault => {
      const s = scene()
      await s.put(s.store, DOMAIN, host('a'))
      await s.names()
      s.memory.injectCommit(fault)
      expect((await s.put(s.store, DOMAIN, host('b'))).kind).toBe('unknown')
      expect(await s.store.read(DOMAIN)).toEqual(await s.memory.read(DOMAIN))
    },
  )

  it('leaves the domain in doubt: a write that lands later is seen, because "absent" is asked of the store', async () => {
    const s = scene()
    await s.put(s.store, DOMAIN, host('a'))
    s.memory.injectCommit('unknown-dropped')
    expect((await s.put(s.store, DOMAIN, host('b'))).kind).toBe('unknown')
    expect(await s.names()).toEqual([keyOf('a')])
    await s.put(s.raw, DOMAIN, host('b'))
    expect(await s.store.readRecord(DOMAIN, keyOf('b'))).toMatchObject({ record: host('b') })
    expect(await s.store.read(DOMAIN)).toEqual(await s.memory.read(DOMAIN))
  })

  it('leaves other domains settled', async () => {
    const s = scene()
    expect(await s.names(OTHER)).toEqual([])
    s.memory.injectCommit('unknown-dropped')
    expect((await s.put(s.store, DOMAIN, host('b'))).kind).toBe('unknown')
    const before = { ...s.trips }
    expect(await s.store.readRecord(OTHER, keyOf('none'))).toMatchObject({ record: null })
    expect(s.trips).toEqual(before)
  })

  it('in more domains than the keeper tracks leaves every domain in doubt', async () => {
    const s = scene()
    expect(await s.names(OTHER)).toEqual([])
    for (let n = 0; n <= 512; n += 1) {
      s.memory.injectCommit('unknown-dropped')
      const domain: LedgerDomain = { kind: 'host', tenant: TENANT_A, key: `doubt-${n}` }
      expect((await s.put(s.store, domain, host('x'))).kind).toBe('unknown')
    }
    const before = s.trips.readRecord
    expect(await s.store.readRecord(OTHER, keyOf('none'))).toMatchObject({ record: null })
    expect(s.trips.readRecord).toBe(before + 1)
  })

  it('thrown by the store leaves the domain in doubt', async () => {
    const s = scene()
    await s.put(s.store, DOMAIN, host('a'))
    const throwing = keeping(s.keeper, {
      ...s.raw,
      commit: () => Promise.reject(new Error('lost')),
    })
    await expect(s.put(throwing, DOMAIN, host('b'))).rejects.toThrow('lost')
    expect(await s.names()).toEqual([keyOf('a')])
    const before = s.trips.readRecord
    expect(await s.store.readRecord(DOMAIN, keyOf('b'))).toMatchObject({ record: null })
    expect(s.trips.readRecord).toBe(before + 1)
  })

  it('unavailable wrote nothing: the snapshot stays', async () => {
    const s = scene()
    await s.put(s.store, DOMAIN, host('a'))
    await s.names()
    s.memory.injectCommit('unavailable')
    expect((await s.put(s.store, DOMAIN, host('b'))).kind).toBe('unavailable')
    const before = { ...s.trips }
    expect(await s.names()).toEqual([keyOf('a')])
    expect(s.trips).toEqual(before)
  })
})

describe('a dropped domain', () => {
  it('reads as never committed', async () => {
    const s = scene()
    await s.put(s.store, DOMAIN, host('a'))
    const kept = await s.store.read(DOMAIN)
    if (kept.kind !== 'complete') throw new Error('fixture read failed')
    const dropped = await s.store.commit({
      domain: DOMAIN,
      expected: kept.revision,
      revision: revision('0'),
      writes: [{ kind: 'drop' }],
    })
    expect(dropped.kind).toBe('committed')
    expect(await s.store.read(DOMAIN)).toEqual({ kind: 'complete', revision: '0', records: [] })
  })
})

describe('a whole read that a commit of the same domain crossed', () => {
  it('does not become the snapshot', async () => {
    const s = scene()
    await s.put(s.store, DOMAIN, host('a'))
    let release: (() => void) | undefined
    const gate = new Promise<void>(resolve => {
      release = resolve
    })
    const slow: typeof s.raw = {
      ...s.raw,
      read: async domain => {
        const answer = await s.raw.read(domain)
        await gate
        return answer
      },
    }
    const cold = new LedgerKeeper()
    const reader = keeping(cold, slow)
    const writer = keeping(cold, s.raw)
    const early = reader.read(DOMAIN)
    await s.put(writer, DOMAIN, host('b'))
    release?.()
    expect(await early).toMatchObject({ kind: 'complete' })
    const after = await writer.read(DOMAIN)
    expect(after).toEqual(await s.memory.read(DOMAIN))
  })
})

describe('what a read hands out', () => {
  it('cannot be changed by its reader: a write to it throws, and the next read is as before', async () => {
    const s = scene()
    await s.put(s.store, DOMAIN, host('a', { n: [1] }))
    for (const read of [() => s.store.read(DOMAIN), () => s.store.read(DOMAIN)]) {
      const answer = await read()
      if (answer.kind !== 'complete') throw new Error('fixture read failed')
      const value = (answer.records[0] as { host: { value: { n: number[] } } }).host.value
      expect(() => value.n.push(2)).toThrow(TypeError)
    }
    const one = await s.store.readRecord(DOMAIN, keyOf('a'))
    if (one.kind !== 'complete' || one.record?.kind !== 'host') throw new Error('read failed')
    const held = one.record.host as { value: { n: number[] } }
    expect(() => held.value.n.push(3)).toThrow(TypeError)
    expect(() => (held.value = { n: [9] })).toThrow(TypeError)
    expect(await s.store.readRecord(DOMAIN, keyOf('a'))).toMatchObject({
      record: host('a', { n: [1] }),
    })
  })
})

describe('over the real provider, every answer of the keeper', () => {
  it('is the answer of a cold store at that moment, through puts, deletes and drops', async () => {
    const app = await openApp()
    try {
      const store = createSqlToolLedgerStore(app.options)
      const cold = () =>
        createSqlToolLedgerStore({
          ...app.options,
          storage: { ...app.options.storage, database: {} },
        })
      const domains: LedgerDomain[] = ['d0', 'd1', 'd2'].map(key => ({
        kind: 'host',
        tenant: TENANT_A,
        key,
      }))
      const keys = ['k0', 'k1', 'k2', 'k3']
      let seed = 7
      const pick = (n: number) => {
        seed = (seed * 1103515245 + 12345) % 2147483648
        return seed % n
      }
      let next = 0
      let compared = 0
      for (let step = 0; step < 120; step += 1) {
        const domain = domains[pick(domains.length)] as LedgerDomain
        const read = await store.read(domain)
        if (read.kind !== 'complete') throw new Error(`read answered ${read.kind}`)
        next += 1
        const choice = pick(10)
        const key = keys[pick(keys.length)] as string
        const writes: LedgerCommitInput['writes'] =
          choice === 0
            ? [{ kind: 'drop' }]
            : choice < 3
              ? [{ kind: 'delete', key: keyOf(key) }]
              : choice < 6
                ? [{ kind: 'put', record: host(key, step) }]
                : choice < 9
                  ? [{ kind: 'schedule', key, dueAt: at(1 + pick(2)) }]
                  : [{ kind: 'unschedule', key }]
        const answer = await store.commit({
          domain,
          expected: read.revision,
          revision: choice === 0 ? revision('0') : revision(`${next}`),
          writes,
        })
        expect(answer.kind).toBe('committed')
        const fresh = cold()
        for (const [now, limit] of [
          [LAST, 100],
          [at(1), 100],
          [LAST, 3],
        ] as const)
          expect(await store.due(TENANT_A, now, limit)).toEqual(
            await fresh.due(TENANT_A, now, limit),
          )
        for (const probe of domains) {
          expect(await store.read(probe)).toEqual(await fresh.read(probe))
          for (const name of keys)
            expect(await store.readRecord(probe, keyOf(name))).toEqual(
              await fresh.readRecord(probe, keyOf(name)),
            )
          compared += 1
        }
      }
      expect(compared).toBe(360)
    } finally {
      app.close()
    }
  })
})

describe('ledger stores over one database', () => {
  it('share one keeper when each was given its own storage object', async () => {
    const app = await openApp()
    try {
      const first = createSqlToolLedgerStore({
        ...app.options,
        storage: { ...app.options.storage },
      })
      const second = createSqlToolLedgerStore({
        ...app.options,
        storage: { ...app.options.storage },
      })
      const seeded = await first.commit({
        domain: DOMAIN,
        expected: revision('0'),
        revision: revision('1'),
        writes: [{ kind: 'put', record: host('a') }],
      })
      expect(seeded.kind).toBe('committed')
      expect(await first.read(DOMAIN)).toMatchObject({ revision: '1' })
      const moved = await second.commit({
        domain: DOMAIN,
        expected: revision('1'),
        revision: revision('2'),
        writes: [{ kind: 'put', record: host('b') }],
      })
      expect(moved.kind).toBe('committed')
      const answer = await first.read(DOMAIN)
      if (answer.kind !== 'complete') throw new Error('read failed')
      expect(answer.records.map(record => recordKey(record))).toEqual([keyOf('a'), keyOf('b')])
    } finally {
      app.close()
    }
  })
})
