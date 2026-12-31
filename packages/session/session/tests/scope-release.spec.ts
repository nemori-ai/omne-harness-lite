import { afterEach, describe, expect, it } from 'vitest'
import type { ProducerFact, WorkSnapshot } from '@omne-harness/session-contract'
import {
  creation,
  evidence,
  operationId,
  sessionId,
  succeeded,
} from '@omne-harness/session-contract/testing'
import { controlFixture, turn } from './fixtures/control-fixture.ts'
import { memoryBackend, type BackendFactory } from './fixtures/backends.ts'
import { archiveAnswered } from '../src/scope-release.ts'
import { harness, TENANT_A, type Harness, type HarnessOptions } from './fixtures/harness.ts'

const open: Harness[] = []
afterEach(async () => {
  for (const h of open.splice(0)) await h.close()
})

const INTERVAL = 10_000
const collapsed = new WeakMap<Harness, unknown>()
const archives = (h: Harness) => collapsed.get(h)

async function settle(): Promise<void> {
  for (let round = 0; round < 20; round += 1) await turn()
}

/** A session, and every fact the instance hands in for it. */
async function archived(
  setup: (h: Harness) => void = () => undefined,
  policy: HarnessOptions['policy'] = {},
): Promise<Readonly<{ h: Harness; facts: ProducerFact[] }>> {
  const h = await harness({ backend: memoryBackend, policy })
  open.push(h)
  const facts: ProducerFact[] = []
  h.view.onCommit((input, next) => {
    if (input.command.kind === 'receive') facts.push(input.command.input.fact)
    return next()
  })
  setup(h)
  await h.create('session-1')
  h.bindings.controls.bind(TENANT_A, sessionId('session-1'))
  const answer = succeeded(
    await h.faces('intake').work.control({
      ...h.access('session-1'),
      operation: operationId('archive-session-1'),
      intent: { kind: 'archive' },
    }),
    'archive',
  )
  collapsed.set(h, answer.collapsed)
  await settle()
  return { h, facts }
}

const read = async (h: Harness): Promise<WorkSnapshot> =>
  succeeded(await h.backend.transactions.readWork(h.access('session-1')), 'read')
const releases = (snapshot: WorkSnapshot) =>
  snapshot.tasks.filter(task => task.kind === 'scope-release')

