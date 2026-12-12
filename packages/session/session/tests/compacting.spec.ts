import { afterEach, describe, expect, it, vi } from 'vitest'
import { expectedRevision, type WorkSnapshot } from '@omne-harness/session-contract'
import { evidence, operationId, succeeded } from '@omne-harness/session-contract/testing'
import { memoryBackend } from './fixtures/backends.ts'
import { createCompacting } from '../src/compacting.ts'
import { harness, type Harness } from './fixtures/harness.ts'

const open: Harness[] = []
afterEach(async () => {
  for (const h of open.splice(0)) await h.close()
})

/** A session, created and idle. */
async function service() {
  const h = await harness({ backend: memoryBackend, advance: true })
  open.push(h)
  await h.create()
  return { h }
}

/** The inputs of the run that goes on: of the run that only compacts, the one input the session derived. */
async function opened(h: Harness): Promise<readonly string[]> {
  const { run } = await read(h)
  return run.kind === 'active' ? run.initial.map(String) : []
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
    const { h } = await service()
    const answer = succeeded(await compact(h), 'compact')
    expect(answer).toMatchObject({ kind: 'accepted', starts: 'compact-only-run' })
    await vi.waitFor(async () => expect(await opened(h)).toHaveLength(1))
    expect((await opened(h))[0]).toMatch(/^cr_/u)
    expect((await read(h)).compactionRequest).toBe(operationId('compact-1'))
    expect(h.diagnostics()).toEqual([])
  })

  it('rows 2 and 3: while a run goes on it is only kept; once the run ended with it still held, the run that only compacts is opened', async () => {
    const { h } = await service()
    await h.accept('input-1')
    await vi.waitFor(async () => expect(await opened(h)).toEqual(['input-1']))
    const answer = succeeded(await compact(h), 'compact')
    expect(answer).toMatchObject({ kind: 'accepted', starts: 'before-next-request' })
    await settled()
    expect(await opened(h)).toEqual(['input-1'])
    expect((await read(h)).pending.map(String).filter(id => id.startsWith('cr_'))).toEqual([])
    await endRun(h)
    // The run ended without a model request: the input the session derives now wakes the next one.
    await vi.waitFor(async () =>
      expect(await opened(h)).toContainEqual(expect.stringMatching(/^cr_/u)),
    )
  })

  it('a request already held is answered as the one in hand: no second is kept, no second run is opened', async () => {
    const { h } = await service()
    succeeded(await compact(h), 'compact')
    await vi.waitFor(async () => expect(await opened(h)).toHaveLength(1))
    const before = await read(h)
    expect(succeeded(await compact(h, 'compact-2'), 'again')).toEqual({
      kind: 'already',
      request: operationId('compact-1'),
    })
    await settled()
    expect((await read(h)).revision).toBe(before.revision)
  })

  it('the same request sent again is answered with the receipt of the first', async () => {
    const { h } = await service()
    const first = succeeded(await compact(h), 'compact')
    if (first.kind !== 'accepted') throw new Error('not accepted')
    await vi.waitFor(async () => expect(await opened(h)).toHaveLength(1))
    const revision = (await read(h)).revision
    expect(succeeded(await compact(h), 'replay')).toEqual({
      kind: 'recalled',
      receipt: first.receipt,
    })
    expect((await read(h)).revision).toBe(revision)
  })

  it('an archived session refuses it as it refuses a reload, and keeps nothing', async () => {
    const { h } = await service()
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
    expect(await opened(h)).toEqual([])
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

  it('a session archived or frozen with a request still held refuses the next one: where it stands is judged before what it holds', async () => {
    for (const standing of ['archived', 'frozen'] as const) {
      const { h } = await service()
      // The run that only compacts is not opened: the request stays held with no run.
      h.view.onCommit((input, next) =>
        input.command.kind === 'startCompaction'
          ? Promise.resolve({ failure: { kind: 'run-active' as const } })
          : next(),
      )
      succeeded(await compact(h), 'compact')
      if (standing === 'archived') {
        const archive = { ...h.access(), operation: operationId('archive') }
        succeeded(
          await h.faces('intake').work.control({ ...archive, intent: { kind: 'archive' } }),
          'archive',
        )
      } else {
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
        const reload = { ...h.access(), operation: operationId('reload-1') }
        expect(await h.faces('intake').work.reloadSession(reload)).toMatchObject({
          failure: { kind: 'frozen' },
        })
      }
      expect((await read(h)).compactionRequest).toBe(operationId('compact-1'))
      expect(await compact(h, 'compact-2')).toMatchObject({ failure: { kind: standing } })
    }
  })

  it('one who may not continue the session is answered as for a session that is not there', async () => {
    const { h } = await service()
    const stranger = { ...h.other(), operation: operationId('compact-1') }
    const missing = { ...h.access('no-such-session'), operation: operationId('compact-1') }
    const refused = await h.faces('intake').work.compactSession(stranger)
    expect(refused).toEqual({ failure: { kind: 'denied', action: 'compactSession' } })
    expect(refused).toEqual(await h.faces('intake').work.compactSession(missing))
    expect((await read(h)).compactionRequest).toBeUndefined()
  })

  it('says so when the input cannot be written, keeps the request, and stays quiet when the session only moved on', async () => {
    const down = { kind: 'unavailable' as const, owner: 'test-commit', diagnostic: 'down' }
    const moved = { kind: 'run-active' as const }
    for (const [failure, said] of [
      [down, [{ owner: 'C2', step: 'startRun', reason: 'compaction-not-started' }]],
      [moved, []],
    ] as const) {
      const { h } = await service()
      let asked = 0
      h.view.onCommit((input, next) => {
        if (input.command.kind !== 'startCompaction') return next()
        asked += 1
        return Promise.resolve({ failure })
      })
      succeeded(await compact(h), 'compact')
      await vi.waitFor(() => expect(asked).toBeGreaterThan(0))
      await settled()
      expect(h.diagnostics()).toMatchObject(said)
      expect((await read(h)).compactionRequest).toBe(operationId('compact-1'))
      expect(await opened(h)).toEqual([])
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

  it('row 4: while the run that goes on is being cancelled it is kept until that run ends', async () => {
    // The cancel stands and the run has not ended yet: the snapshot is given as the session would read it then.
    const cancel = { kind: 'control', value: { kind: 'cancel-run', run: 'run-1' } }
    const work = {
      lifecycle: 'active',
      frozen: null,
      revision: '7',
      run: { kind: 'active', run: 'run-1' },
      controls: [{ intent: cancel }],
    }
    const commands: unknown[] = []
    const compacting = createCompacting<string>({
      reads: {
        session: async (_face: string, read: string) =>
          read === 'readWaiting' ? { ok: work } : { ok: { kind: 'new' } },
      } as never,
      handle: (async (_face: string, command: unknown) => {
        commands.push(command)
        return { ok: { revision: '8' } }
      }) as never,
    })
    const asked = { principal: 'p', tenant: 't', session: 's', operation: operationId('compact-1') }
    expect(await compacting(asked as never)).toEqual({
      ok: { kind: 'accepted', starts: 'after-this-run', receipt: { revision: '8' } },
    })
    expect(commands).toEqual([
      {
        kind: 'requestCompaction',
        input: { tenant: 't', session: 's', operation: operationId('compact-1') },
      },
    ])
    const other = {
      ...work,
      controls: [{ intent: { ...cancel, value: { ...cancel.value, run: 'run-0' } } }],
    }
    const going = createCompacting<string>({
      reads: {
        session: async (_face: string, read: string) =>
          read === 'readWaiting' ? { ok: other } : { ok: { kind: 'new' } },
      } as never,
      handle: (async () => ({ ok: { revision: '8' } })) as never,
    })
    expect(await going(asked as never)).toMatchObject({ ok: { starts: 'before-next-request' } })
  })

  it('answers the failure where it cannot be told whether the request was taken in before, and keeps nothing', async () => {
    const { h } = await service()
    const down = { kind: 'unavailable' as const, owner: 'test-query', diagnostic: 'down' }
    h.view.failQueries(down)
    expect(await compact(h)).toEqual({ failure: down })
    h.view.failQueries(null)
    expect((await read(h)).compactionRequest).toBeUndefined()
  })

  it('only the intake of the session takes it in', async () => {
    const { h } = await service()
    const asked = { ...h.access(), operation: operationId('compact-1') }
    expect(await h.faces('coordinator').work.compactSession(asked)).toHaveProperty('failure')
  })
})
