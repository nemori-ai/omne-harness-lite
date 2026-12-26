import { afterEach, describe, expect, it, vi } from 'vitest'
import { judgeMessage } from '@omne-harness/message'
import type { ContextTarget } from '@omne-harness/request-context-contract'
import type {
  BlockEntry,
  ChangesResult,
  ContextReader,
  ScopeRef,
} from '@omne-harness/runtime-context-contract'
import { DELIVERED_PROVENANCE, segmentOf } from '@omne-harness/session-contract'
import type { SqlStorage } from '@omne-harness/sql-contract'
import { readAdoptedSince } from '../src/cordis/adopted-in.ts'
import { createSessionLogJournal } from '../src/cordis/agent-journal.ts'
import { readGuidanceHistory } from '../src/cordis/guidance-history.ts'
import { readGuidanceOriginals } from '../src/cordis/guidance-originals.ts'
import { guidanceBlocks } from '../src/cordis/guidance-window.ts'
import { openContextScope, reminderCommand } from '../src/cordis/model-reminder-commit.ts'
import { createModelReminders } from '../src/cordis/model-reminders.ts'
import { invocation } from './fixtures/adopted-request.ts'
import { adopt, openHanded } from './fixtures/adopted-settled.ts'
import { BATON, nextSession } from './fixtures/changeover.ts'
import { evidence, ok } from './fixtures/common-journal.ts'
import { compactionFixtureGeneration, retainedCompaction } from './fixtures/compaction.ts'
import { guided } from './guided.ts'
import { sqlScene, takeInputs, type SqlScene } from './fixtures/sql-scene.ts'

const scenes: SqlScene[] = []
afterEach(async () => {
  for (const s of scenes.splice(0)) await s.close()
})
async function opened(name: string, options?: Parameters<typeof sqlScene>[1]) {
  const s = await sqlScene(name, options)
  scenes.push(s)
  return s
}
const workOf = async (s: SqlScene) => ok(await s.port.readWork(s.sessionAccess))

async function viewOf(s: SqlScene) {
  const read = ok(
    await s.port.history.readModelView({
      ...s.access,
      basis: null,
      after: null,
      pageBytes: 1_000_000,
    }),
  )
  if (read.kind !== 'page') throw new Error('a page is expected')
  return read
}

describe('the request a session continues', () => {
  const target = (s: SqlScene): ContextTarget => ({
    tenant: s.access.tenant,
    scope: { ref: 'scope:one' } as never,
  })
  const read = async (s: SqlScene, more: object = {}) =>
    s.journals.readAdopted({ tenant: s.access.tenant, session: s.sessionAccess.session, ...more })

  it('is none before its own first one, and a request that is named is read wherever it was adopted', async () => {
    const s = await opened('adopted-changeover')
    await openHanded(s, s.view)
    await adopt(s, s.view, target(s), '1')
    const one = invocation(s.access.tenant, '1')
    expect(await read(s)).toMatchObject({ value: { reference: one } })
    const next = await nextSession(s)
    expect(await read(next)).toEqual({ kind: 'value', value: null })
    expect(await read(next, { reference: one })).toMatchObject({ value: { reference: one } })

    await openHanded(next, next.view, '2')
    const from = (await workOf(next)).segment?.from
    await adopt(next, next.view, target(s), '2', { epoch: `view/t/s/epoch:${from}` })
    expect(await read(next)).toMatchObject({
      value: { reference: invocation(s.access.tenant, '2') },
    })
  })

  it('is not the one of a fork either: what is asked is not even read', async () => {
    const read = vi.fn()
    const input = { executions: [], read, session: read, scope: {} as never, blobs: new Map() }
    const by = { inherited: true } as Parameters<typeof readAdoptedSince>[0]['by']
    expect(await readAdoptedSince({ ...input, by }, 9n)).toEqual({ kind: 'value', value: null })
    expect(read).not.toHaveBeenCalled()
  })
})