describe('the release of the scope of an archived session', () => {
  it('asks for the release under the identity of the task and lets the task go once it reads released', async () => {
    const { h, facts } = await archived()
    const asked = h.scopeRelease.controls.requests()
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({
      session: 'session-1',
      task: operationId('archive-session-1'),
    })
    expect(asked[0]?.scope).toMatch(/^session-scope:/u)
    const snapshot = await read(h)
    expect(releases(snapshot)).toEqual([])
    expect(snapshot.releasedScopes).toEqual([
      { task: operationId('archive-session-1'), scope: asked[0]?.scope },
    ])
    expect(facts.map(fact => fact.kind)).toEqual(['scope-release'])
  })

  it('counts the calls that were left as the archive found them, also when they end at once', async () => {
    const producer = { kind: 'tool', call: 'forwarded-1' } as const
    const left = { producer, label: null as never, state: null as never }
    let isArchived = false
    const { h } = await archived(made => {
      made.view.onCommit(async (input, next) => {
        const answer = await next()
        if (input.command.kind === 'control') isArchived = true
        return answer
      })
      made.callStates.port = {
        read: async () => ({ failure: { kind: 'not-found' } }),
        forwarded: async () => ({ ok: isArchived ? [] : [left] }),
      }
    })
    expect(archives(h)).toEqual({ runs: 0, backgroundCalls: 1 })
  })

  it('withdraws the calls that were left under the scope, counts them, and sweeps it once none is left', async () => {
    const producer = { kind: 'tool', call: 'forwarded-1' } as const
    const left = { producer, label: null as never, state: null as never }
    const ways: ('away' | 'left' | 'none')[] = ['left', 'left', 'away', 'left']
    const asked: string[] = []
    const sent: unknown[] = []
    const { h } = await archived(made => {
      made.callControl.port = {
        control: async input => {
          sent.push([input.producer, input.intent, input.control])
          return { ok: 'recorded' }
        },
      }
      made.callStates.port = {
        read: async () => ({ failure: { kind: 'not-found' } }),
        forwarded: async ({ scope }) => {
          asked.push(scope)
          const now = ways.shift() ?? 'none'
          if (now === 'away')
            return { failure: { kind: 'unavailable', owner: 'tool', diagnostic: 'away' } }
          return { ok: now === 'left' ? [left] : [] }
        },
      }
    })
    expect(archives(h)).toEqual({ runs: 0, backgroundCalls: 1 })
    expect(new Set(asked).size).toBe(1)
    expect(h.scopeRelease.controls.requests()).toEqual([])
    for (let round = 0; round < 8; round += 1) {
      h.clock.controls.advance(INTERVAL)
      await settle()
    }
    expect(sent.length).toBeGreaterThan(0)
    expect(new Set(sent.map(each => JSON.stringify(each)))).toEqual(
      new Set([JSON.stringify([producer, 'withdraw', operationId('archive-session-1')])]),
    )
    expect(h.scopeRelease.controls.requests()).toHaveLength(1)
    expect(releases(await read(h))).toEqual([])
  })

  it('does not sweep the scope while a call the archive stops has not answered', async () => {
    const { h, calls } = await controlFixture()
    open.push(h)
    await calls('tool')
    succeeded(
      await h.faces('intake').work.control({
        ...h.access(),
        operation: operationId('archive-busy'),
        intent: { kind: 'archive' },
      }),
      'archive',
    )
    await settle()
    h.clock.controls.advance(INTERVAL)
    await settle()
    const snapshot = await read(h)
    const archive = snapshot.controls.find(
      control => control.operation === operationId('archive-busy'),
    )
    expect(archive?.pending).not.toEqual([])
    expect(releases(snapshot)).toHaveLength(1)
    expect(h.scopeRelease.controls.requests()).toEqual([])
  })

  it('keeps the task while the readback is pending, and lets it go when a later readback is released', async () => {
    const { h, facts } = await archived(h => h.scopeRelease.controls.dispositions(['pending']))
    expect(releases(await read(h))).toMatchObject([{ state: 'pending', last: ['pending'] }])
    h.scopeRelease.controls.dispositions(['released'])
    h.clock.controls.advance(INTERVAL)
    await settle()
    expect(releases(await read(h))).toEqual([])
    expect(facts.map(fact => 'dispositions' in fact && fact.dispositions)).toEqual([
      ['pending'],
      ['released'],
    ])
  })

  it('records a readback only when it differs from the last one it recorded', async () => {
    const { h, facts } = await archived(h => h.scopeRelease.controls.dispositions(['unavailable']))
    for (let round = 0; round < 3; round += 1) {
      h.clock.controls.advance(INTERVAL)
      await settle()
    }
    expect(h.scopeRelease.controls.requests()).toHaveLength(4)
    expect(facts).toHaveLength(1)
    expect(releases(await read(h))).toMatchObject([{ last: ['unavailable'] }])
  })

  it('records nothing for a readback with no disposition, and keeps the task', async () => {
    const { h, facts } = await archived(h => h.scopeRelease.controls.dispositions([]))
    expect(h.scopeRelease.controls.requests()).toHaveLength(1)
    expect(facts).toEqual([])
    expect(releases(await read(h))).toMatchObject([{ last: [] }])
  })

  it('goes on asking, further apart, while the readback stays the same, until the scope is released', async () => {
    const { h, facts } = await archived(h => h.scopeRelease.controls.dispositions(['unavailable']))
    for (let round = 0; round < 40; round += 1) {
      h.clock.controls.advance(300_000)
      await settle()
    }
    expect(h.scopeRelease.controls.requests()).toHaveLength(41)
    expect(facts).toHaveLength(1)
    expect(h.diagnostics().filter(item => item.reason === 'still-owed')).toEqual([
      expect.objectContaining({ step: 'task', detail: 'scope-release' }),
    ])
    h.scopeRelease.controls.dispositions(['released'])
    h.clock.controls.advance(300_000)
    await settle()
    expect(releases(await read(h))).toEqual([])
  })

  it('keeps the task while the port is away, and releases once it is back', async () => {
    const { h } = await archived(h => {
      h.release.port = null
    })
    expect(releases(await read(h))).toMatchObject([{ last: [] }])
    h.release.port = h.scopeRelease
    h.clock.controls.advance(INTERVAL)
    await settle()
    expect(h.scopeRelease.controls.requests()).toHaveLength(1)
    expect(releases(await read(h))).toEqual([])
  })

  it('asks again under the same identity when the result of a release is not known', async () => {
    const tasks: string[] = []
    const { h, facts } = await archived(h => {
      h.release.port = {
        release: input => {
          tasks.push(input.task)
          return Promise.reject(new Error('the holder gave no answer'))
        },
      }
    })
    expect(facts).toEqual([])
    h.release.port = {
      release: input => {
        tasks.push(input.task)
        return h.scopeRelease.release(input)
      },
    }
    h.clock.controls.advance(INTERVAL)
    await settle()
    expect(tasks).toEqual([operationId('archive-session-1'), operationId('archive-session-1')])
    expect(releases(await read(h))).toEqual([])
  })

  it('keeps a task that is not authorized and reports it to the maintainer', async () => {
    const { h } = await archived(h => h.scopeRelease.controls.dispositions(['not-authorized']))
    expect(releases(await read(h))).toMatchObject([{ last: ['not-authorized'] }])
    expect(h.diagnostics()).toContainEqual(
      expect.objectContaining({ step: 'release', session: 'session-1', reason: 'not-authorized' }),
    )
  })

  it('asks for nothing on an instance with no release task', async () => {
    const h = await harness({ backend: memoryBackend })
    open.push(h)
    await h.create('session-1')
    h.bindings.controls.bind(TENANT_A, sessionId('session-1'))
    const handle = succeeded(await h.instance.maintain(h.access('session-1').tenant), 'maintain')
    h.clock.controls.advance(INTERVAL * 6)
    await settle()
    await handle.release()
    expect(h.scopeRelease.controls.requests()).toEqual([])
  })
})

