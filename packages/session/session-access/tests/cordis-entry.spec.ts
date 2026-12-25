import { Context, Service } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import type { Principal } from '@omne-harness/access-cordis-contract'
import { readJsonText } from '@omne-harness/json-text'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { AccessRegistryProvider } from '@omne-harness/server-entry/cordis'
import { SessionService } from '@omne-harness/session-cordis-contract/cordis'
import { createSessionAccessPlugin } from '../src/cordis.ts'
import type { RequestJournal } from '../src/ports.ts'
import { createJournalDouble, type JournalDouble } from './fixtures/journal-double.ts'
import { createSessionDouble } from './fixtures/session-double.ts'
import { createWorld, fixtureLogin, loginIdentity, resolveDefinition } from './fixtures/world.ts'

const ALICE = fixtureLogin('a')
const SESSION = { name: 'session', major: 1 }
const signal = new AbortController().signal

function harness(withDirectory: boolean) {
  const double = createSessionDouble({
    members: new Map([
      [`${ALICE.tenant.organization.text}/${ALICE.account.text}`, new Set([ALICE.account.text])],
    ]),
  })
  const reads: string[] = []
  const callerOf = (service: object): string => {
    const config: unknown = Reflect.get(service, Service.resolveConfig)?.call(service)
    return (config as { caller?: string } | undefined)?.caller ?? 'none'
  }
  class FakeSession extends SessionService {
    get management() {
      reads.push(`management:${callerOf(this)}`)
      return double.faces.management as never
    }
    get work() {
      reads.push(`work:${callerOf(this)}`)
      return double.faces.work as never
    }
    get history() {
      reads.push(`history:${callerOf(this)}`)
      return double.faces.history as never
    }
    get reconciliation() {
      return {} as never
    }
  }
  Object.defineProperty(FakeSession.prototype, 'directory', {
    get(this: object) {
      reads.push(`directory:${callerOf(this)}`)
      return withDirectory
        ? { list: async () => ({ ok: { items: [], next: null, completeness: 'complete' } }) }
        : undefined
    },
  })
  return { double, reads, FakeSession }
}

type Assembly = Readonly<{
  directory?: boolean
  store?: JournalDouble
  resumed?: () => Promise<void>
}>

/** An enter that must be taken: the protocol is served and has this name. */
function taken(registry: AccessRegistryProvider, name: string) {
  const entered = registry.enter(SESSION, name)
  if ('refused' in entered) throw new Error(`${name}: ${entered.refused}`)
  return entered
}

async function assemble({
  directory = true,
  store = createJournalDouble(),
  resumed,
}: Assembly = {}) {
  const { double, reads, FakeSession } = harness(directory)
  const world = createWorld()
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin(AccessRegistryProvider)
  const session = await root.plugin(FakeSession)
  const prepared: string[] = []
  const resumes: string[] = []
  const plugin = await root.plugin(
    createSessionAccessPlugin({
      journal: async () => store.open(),
      principals: () => ({
        actingFor: async (_login, tenantText) =>
          tenantText === ALICE.tenantText ? { ok: world.issue(ALICE) } : { refused: 'denied' },
        resume: async (tenantText, login) => {
          resumes.push(login)
          await resumed?.()
          return tenantText === ALICE.tenantText
            ? { ok: world.issue(ALICE) }
            : { refused: 'denied' }
        },
      }),
      facts: {
        describe: () => ({
          tenant: ALICE.tenant,
          account: ALICE.account.text,
          login: ALICE.loginText,
        }),
      },
      definitions: () => resolveDefinition,
      listing: directory => ({
        list: async ({ filter: _filter, withWorkspaces: _told, ...input }) => {
          const answered = await directory.list({ ...input, principal: input.principal })
          return 'ok' in answered ? { ok: answered.ok as never } : { refused: 'basis-unavailable' }
        },
        listArchived: async () => ({ refused: 'basis-unavailable' }),
        place: async () => ({ refused: 'basis-unavailable' }),
      }),
      prepareCreation: input => {
        prepared.push(input.creation.purpose)
        return input
      },
    }),
    {
      maxPageBytes: 65536,
      historyKinds: ['message.user'],
      defaultListLimit: 50,
      maxListLimit: 50,
      requestQueueLimit: 8,
      requestRetryDelaysMs: [1],
    },
  )
  const registry = root.accessRegistry as unknown as AccessRegistryProvider
  const call = async (name: string, principal: unknown, body: unknown) => {
    const entered = taken(registry, name)
    if (entered.member.kind !== 'operation') throw new Error(`${name} is not an operation`)
    try {
      return await entered.member.handler(
        { principal: principal as never, messageId: 'm-1', signal },
        body,
      )
    } finally {
      entered.leave()
    }
  }
  return { root, registry, session, plugin, double, reads, prepared, resumes, store, world, call }
}