describe('what the model is told in the first step of a session that follows another', () => {
  const MODES = 'session.modes' as BlockEntry['key']
  const blockOf = (revision: number, value: unknown): BlockEntry => {
    const at = revision as BlockEntry['revision']
    return {
      key: MODES,
      revision: at,
      state: { kind: 'value', value },
      evidence: { key: MODES, revision: at, scope: { ref: 's' } as ScopeRef, generation: null },
      volatility: 'stable',
    }
  }

  /** The journal of a scene with the reminders of the release over one block whose value the test sets. */
  function telling(s: SqlScene, storage: SqlStorage = s.storage) {
    let now = blockOf(1, { permission: 'ask' })
    const registration = { issued: 1, current: 1 } as never
    const read = () => ({
      scope: { ref: 's' } as ScopeRef,
      cursor: { cursor: String(now.revision) },
      missing: [],
      perRead: [],
    })
    const reader: ContextReader = {
      consumer: 'model',
      scope: { ref: 's' } as ScopeRef,
      snapshot: async () => ({
        kind: 'success',
        registration,
        value: { ...read(), viewRevision: now.revision as never, blocks: [now] },
      }),
      changes: async ({ cursor }): Promise<ChangesResult> => ({
        kind: 'success',
        registration,
        value: {
          ...read(),
          from: Number(cursor) as never,
          to: now.revision as never,
          entries: cursor === String(now.revision) ? [] : [now],
        },
      }),
      read: async () => ({ kind: 'refused', reason: 'closed' }),
      end: async () => undefined,
    }
    const journals = createSessionLogJournal<string>({
      storage,
      combination: s.combination,
      reminders: createModelReminders<string>({
        eligibility: {
          current: async () => ({ kind: 'current', eligibility: { eligibility: 'e1' } }),
        },
        runtimeContext: { bind: async () => ({ kind: 'bound', reader }) },
        descriptors: {
          get: key => ({ key, consumers: ['model'], carriesPrevious: false }) as never,
        },
      }),
      tenantDomainLookup: { lookup: async () => ({ kind: 'ready', domain: s.domain }) },
      sessionAccessCheck: { check: async () => ({ kind: 'allowed', evidence: evidence('ok') }) },
    })
    return {
      set: (revision: number, value: unknown) => (now = blockOf(revision, value)),
      async ready() {
        const snapshot = await workOf(s)
        const scope = openContextScope({ ...s.sessionAccess, snapshot })
        if (scope === null) throw new Error('an open scope is expected')
        return journals.ensureModelHistory({ ...s.access, scope })
      },
    }
  }

  async function toldIn(s: SqlScene): Promise<readonly string[]> {
    const page = ok(
      await s.port.history.begin({
        ...s.access,
        kinds: ['message.system_reminder'],
        from: (await workOf(s)).segment?.from ?? null,
        direction: 'forward',
        pageBytes: 1_000_000,
      }),
    )
    return page.entries
      .map(entry => JSON.stringify(entry.payload))
      .filter(text => text.includes('Runtime context:'))
  }

  it('is the full snapshot, though nothing changed since the session before was told', async () => {
    const s = await opened('told-changeover')
    ok(await s.view.loopJournal.openLoop(s.openInput))
    const { ready } = telling(s)
    ok(await ready())
    expect(await toldIn(s)).toEqual([expect.stringContaining('the current values')])
    const next = await nextSession(s)
    expect(await toldIn(next)).toEqual([])
    ok(await ready())
    expect(await toldIn(next)).toEqual([expect.stringContaining('the current values')])
  })

  it('is the full snapshot also when a reminder of the session before turns out to have landed only then', async () => {
    const s = await opened('told-unknown-changeover')
    ok(await s.view.loopJournal.openLoop(s.openInput))
    let lose = false
    const storage: SqlStorage = {
      ...s.storage,
      commit: async (request, options) => {
        const answer = await s.storage.commit(request, options)
        if (!lose || !JSON.stringify(request.commands).includes('context-reminder')) return answer
        lose = false
        return { kind: 'unknown', identity: request.identity, diagnostic: 'lost reply' }
      },
    }
    const { ready, set } = telling(s, storage)
    ok(await ready())
    lose = true
    set(2, { permission: 'auto' })
    expect(await ready()).toHaveProperty('failure')
    expect(await toldIn(s)).toHaveLength(2)
    const next = await nextSession(s)
    ok(await ready())
    const [text, ...more] = await toldIn(next)
    expect(more).toEqual([])
    expect(text).toContain('the current values')
    expect(text).toContain('auto')
  })
})