describe('whether the archive has reached every producer it stops', () => {
  const task = {
    kind: 'scope-release',
    archive: operationId('archive'),
    scope: 'session-scope:a',
    state: 'pending',
    last: [],
  } as const
  const control = (operation: string, pending: number, waiting: number | null) =>
    ({
      operation: operationId(operation),
      pending: Array.from({ length: pending }, () => ({ kind: 'tool', call: 'c' })),
      ...(waiting === null
        ? {}
        : { pendingUnassociatedWaiting: Array.from({ length: waiting }, () => ({})) }),
    }) as unknown as WorkSnapshot['controls'][number]
  const answered = (...controls: WorkSnapshot['controls']) =>
    archiveAnswered({ controls } as unknown as WorkSnapshot, task)

  it.each([
    ['no control of the archive is left', [], true],
    ['the archive has no producer left to answer', [control('archive', 0, 0)], true],
    ['the archive records no waits', [control('archive', 0, null)], true],
    ['a producer the archive stops has not answered', [control('archive', 1, 0)], false],
    ['a wait the archive stops has not answered', [control('archive', 0, 1)], false],
    ['another control waits on a producer', [control('other', 1, 1)], true],
  ] as const)('%s', (_name, controls, expected) => {
    expect(answered(...controls)).toBe(expected)
  })
})

describe('the readbacks the drive records', () => {
  it.each([
    [
      ['unavailable', 'pending'],
      ['pending', 'unavailable'],
    ],
    [
      ['pending', 'unavailable'],
      ['unavailable', 'pending'],
    ],
  ] as const)('takes %j then %j as no change', async (first, then) => {
    const { h, facts } = await archived(h => h.scopeRelease.controls.dispositions(first))
    h.scopeRelease.controls.dispositions(then)
    h.clock.controls.advance(INTERVAL)
    await settle()
    expect(h.scopeRelease.controls.requests()).toHaveLength(2)
    expect(facts).toHaveLength(1)
    expect(h.diagnostics().filter(item => item.step === 'release')).toEqual([])
  })

  it('keeps a task whose readback is released only in part, and asks for it again', async () => {
    const { h, facts } = await archived(h =>
      h.scopeRelease.controls.dispositions(['released', 'pending']),
    )
    expect(facts).toHaveLength(1)
    expect(releases(await read(h))).toMatchObject([{ last: ['released', 'pending'] }])
    h.clock.controls.advance(INTERVAL)
    await settle()
    expect(h.scopeRelease.controls.requests()).toHaveLength(2)
    expect(facts).toHaveLength(1)
  })

  it('asks once for each session the archive reaches, each under the identity of its own task', async () => {
    const h = await harness({ backend: memoryBackend })
    open.push(h)
    await h.create('session-1')
    succeeded(
      await h.faces('intake').management.create({
        ...h.access('child'),
        operation: operationId('create-child'),
        creation: creation({
          relation: { kind: 'child', parent: sessionId('session-1'), basis: evidence('basis') },
          attendance: 'unattended',
        } as never),
      }),
      'create the child',
    )
    for (const session of ['session-1', 'child'])
      h.bindings.controls.bind(TENANT_A, sessionId(session))
    succeeded(
      await h.faces('intake').work.control({
        ...h.access('session-1'),
        operation: operationId('archive-session-1'),
        intent: { kind: 'archive' },
      }),
      'archive',
    )
    await settle()
    const asked = h.scopeRelease.controls.requests()
    expect(asked.map(request => request.session).sort()).toEqual(['child', 'session-1'])
    expect(new Set(asked.map(request => request.task)).size).toBe(2)
  })
})

describe('a release left over by an instance that stopped', () => {
  it('is driven again by the scan of the next instance over the same log', async () => {
    let opened: ReturnType<typeof memoryBackend.open> | undefined
    const shared: BackendFactory = {
      name: 'one memory pair for two instances',
      open: checks => (opened ??= memoryBackend.open(checks)),
    }
    const first = await harness({ backend: shared })
    first.release.port = null
    await first.create('session-1')
    first.bindings.controls.bind(TENANT_A, sessionId('session-1'))
    succeeded(
      await first.faces('intake').work.control({
        ...first.access('session-1'),
        operation: operationId('archive-session-1'),
        intent: { kind: 'archive' },
      }),
      'archive',
    )
    await settle()
    await first.close()

    const next = await harness({ backend: shared })
    open.push(next)
    next.bindings.controls.bind(TENANT_A, sessionId('session-1'))
    const handle = succeeded(await next.instance.maintain(TENANT_A), 'maintain')
    await settle()
    await handle.release()
    expect(next.scopeRelease.controls.requests()).toHaveLength(1)
    expect(releases(await read(next))).toEqual([])
  })
})