function userMessage(text: string) {
  const read = readJsonText(
    JSON.stringify({
      id: 'msg_abcdefghijklmnopqrstuv',
      role: 'user',
      blocks: [{ kind: 'text', id: 'block-1', visibility: { toHuman: true, toModel: true }, text }],
    }),
    {
      maxBytes: 65536,
      maxDepth: 16,
      maxItems: 4096,
      maxMembers: 256,
      maxStringLength: 65536,
      maxNumberLength: 32,
    },
  )
  if (read.kind !== 'ok') throw new Error('fixture json did not read')
  return read.value
}

describe('the session access plugin on real Cordis', () => {
  it('mounts session/v1 with the eight operations and observe-session', async () => {
    const { registry } = await assemble()
    for (const name of [
      'create-session',
      'query-create-session',
      'send-input',
      'query-send-input',
      'read-history',
      'read-waiting',
      'list-sessions',
      'cancel-run',
      'stop-call',
    ])
      expect(taken(registry, name).member.kind).toBe('operation')
    expect(taken(registry, 'observe-session').member.kind).toBe('observation')
  })

  it('mounts list-sessions as a login read of the small limit', async () => {
    const { registry } = await assemble()
    const { member } = taken(registry, 'list-sessions')
    if (member.kind !== 'operation') throw new Error('list-sessions is not an operation')
    expect([member.contract.identity, member.contract.effect, member.contract.limit]).toEqual([
      'login',
      'read',
      'small',
    ])
  })

  it('reads the session list as reader, and answers basis-unavailable when Session has none', async () => {
    const withDirectory = await assemble()
    const listed = await withDirectory.call('list-sessions', loginIdentity(ALICE), {
      tenant: ALICE.tenant,
      cursor: null,
    })
    expect(listed).toEqual({
      outcome: 'succeeded',
      body: { sessions: [], next: null, completeness: 'complete' },
    })
    expect(withDirectory.reads).toContain('directory:reader')
    expect(withDirectory.reads).not.toContain('directory:none')

    const without = await assemble({ directory: false })
    expect(
      await without.call('list-sessions', loginIdentity(ALICE), {
        tenant: ALICE.tenant,
        cursor: null,
      }),
    ).toEqual({ outcome: 'basis-unavailable' })
  })

  it('reads management as intake through the assembly preparation and history as reader', async () => {
    const { call, reads, prepared, world } = await assemble()
    const created = await call('create-session', world.issue(ALICE) as Principal, {
      createCallId: 'create-1',
      definition: 'assistant',
      purpose: 'hello',
    })
    expect(created).toMatchObject({ outcome: 'succeeded' })
    expect(prepared).toEqual(['hello'])
    const session = (created as { body: { session: string } }).body.session
    const page = await call('read-history', loginIdentity(ALICE), {
      tenant: ALICE.tenant,
      session,
      cursor: null,
      direction: 'forward',
      pageBytes: '1024',
    })
    expect(page).toMatchObject({ outcome: 'succeeded' })
    expect(reads).toContain('management:intake')
    expect(reads).toContain('history:reader')
    expect(reads).not.toContain('management:none')
    expect(reads).not.toContain('history:none')
  })

  it('takes send-input through the queue of the journal the assembly opens', async () => {
    const { call, store, world } = await assemble()
    const created = await call('create-session', world.issue(ALICE) as Principal, {
      createCallId: 'create-1',
      definition: 'assistant',
      purpose: 'hello',
    })
    const session = (created as { body: { session: string } }).body.session
    const answer = await call('send-input', loginIdentity(ALICE), {
      tenant: ALICE.tenant,
      session,
      acceptId: 'accept-1',
      inputId: 'input-1',
      message: userMessage('hi'),
    })
    expect(answer).toEqual({ outcome: 'succeeded', body: { recovered: false } })
    expect(store.records().map(record => record.kind)).toEqual(['enqueued', 'left'])
  })

  it('stops draining when it is unloaded: the admission on its way ends, the queue stays in the journal', async () => {
    let release = (): void => {}
    const gate = new Promise<void>(resolve => {
      release = resolve
    })
    const { call, plugin, registry, resumes, store, double, world } = await assemble({
      resumed: () => gate,
    })
    const created = await call('create-session', world.issue(ALICE) as Principal, {
      createCallId: 'create-1',
      definition: 'assistant',
      purpose: 'hello',
    })
    const session = (created as { body: { session: string } }).body.session
    const send = (acceptId: string) => {
      const entered = taken(registry, 'send-input')
      if (entered.member.kind !== 'operation') throw new Error('send-input is not an operation')
      entered.signal.addEventListener('abort', () => entered.leave())
      return entered.member.handler(
        { principal: loginIdentity(ALICE) as never, messageId: 'm-1', signal: entered.signal },
        { tenant: ALICE.tenant, session, acceptId, inputId: acceptId, message: userMessage('hi') },
      )
    }
    const first = send('accept-a')
    const second = send('accept-b')
    await vi.waitFor(() => expect(resumes).toHaveLength(1))
    await plugin.dispose()
    expect(registry.enter(SESSION, 'send-input')).toEqual({ refused: 'not-mounted' })
    release()
    expect(await first).toEqual({ outcome: 'succeeded', body: { recovered: false } })
    const waited = new Promise(resolve => setTimeout(() => resolve('still waiting'), 30))
    expect(await Promise.race([second, waited])).toBe('still waiting')
    expect(resumes).toHaveLength(1)
    expect(double.controls.calls().filter(made => made.method === 'accept')).toHaveLength(1)
    expect(store.open().pending.map(request => request.acceptId)).toEqual(['accept-a', 'accept-b'])
  })

  it('answers basis-unavailable while Session is off the tree and keeps the protocol mounted', async () => {
    const { call, session, registry, world } = await assemble()
    await session.dispose()
    const answer = await call('create-session', world.issue(ALICE) as Principal, {
      createCallId: 'create-1',
      definition: 'assistant',
      purpose: 'hello',
    })
    expect(answer).toEqual({ outcome: 'basis-unavailable' })
    expect('refused' in registry.enter(SESSION, 'create-session')).toBe(false)
  })

  it('closes the journal it was still opening when it is unloaded first: admits nothing, mounts nothing', async () => {
    const { FakeSession } = harness(true)
    const world = createWorld()
    const root = new Context()
    await root.plugin(DynamisService)
    await root.plugin(AccessRegistryProvider)
    await root.plugin(FakeSession)
    let opened: (journal: RequestJournal) => void = () => {}
    const opening = new Promise<RequestJournal>(resolve => {
      opened = resolve
    })
    let asked = 0
    let closes = 0
    let resumes = 0
    const fiber = root.plugin(
      createSessionAccessPlugin({
        journal: () => {
          asked += 1
          return opening
        },
        principals: () => ({
          actingFor: async () => ({ ok: world.issue(ALICE) }),
          resume: async () => {
            resumes += 1
            return { ok: world.issue(ALICE) }
          },
        }),
        facts: {
          describe: () => ({
            tenant: ALICE.tenant,
            account: ALICE.account.text,
            login: ALICE.loginText,
          }),
        },
        definitions: () => resolveDefinition,
        listing: () => ({
          list: async () => ({ refused: 'basis-unavailable' }),
          listArchived: async () => ({ refused: 'basis-unavailable' }),
          place: async () => ({ refused: 'basis-unavailable' }),
        }),
      }),
      {
        maxPageBytes: 65536,
        historyKinds: ['message.user'],
        defaultListLimit: 50,
        maxListLimit: 50,
        requestQueueLimit: 8,
        requestRetryDelaysMs: [1],
      },
    )
    await vi.waitFor(() => expect(asked).toBe(1))
    const disposing = fiber.dispose()
    opened({
      pending: [
        {
          seq: 1,
          tenant: ALICE.tenantText,
          session: 'ses_abcdefghijklmnopqrstuv',
          login: ALICE.loginText,
          acceptId: 'accept-a',
          inputId: 'input-a',
          message: '{}',
        },
      ],
      append: async () => true,
      close: async () => {
        closes += 1
      },
    })
    await disposing
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(closes).toBe(1)
    expect(resumes).toBe(0)
    expect(root.logger.buffer.filter(logged => logged.type === 'error')).toEqual([])
    const registry = root.accessRegistry as unknown as AccessRegistryProvider
    expect(registry.enter(SESSION, 'send-input')).toEqual({ refused: 'not-mounted' })
  })
})
