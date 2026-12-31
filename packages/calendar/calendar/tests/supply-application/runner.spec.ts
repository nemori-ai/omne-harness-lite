import { describe, expect, it } from 'vitest'
import { createCalendarSupplyApplication } from '../../src/supply-application/index.ts'
import { context, intent, world } from './fixture.ts'

const dueInput = { ...intent, sourceId: 'federal-register-eo-feed', operationKey: 'due-2026-01-01' }
describe('explicit supply runner', () => {
  it('initializes source plans with observable failure and a next due time', async () => {
    const w = world()
    w.flags.adapterFails = true
    const result = await w.app().initialize(context, { operationKey: 'bootstrap-1' })
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') throw new Error('Initialization failed')
    expect(result.value).toHaveLength(9)
    expect(
      result.value.every(
        item =>
          item.result.kind === 'ok' &&
          item.result.value.observation.kind === 'failed' &&
          item.result.value.nextDue > item.result.value.observation.observedAt,
      ),
    ).toBe(true)
    expect(w.calls.commit).toBe(0)
    const count = w.calls.probe
    await w.app().initialize(context, { operationKey: 'bootstrap-1' })
    expect(w.calls.probe).toBe(count)
  })
  it('refreshes the due source calendar before advancing its next due time', async () => {
    const w = world()
    const app = createCalendarSupplyApplication({
      ...w.deps,
      journal: {
        ...w.deps.journal,
        async due() {
          return { kind: 'ok', value: [dueInput] }
        },
      },
    })
    const result = await app.runDue(context, { limit: 10 })
    expect(result).toMatchObject({
      kind: 'ok',
      value: [
        {
          refresh: {
            kind: 'ok',
            value: { kind: 'recorded', receipt: { disposition: 'published' } },
          },
          probe: { kind: 'ok' },
        },
      ],
    })
    expect(w.current()).not.toBeNull()
    expect(w.calls.probe).toBe(1)
  })
  it('keeps the due identity when refresh is unknown', async () => {
    const w = world()
    w.flags.unknown = true
    const app = createCalendarSupplyApplication({
      ...w.deps,
      journal: {
        ...w.deps.journal,
        async due() {
          return { kind: 'ok', value: [dueInput] }
        },
      },
    })
    const first = await app.runDue(context, { limit: 10 })
    const repeated = await app.runDue(context, { limit: 10 })
    expect(first).toEqual(repeated)
    expect(first).toMatchObject({
      kind: 'ok',
      value: [{ refresh: { kind: 'ok', value: { kind: 'unknown' } }, probe: null }],
    })
    expect(w.calls).toMatchObject({ probe: 0, acquire: 0, commit: 0 })
  })
  it('recovers an interruption after refresh and before probe without reacquiring or republishing', async () => {
    const w = world()
    let failProbeRead = true
    const deps = {
      ...w.deps,
      journal: {
        ...w.deps.journal,
        async due() {
          return { kind: 'ok' as const, value: [dueInput] }
        },
        async readProbe(input: Parameters<typeof w.deps.journal.readProbe>[0]) {
          if (failProbeRead) throw new Error('interrupted before probe')
          return w.deps.journal.readProbe(input)
        },
      },
    }
    await createCalendarSupplyApplication(deps).runDue(context, { limit: 10 })
    expect(w.current()).not.toBeNull()
    expect(w.calls.probe).toBe(0)
    const acquisitions = w.calls.acquire
    failProbeRead = false
    expect(
      await createCalendarSupplyApplication(deps).runDue(context, { limit: 10 }),
    ).toMatchObject({
      kind: 'ok',
      value: [
        {
          refresh: { kind: 'ok', value: { kind: 'recorded', replayed: true } },
          probe: { kind: 'ok' },
        },
      ],
    })
    expect(w.calls.acquire).toBe(acquisitions)
    expect(w.calls.commit).toBe(1)
  })
})

