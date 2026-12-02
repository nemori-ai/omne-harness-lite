import type { SessionNotifier } from '@omne-harness/session-contract'
import { assistantMessage } from '@omne-harness/session-contract/testing'
import { registerSessionNotifier } from '@omne-harness/session-storage-sql'
import type { SqlStorage } from '@omne-harness/sql-contract'
import { afterEach, describe, expect, it } from 'vitest'
import { createSessionLogJournal } from '../src/cordis/agent-journal.ts'
import { evidence, ok } from './fixtures/common-journal.ts'
import { sayWrite, takeLoop } from './fixtures/loop-writes.ts'
import { handed, sqlScene, type SqlScene } from './fixtures/sql-scene.ts'

type Notice = Parameters<SessionNotifier['committed']>[0]

const scenes: SqlScene[] = []
const unregisters: (() => void)[] = []
afterEach(async () => {
  for (const unregister of unregisters.splice(0)) unregister()
  for (const s of scenes.splice(0)) await s.close()
})

async function scene(name: string) {
  const s = await sqlScene(name, { storage: 'real' })
  scenes.push(s)
  return s
}

async function started(s: SqlScene) {
  const opened = ok(await s.view.loopJournal.openLoop(s.openInput))
  ok(await handed(s, String(s.initial.id), opened.receipt.evidence))
  await takeLoop(s, 'take')
}

async function kindsOf(s: SqlScene, revision: string): Promise<readonly string[]> {
  const page = ok(
    await s.port.history.begin({
      ...s.sessionAccess,
      kinds: [],
      from: null,
      direction: 'forward',
      pageBytes: 1 << 20,
    }),
  )
  expect(page.next).toBe(null)
  return [...new Set(page.entries.filter(e => e.revision === revision).map(e => e.kind))].sort()
}

describe('the Session participation of an Agent journal commit, the fourth committer', () => {
  it('its batch is told once, with the revision, the batch evidence and the kinds of the log', async () => {
    const s = await scene('journal-notice')
    await started(s)
    // The hand-off is prepared first, in a write of its own: the notice is of the one that applies it.
    const message = assistantMessage('the main reply')
    const source = evidence('message-source')
    const input = await sayWrite(s, 'message', message, source, evidence('message-admission'))
    const notices: Notice[] = []
    unregisters.push(
      registerSessionNotifier(s.storage, {
        committed: notice => {
          notices.push(notice)
          return Promise.resolve()
        },
      }),
    )
    ok(await s.view.loopJournal.appendLoop(input))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(notices).toHaveLength(1)
    const [notice] = notices as [Notice]
    expect(notice.tenant).toEqual(s.sessionAccess.tenant)
    expect(notice.session).toBe(s.sessionAccess.session)
    expect(notice.source.revision).toBe(notice.revision)
    expect(notice.kinds).toEqual(['message.assistant'])
    expect([...notice.kinds].sort()).toEqual(await kindsOf(s, notice.revision))

    ok(await s.view.loopJournal.appendLoop(input))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(notices).toHaveLength(1)
  })
})

describe('a Session reply with a result the Journal cannot decode', () => {
  const undecodable = {
    participant: 'session',
    protocol: '1',
    reply: {
      kind: 'participated',
      response: { result: { $tenant: 'not-a-tenant' }, recovered: false, digest: 'd' },
    },
  }

  it('the publication of the Agent write returns normally', async () => {
    const s = await sqlScene('undecodable-result')
    try {
      const wrapped: SqlStorage = {
        database: s.storage.database,
        registerCombination: input => s.storage.registerCombination(input),
        query: identity => s.storage.query(identity),
        read: (request, options) => s.storage.read(request, options),
        commit: async (request, options) => {
          const result = await s.storage.commit(request, options)
          if (result.kind !== 'committed') return result
          const others = result.responses.filter(item => item.participant !== 'session')
          return { ...result, responses: [...others, undecodable] } as unknown as typeof result
        },
      }
      const journal = createSessionLogJournal<string>({
        storage: wrapped,
        tenantDomainLookup: { lookup: () => Promise.resolve({ kind: 'ready', domain: s.domain }) },
        sessionAccessCheck: {
          check: request =>
            Promise.resolve({ kind: 'allowed', evidence: evidence(`access/${request.operation}`) }),
        },
        combination: s.combination,
      }).forSession(s.access)
      const opened = ok(await journal.loopJournal.openLoop(s.openInput))
      expect(opened.receipt.state).toBe('applied')
    } finally {
      await s.close()
    }
  })
})
