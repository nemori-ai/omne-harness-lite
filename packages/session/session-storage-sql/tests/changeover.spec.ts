import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import {
  deriveDriveOperation,
  type AdvanceRef,
  type ResidentKey,
} from '@omne-harness/session-contract'
import { evidence } from '@omne-harness/session-contract/testing'
import { createSessionStorage } from '../src/index.ts'
import { app, TENANT_A, textOf, type App } from './fixtures/app.ts'
import {
  ASKED,
  beginSession,
  driver,
  handOver,
  memoryEnd,
  readOnAfter,
  readSession,
  SESSION,
  sqlEnd,
  toldBy,
  workOf,
  type End,
} from './fixtures/changeover.ts'
import {
  agentPublisher,
  openRealApp,
  registrationOf,
  type RealApp,
} from './fixtures/real-provider.ts'

async function onSql() {
  const a = await app()
  const agent = agentPublisher({
    storage: a.provider.storage,
    combination: { combinationVersion: 'c1', manifestDigest: 'a'.repeat(64) },
    domainOf: () => 'dom_0',
  })
  return { a, end: sqlEnd(a.port, agent) }
}

async function both() {
  const { a, end } = await onSql()
  const memory = memoryEnd()
  let commits = 0
  const same = async () => {
    commits += 1
    expect(await toldBy(a.port), `commit ${String(commits)}`).toEqual(await toldBy(memory.port))
  }
  const drive = driver([end, memory], same)
  await drive.create()
  return { a, drive, memory }
}

async function advanceOf(port: End['port']): Promise<AdvanceRef> {
  const { run } = await workOf(port)
  if (run.kind !== 'active' || run.advance === null) throw new Error('no Run')
  return run.advance
}

describe('a work that hands itself on', () => {
  it('reads the same from the store as from the memory double after every commit', async () => {
    const { a, drive } = await both()
    await drive.accept('input-1')
    await handOver(drive, a.port)
    await handOver(drive, a.port)
    const { work, view, inputs } = await toldBy(a.port)
    expect(work.segment?.ordinal).toBe(3)
    expect(view.rows).toHaveLength(1)
    expect(inputs).toMatchObject([{ ok: { input: work.goingOn?.input } }])
  })

  it('is read on after any entry of it, also one before the handoff, as the rest of one log', async () => {
    const { a, drive } = await both()
    await drive.accept('input-1')
    await handOver(drive, a.port)
    await handOver(drive, a.port)
    const { history } = await toldBy(a.port)
    const ids = history.entries.map(({ id }) => id)
    expect(new Set(history.entries.map(({ segment }) => segment ?? 1))).toEqual(new Set([1, 2, 3]))
    for (const [at, id] of ids.entries())
      expect(await readOnAfter(a.port, id)).toEqual(ids.slice(at + 1))
  })

  it.each(['forward', 'backward'] as const)(
    'is read %s one session at a time, and never past it',
    async direction => {
      const { a, drive, memory } = await both()
      await drive.accept('input-1')
      await handOver(drive, a.port)
      await handOver(drive, a.port)
      const { entries } = (await toldBy(a.port)).history
      for (const port of [a.port, memory.port]) {
        for (const segment of [1, 2, 3]) {
          const own = entries.filter(entry => (entry.segment ?? 1) === segment).map(({ id }) => id)
          expect(own.length).toBeGreaterThan(1)
          expect(await readSession(port, segment, direction)).toEqual(
            direction === 'forward' ? own : own.toReversed(),
          )
        }
        for (const segment of [0, 4, 1.5])
          expect(await beginSession(port, segment, direction)).toMatchObject({
            failure: { kind: 'invalid', field: 'segment' },
          })
        const second = entries.filter(entry => entry.segment === 2).map(({ id }) => id)
        const [from, after] = [second[1]!, entries.at(-1)!.id]
        expect(await readSession(port, 2, direction, from)).toEqual(
          direction === 'forward' ? second.slice(2) : [second[0]],
        )
        for (const outside of [entries[0]!.id, after])
          expect(await beginSession(port, 2, direction, outside)).toMatchObject({
            failure: { kind: 'invalid', field: 'from' },
          })
        expect(
          await port.history.begin({ ...ASKED, direction: 'forward', segment: 1, inherited: true }),
        ).toMatchObject({ failure: { kind: 'invalid', field: 'segment' } })
      }
    },
  )

  it('opens the next session with any end of the Run, and goes on by itself unless it was stopped', async () => {
    const { a, drive } = await both()
    await drive.accept('input-1')
    const goes: boolean[] = []
    for (const how of ['pause', 'end', 'fail'] as const) {
      await drive.start()
      await drive.handOff()
      await (how === 'fail' ? drive.end('failed') : drive[how]())
      await drive.accept(`after-${how}`)
      goes.push((await workOf(a.port)).goingOn !== undefined)
    }
    await drive.start()
    await drive.handOff()
    await drive.stop((await drive.active()).run)
    const { segment, goingOn } = await workOf(a.port)
    expect([...goes, goingOn !== undefined, segment?.ordinal]).toEqual([true, true, true, false, 5])
  })

  it.each(['handed on', 'stopped'])(
    'hears the exit and the calls of a Run of an earlier session that was %s',
    async how => {
      const { a, drive } = await both()
      await drive.accept('input-1')
      await drive.start()
      const advance = await advanceOf(a.port)
      const closed = await drive.active()
      const call = registrationOf(closed.attempt, 'out')
      await drive.observe(closed, [call])
      await drive.handOff()
      await (how === 'stopped' ? drive.stop(closed.run) : drive.end())
      await drive.accept('input-2')
      await drive.start()
      await drive.hear({ kind: 'agent-exit', advance, source: evidence('exit') })
      const producer = { kind: 'model', call: 'log-model-out' } as const
      for (const told of ['first', 'again'])
        await drive.hear({ kind: 'execution', producer, source: evidence(told) })
      expect((await workOf(a.port)).segment?.ordinal).toBe(2)
    },
  )

  it('takes what an execution of an earlier session tells late', async () => {
    const { a, drive } = await both()
    await drive.accept('input-1')
    await drive.start()
    const stopped = await drive.active()
    const advance = await advanceOf(a.port)
    await drive.handOff()
    await drive.stop(stopped.run)
    expect((await workOf(a.port)).segment?.ordinal).toBe(2)
    await drive.hear({ kind: 'agent-exit', advance, source: evidence('exit') })
    await drive.observe(stopped, [registrationOf(stopped.attempt, 'late')])
    await drive.observe(stopped, [
      { kind: 'ended', outcome: 'cancelled', cause: null, disposition: evidence('end'), end: null },
    ])
  })
})

