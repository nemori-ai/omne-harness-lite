import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  expectedRevision,
  type CompactionRunStart,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { evidence, operationId, succeeded } from '@omne-harness/session-contract/testing'
import type { SessionDependencies } from '../src/dependencies.ts'
import { memoryBackend } from './fixtures/backends.ts'
import { harness, type Harness } from './fixtures/harness.ts'

const open: Harness[] = []
afterEach(async () => {
  for (const h of open.splice(0)) await h.close()
})

type Started = Parameters<CompactionRunStart['start']>[0]

/** A session whose trusted entry for runs that only compact is counted. */
async function service(port: 'present' | 'absent' = 'present') {
  const h = await harness({ backend: memoryBackend, advance: true })
  open.push(h)
  const started: Started[] = []
  const entry: CompactionRunStart = {
    start: async input => {
      started.push(input)
      return { ok: null }
    },
  }
  if (port === 'present')
    (h.dependencies as { compaction?: SessionDependencies<string>['compaction'] }).compaction = {
      current: () => entry,
    }
  await h.create()
  return { h, started }
}

const read = async (h: Harness): Promise<WorkSnapshot> =>
  succeeded(await h.backend.transactions.readWork(h.access()), 'read')

const compact = (h: Harness, name = 'compact-1') =>
  h.faces('intake').work.compactSession({ ...h.access(), operation: operationId(name) })

const settled = () => new Promise(resolve => setTimeout(resolve, 50))

async function endRun(h: Harness): Promise<void> {
  const snapshot = await read(h)
  if (snapshot.run.kind !== 'active') throw new Error('no run to end')
  const finished = succeeded(
    await h.backend.transactions.commit({
      access: h.access(),
      command: {
        kind: 'finishRun',
        input: {
          ...h.access(),
          operation: operationId('finish'),
          run: snapshot.run.run,
          expected: expectedRevision(snapshot, 'finishRun'),
          bounded: { kind: 'uninterpretable', evidence: evidence('agent/uninterpretable') },
        },
      },
      guards: [],
    }),
    'finishRun',
  )
  h.instance.committed({
    tenant: snapshot.tenant,
    session: h.access().session,
    revision: finished.receipt.revision,
    source: finished.receipt.source,
    kinds: ['run.terminal'],
  })
}