it('the originals of a session are its own: a workspace only the one before read is not among them', async () => {
  const s = await opened('originals-changeover')
  ok(await s.view.loopJournal.openLoop(s.openInput))
  const scopesNow = async () =>
    ok(await readGuidanceOriginals(s.port.history, s.access, 'partition')).scopes.map(
      ({ workspace }) => workspace,
    )
  const tell = async (workspace: string) => {
    const snapshot = await workOf(s)
    const scope = openContextScope({ ...s.sessionAccess, snapshot })
    if (scope === null) throw new Error('an open scope is expected')
    const author = JSON.stringify([s.tenantText(s.access.tenant), scope.ref])
    const sources = [{ path: 'AGENTS.md', digest: 'digest', text: `rules of ${workspace}` }]
    const read = guided({ workspace, instance: workspace, root: `/${workspace}`, sources })
    const message = judgeMessage({
      id: `msg_${workspace.repeat(22)}`,
      role: 'system_reminder',
      blocks: guidanceBlocks(read, [], author),
    })
    if (!('ok' in message) || message.ok.role !== 'system_reminder') throw new Error('a reminder')
    const at = snapshot.revision
    const command = { ...s.sessionAccess, scope, at, viewRevision: '1', message: message.ok }
    ok(
      await s.port.commit({
        access: s.sessionAccess,
        command: reminderCommand(command),
        guards: [],
      }),
    )
  }
  await tell('A')
  expect(await scopesNow()).toEqual(['A'])
  await nextSession(s)
  expect(await scopesNow()).toEqual([])
  await tell('B')
  expect(await scopesNow()).toEqual(['B'])
})

it('a baton folded once more still comes from an input that was delivered, and no older history is asked for', async () => {
  const s = await opened('baton-provenance')
  ok(await s.view.loopJournal.openLoop(s.openInput))
  const next = await nextSession(s)
  await openHanded(next, next.view, '2')
  await takeInputs(next, next.view, 'take-next')
  expect(segmentOf(await workOf(next))).toBe(2)
  const page = await viewOf(next)
  const [baton] = page.rows
  expect(baton?.message.blocks).toMatchObject([{ text: BATON }])
  expect(baton?.provenance).toMatchObject([{ owner: DELIVERED_PROVENANCE }])
  const { basis } = page
  const context = ok(
    await next.port.history.readCompactionContext({ ...next.access, basis, coverTo: null }),
  )
  if (context.kind !== 'context') throw new Error('a context is expected')
  const message = judgeMessage({
    id: 'msg_abcdefghijklmnopqrstuv',
    role: 'compaction',
    blocks: [
      { kind: 'text', id: 'sum', text: 'sum', visibility: { toModel: true, toHuman: true } },
    ],
    covers: { from: context.value.origin, to: page.rows.at(-1)!.entry },
    retained: context.value.open,
    derivation: compactionFixtureGeneration,
  })
  if (!('ok' in message)) throw new Error('compaction expected')
  const view = { ...next.view, received: next.view.received! }
  const { write } = await retainedCompaction(
    { ...next, view, history: next.port.history },
    message.ok,
  )
  ok(await next.view.loopJournal.appendLoop(write))
  const folded = (await viewOf(next)).rows.find(row => row.message.role === 'compaction')
  expect(folded?.provenance?.map(source => source.owner)).toEqual([DELIVERED_PROVENANCE])
  const begin = vi.fn(next.port.history.begin)
  const history = { ...next.port.history, begin }
  expect(await readGuidanceHistory(history, next.access, 'scope')).toMatchObject({
    ok: { summarizedScopes: [] },
  })
  expect(begin).not.toHaveBeenCalled()
})