describe('what live work still names of an earlier session', () => {
  it('the attempt of an open call stands in the index, and a control is answered by the execution it was asked of', async () => {
    const { a, end } = await onSql()
    const drive = driver([end])
    await drive.create()
    await drive.accept('input-1')
    await drive.start()
    const stopped = await drive.active()
    await drive.observe(stopped, [registrationOf(stopped.attempt, 'out')])
    await drive.handOff()
    await drive.stop(stopped.run)
    const { controls, historyIndex } = await workOf(a.port)
    const [control] = controls
    expect(historyIndex?.attempts.map(({ attempt }) => attempt)).toEqual([stopped.attempt])
    expect(control).toMatchObject({ state: 'propagating', target: { run: stopped.run } })
    const reached = ['intent-established', 'qualification-revoked', 'producer-confirmed'] as const
    await drive.observe(stopped, [], {
      through: '3',
      records: [
        {
          operation: deriveDriveOperation({
            kind: 'control',
            execution: stopped.execution,
            control: control!.operation,
          }),
          command: 'cancel',
          references: [],
          invocation: null,
          reached: [...reached, 'duty-released'],
          accepted: '2',
        },
      ],
      settled: [],
      urgent: [],
    })
    const after = await workOf(a.port)
    expect(after.controls).toMatchObject([{ state: 'reconciled', pending: [] }])
  })
})

/** The real store, closed and opened again by `reopen`: nothing that was kept in memory is left. */
async function reopened() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'session-changeover-')))
  let real: RealApp = await openRealApp({ root })
  onTestFinished(async () => {
    await real.dispose()
    await rm(root, { recursive: true, force: true })
  })
  const { combination, domainOf } = real
  const storage = {
    get database() {
      return real.storage.database
    },
    commit: (...given: Parameters<RealApp['storage']['commit']>) => real.storage.commit(...given),
    read: (...given: Parameters<RealApp['storage']['read']>) => real.storage.read(...given),
  } as RealApp['storage']
  const agent = agentPublisher({ storage, combination, domainOf })
  const end = {
    ...sqlEnd(real.port, agent),
    get port() {
      return real.port
    },
  } satisfies End
  const reopen = async () => {
    await real.dispose()
    real = await openRealApp({ root })
  }
  return { end, reopen }
}