// Table C-1 of the design, where the session takes the request in and where its coordinator acts on it.
describe('a person asks a session to compact', () => {
  it('row 1: idle, it is kept as the one request and the run that only compacts is opened for it', async () => {
    const { h, started } = await service()
    const answer = succeeded(await compact(h), 'compact')
    expect(answer).toMatchObject({ kind: 'accepted', starts: 'compact-only-run' })
    expect((await read(h)).compactionRequest).toBe(operationId('compact-1'))
    await vi.waitFor(() => expect(started).toHaveLength(1))
    const { tenant, session } = h.access()
    expect(started[0]).toEqual({ tenant, session, request: operationId('compact-1') })
  })

  it('rows 2 and 3: while a run goes on it is only kept; once the run ended with it still held, the run that only compacts is opened', async () => {
    const { h, started } = await service()
    await h.accept('input-1')
    await vi.waitFor(async () => expect((await read(h)).run.kind).toBe('active'))
    const answer = succeeded(await compact(h), 'compact')
    expect(answer).toMatchObject({ kind: 'accepted', starts: 'before-next-request' })
    await settled()
    expect(started).toEqual([])
    await endRun(h)
    await vi.waitFor(() => expect(started).toHaveLength(1))
    expect(started[0]?.request).toBe(operationId('compact-1'))
  })

  it('a request already held is answered as the one in hand: no second is kept, no second run is opened', async () => {
    const { h, started } = await service()
    succeeded(await compact(h), 'compact')
    await vi.waitFor(() => expect(started).toHaveLength(1))
    const revision = (await read(h)).revision
    expect(succeeded(await compact(h, 'compact-2'), 'again')).toEqual({
      kind: 'already',
      request: operationId('compact-1'),
    })
    expect((await read(h)).revision).toBe(revision)
  })

  it('the same request sent again is answered with the receipt of the first', async () => {
    const { h } = await service()
    const first = succeeded(await compact(h), 'compact')
    if (first.kind !== 'accepted') throw new Error('not accepted')
    const revision = (await read(h)).revision
    expect(succeeded(await compact(h), 'replay')).toEqual({
      kind: 'recalled',
      receipt: first.receipt,
    })
    expect((await read(h)).revision).toBe(revision)
  })

  it('an archived session refuses it as it refuses a reload, and keeps nothing', async () => {
    const { h, started } = await service()
    const archive = {
      ...h.access(),
      operation: operationId('archive'),
      intent: { kind: 'archive' as const },
    }
    succeeded(await h.faces('intake').work.control(archive), 'archive')
    const reloaded = await h
      .faces('intake')
      .work.reloadSession({ ...h.access(), operation: operationId('reload-1') })
    expect(reloaded).toEqual({ failure: { kind: 'archived' } })
    expect(await compact(h)).toEqual(reloaded)
    expect((await read(h)).compactionRequest).toBeUndefined()
    await settled()
    expect(started).toEqual([])
  })

  it('a frozen session refuses it as it refuses a reload, and keeps nothing', async () => {
    const { h } = await service()
    const reload = (name: string) =>
      h.faces('intake').work.reloadSession({ ...h.access(), operation: operationId(name) })
    const verdict = {
      cause: 'tool-shape-lost' as const,
      capability: 'wordcount',
      evidence: evidence('tool/lost'),
    }
    const pinned = (await read(h)).definition.adopted
    h.dependencies.evidence.runAdoption = async () => ({
      ok: {
        kind: 'adopt' as const,
        candidate: pinned,
        residentAdoption: { residents: [], keys: [], verdict },
      },
    })
    expect(await reload('reload-1')).toMatchObject({ failure: { kind: 'frozen' } })
    const refused = await compact(h)
    expect(refused).toMatchObject({ failure: { kind: 'frozen', verdict } })
    expect(refused).toEqual(await reload('reload-2'))
    expect((await read(h)).compactionRequest).toBeUndefined()
  })

  it('one who may not continue the session is answered as for a session that is not there', async () => {
    const { h } = await service()
    const stranger = { ...h.other(), operation: operationId('compact-1') }
    const missing = { ...h.access('no-such-session'), operation: operationId('compact-1') }
    const refused = await h.faces('intake').work.compactSession(stranger)
    expect(refused).toHaveProperty('failure')
    expect(refused).toEqual(await h.faces('intake').work.compactSession(missing))
    expect((await read(h)).compactionRequest).toBeUndefined()
  })

  it('with no trusted entry the request stays held, for the next run to compact before its first request', async () => {
    const { h } = await service('absent')
    expect(succeeded(await compact(h), 'compact')).toMatchObject({ kind: 'accepted' })
    await settled()
    expect((await read(h)).compactionRequest).toBe(operationId('compact-1'))
    expect(h.diagnostics()).toEqual([])
  })

  it('says so when the trusted entry does not open the run, whether it answers a failure or throws', async () => {
    const down = { kind: 'unavailable' as const, owner: 'test-entry', diagnostic: 'down' }
    for (const start of [
      async () => ({ failure: down }),
      async () => Promise.reject(new Error('entry crashed')),
    ]) {
      const { h } = await service('absent')
      const entry: CompactionRunStart = { start }
      Object.assign(h.dependencies, { compaction: { current: () => entry } })
      succeeded(await compact(h), 'compact')
      await vi.waitFor(() =>
        expect(h.diagnostics()).toMatchObject([
          { owner: 'C2', step: 'startRun', reason: 'compaction-not-started' },
        ]),
      )
      expect((await read(h)).compactionRequest).toBe(operationId('compact-1'))
    }
  })

  it('another request kept between its read and its commit is the one it is answered with', async () => {
    const { h } = await service()
    let raced = false
    h.view.onCommit(async (input, next) => {
      if (input.command.kind !== 'requestCompaction' || raced) return next()
      raced = true
      const first = { ...h.access(), operation: operationId('compact-0') }
      succeeded(await h.faces('intake').management.requestCompaction(first), 'the other request')
      return next()
    })
    expect(succeeded(await compact(h), 'compact')).toEqual({
      kind: 'already',
      request: operationId('compact-0'),
    })
  })

  it('only the intake of the session takes it in', async () => {
    const { h } = await service()
    const asked = { ...h.access(), operation: operationId('compact-1') }
    expect(await h.faces('coordinator').work.compactSession(asked)).toHaveProperty('failure')
  })
})