describe('what the supply still owes', () => {
  it('owes nothing once sources are planned, and names the earliest time a source is due', async () => {
    const w = world()
    w.flags.adapterFails = true
    const app = w.app()
    const planned = await app.initialize(context, { operationKey: 'bootstrap-1' })
    if (planned.kind !== 'ok') throw new Error('Initialization failed')
    const dues = planned.value.flatMap(item =>
      item.result.kind === 'ok' ? [item.result.value.nextDue] : [],
    )
    const earliest = [...dues].sort()[0]!
    expect(new Set(dues).size).toBeGreaterThan(1)
    expect(await app.outstanding(context)).toEqual({
      kind: 'ok',
      value: { runs: false, due: false, reactions: false, nextDue: earliest },
    })
    w.setTime(earliest)
    expect(await app.outstanding(context)).toMatchObject({
      kind: 'ok',
      value: { due: true, nextDue: earliest },
    })
  })
  it('owes nothing and waits for nothing before any source is planned', async () => {
    expect(await world().app().outstanding(context)).toEqual({
      kind: 'ok',
      value: { runs: false, due: false, reactions: false, nextDue: null },
    })
  })
  it('owes a run that was prepared and not completed, until recovery completes it', async () => {
    const w = world()
    const app = w.app()
    w.flags.loseCommitReply = true
    await app.refresh(context, intent)
    expect(await app.outstanding(context)).toMatchObject({ kind: 'ok', value: { runs: true } })
    w.flags.loseCommitReply = false
    await app.recover(context, { limit: 10 })
    expect(await app.outstanding(context)).toMatchObject({ kind: 'ok', value: { runs: false } })
  })
  it('owes a reaction only while there is somewhere to hand it', async () => {
    const w = world()
    await w.app().refresh(context, intent)
    expect(w.pending.size).toBe(1)
    expect(await w.app().outstanding(context)).toMatchObject({
      kind: 'ok',
      value: { runs: false, reactions: true },
    })
    const { reactionSink: _none, ...sinkless } = w.deps
    expect(await createCalendarSupplyApplication(sinkless).outstanding(context)).toMatchObject({
      kind: 'ok',
      value: { reactions: false },
    })
    w.flags.handoffFails = false
    await w.app().deliverReactions(context, { limit: 10, acknowledgementKey: 'ack-1' })
    expect(await w.app().outstanding(context)).toMatchObject({
      kind: 'ok',
      value: { reactions: false },
    })
  })
  it('reads no reaction while there is nowhere to hand it, and still refuses a caller who may not', async () => {
    const w = world()
    await w.app().refresh(context, intent)
    const reads: string[] = []
    const counted = <A, R>(name: string, read: (input: A) => R) => {
      return (input: A) => {
        reads.push(name)
        return read(input)
      }
    }
    const { reactionSink: _none, ...sinkless } = w.deps
    const { journal, repository } = w.deps
    const app = createCalendarSupplyApplication({
      ...sinkless,
      repository: {
        ...repository,
        listPendingReactions: counted('pending', repository.listPendingReactions),
      },
      journal: {
        ...journal,
        findRun: counted('run', journal.findRun),
        readAcknowledgement: counted('acknowledgement', journal.readAcknowledgement),
      },
    })
    const input = { limit: 10, acknowledgementKey: 'ack-1' }
    expect(await app.deliverReactions(context, input)).toEqual({ kind: 'ok', value: [] })
    expect(reads).toEqual([])
    expect(w.pending.size).toBe(1)
    w.flags.deny = true
    expect(await app.deliverReactions(context, input)).toMatchObject({
      kind: 'error',
      error: { code: 'forbidden' },
    })
  })
  it('answers that it cannot tell when the journal cannot be read or the caller is refused', async () => {
    const w = world()
    const app = createCalendarSupplyApplication({
      ...w.deps,
      journal: {
        ...w.deps.journal,
        async outstanding() {
          return { kind: 'unavailable', reason: 'offline' }
        },
      },
    })
    expect(await app.outstanding(context)).toMatchObject({
      kind: 'error',
      error: { code: 'provider_failure' },
    })
    w.flags.deny = true
    expect(await w.app().outstanding(context)).toMatchObject({ kind: 'error' })
  })
})