describe('the residents of a work that hands itself on', () => {
  const key = 'resident-key' as ResidentKey
  const shell = {
    capability: 'Shell',
    version: '1',
    shape: { kind: 'string', value: 'the shape of Shell' },
    admitted: evidence('admitted/Shell'),
  } as const

  it('are in use while nobody adopted anew, and after', async () => {
    const { a, end } = await onSql()
    const users = async () => {
      const read = await a.port.references({
        principal: 'tester',
        scope: 'system',
        key,
        after: null,
        limit: 5,
      })
      return 'ok' in read ? read.ok.sessions : read
    }
    const drive = driver([end])
    const used = [{ session: SESSION, capability: 'Shell', shape: shell.shape }]
    await drive.create({
      residentAdoption: { residents: [shell], keys: [{ capability: 'Shell', key }] },
    })
    await drive.accept('input-1')
    await handOver(drive, a.port)
    expect((await workOf(a.port)).adoptsAnew).toBe(true)
    expect(await users()).toMatchObject(used)
    await drive.start()
    expect((await workOf(a.port)).adoptsAnew).toBeUndefined()
    expect(await users()).toMatchObject(used)
  })
})

describe('a store that is closed at any commit of a handoff', () => {
  // Slow: a real store is opened again after every commit.
  it('goes on from there as if it had stayed open', { tags: ['slow'] }, async () => {
    const { end, reopen } = await reopened()
    const memory = memoryEnd()
    let commits = 0
    const drive = driver([end, memory], async () => {
      commits += 1
      await reopen()
      expect(await toldBy(end.port), `commit ${String(commits)}`).toEqual(await toldBy(memory.port))
    })
    await drive.create()
    await drive.accept('input-1')
    await handOver(drive, end.port)
    await drive.start()
    const stopped = await drive.active()
    const advance = await advanceOf(end.port)
    await drive.observe(stopped, [registrationOf(stopped.attempt, 'out')])
    await drive.handOff()
    await drive.stop(stopped.run)
    await drive.observe(stopped, [registrationOf(stopped.attempt, 'late')])
    await drive.hear({ kind: 'agent-exit', advance, source: evidence('exit') })
    expect((await workOf(end.port)).segment?.ordinal).toBe(3)
  })
})

describe('what a session costs that follows others', () => {
  /** The answer of the history index as a worker reads it that kept nothing, and what it read for it. */
  async function coldIndex(a: App) {
    const read: number[] = []
    const port = {
      execute: (sql: string, params: readonly unknown[]) => {
        const result = a.provider.select('dom_0', sql, params as never)
        read.push(result.rows.length)
        return result
      },
    }
    vi.resetModules()
    const { readHistory } = await import('../src/worker/history-index.ts')
    const work = await workOf(a.port)
    const scope = { kind: 'pending', inputs: work.pending } as const
    const answer = readHistory(port, textOf(TENANT_A), SESSION, work, scope)
    if (answer === 'too-many') throw new Error('too many rows')
    return { attempts: answer.index.attempts.length, read }
  }

  async function costs(handoffs: number) {
    const { a, end } = await onSql()
    const drive = driver([end])
    await drive.create()
    await drive.accept('input-1')
    for (let at = 0; at < handoffs; at += 1) await handOver(drive, a.port)
    const { readSql, participantReads, participantWrites } = a.provider
    const counted = async (act: () => Promise<unknown>) => {
      const before = [readSql.length, participantReads.length, participantWrites.length] as const
      await act()
      const read = participantReads.slice(before[1])
      // How the rows of a list are packed follows how often it was written, not how long the thread is.
      const written = participantWrites
        .slice(before[2])
        .filter(({ sql }) => !sql.includes('sl_state_item'))
      return {
        statements: [readSql.length - before[0], read.length, written.length],
        rows: read.reduce((sum, { rows }) => sum + rows, 0),
      }
    }
    const initial = async () => {
      const { run } = await workOf(a.port)
      if (run.kind !== 'active') throw new Error('no Run')
      return run.initial[0]!
    }
    const start = await counted(() => drive.start())
    const input = await initial()
    const take = await counted(() => drive.take(input))
    const deliver = await counted(() => drive.deliver(input))
    // The same store as another process has it: nothing it kept of the session is there.
    const storage = { ...a.provider.storage, database: {} }
    const elsewhere = createSessionStorage<string>({ ...a.storageOptions, storage })
    const read = await counted(() => workOf(elsewhere))
    return { start, take, deliver, read, index: await coldIndex(a) }
  }

  it('sends as many statements, and reads as many rows, after five of them as after one', async () => {
    const [one, five] = [await costs(1), await costs(5)]
    expect(five).toEqual(one)
    expect(one.read.statements[0]).toBeGreaterThan(0)
    expect(one.index.attempts).toBe(1)
  })
})
