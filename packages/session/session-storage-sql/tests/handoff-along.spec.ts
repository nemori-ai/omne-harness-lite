import { expect, it, vi } from 'vitest'
import {
  CONTINUITY_HANDOFF_PURPOSE,
  deriveHandoffSessionId,
  ownLine,
  type SessionCommand,
  type SessionCreation,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  adoptedInitializationFixture,
  creation,
  evidence,
  initializationFixtureFacts,
  initializationFixtureGuard,
  operationId,
  ordinaryInput,
  sessionId,
} from '@omne-harness/session-contract/testing'
import { app, TENANT_A, type App } from './fixtures/app.ts'
import { activeRun, startRun } from './fixtures/real-provider.ts'

const TITLE = '查清构建为什么慢'
const at = (session: string) => ({ tenant: TENANT_A, session: sessionId(session) })
const commit = (a: App, command: SessionCommand) =>
  a.port.commit({
    access: a.access(TENANT_A, command.input.session),
    command,
    guards:
      command.kind === 'create'
        ? [
            initializationFixtureGuard(
              initializationFixtureFacts(command, null, adoptedInitializationFixture(command)),
            ),
          ]
        : [],
  })

async function work(a: App, session: string): Promise<WorkSnapshot> {
  const read = await a.port.readWork(a.access(TENANT_A, session))
  if (!('ok' in read)) throw new Error(JSON.stringify(read))
  return read.ok
}
async function listed(a: App) {
  const page = await a.port.directory!.list({
    principal: 'tester',
    tenant: TENANT_A,
    after: null,
    limit: 10,
    pinnedFirst: true,
  })
  if (!('ok' in page)) throw new Error(JSON.stringify(page))
  return page.ok.items.map(({ session, title, pinned = false }) => ({ session, title, pinned }))
}

/** A session with words, a pin and these to-dos hands its work on, and its successor is created. */
async function handedOn(todos: readonly string[]) {
  const a = await app()
  const origin = 'session-1'
  expect(await a.create(TENANT_A, origin)).toHaveProperty('ok')
  const value = ordinaryInput('said', TITLE)
  const said = { ...at(origin), operation: operationId('said'), value }
  expect(await commit(a, { kind: 'accept', input: said })).toHaveProperty('ok')
  for (const [index, text] of todos.entries()) {
    const input = { ...at(origin), operation: operationId(`todo-${String(index)}`), text }
    expect(await commit(a, { kind: 'addTodo', input })).toHaveProperty('ok')
  }
  const pinned = { kind: 'pinned', value: true, authorization: evidence('login') } as const
  const pin = { ...at(origin), operation: operationId('pin'), declaration: pinned }
  expect(await commit(a, { kind: 'change', input: pin })).toHaveProperty('ok')
  expect(await startRun(a, 'start-1')).toHaveProperty('ok')
  const { execution } = activeRun(await work(a, origin))
  const operation = operationId('handoff')
  const handedOff = await commit(a, {
    kind: 'endCompaction',
    input: {
      ...at(origin),
      operation,
      participation: {
        execution,
        operation: 'agent-processed',
        joint: 'processed',
        written: '2',
        handover: evidence('processed'),
      },
      ended: {
        ending: 'handoff-advised',
        calledFor: 'budget',
        reason: 'sensor',
        baton: { text: 'baton', archive: origin, originChain: [], diagnostic: 'd' },
      },
      completion: evidence('completion'),
    },
  })
  expect(handedOff).toHaveProperty('ok')
  const successor = deriveHandoffSessionId(TENANT_A, sessionId(origin), operation)
  const task = (await work(a, origin)).tasks.find(item => item.kind === 'continuity-handoff')
  const relation = { kind: 'handoff', origin: sessionId(origin), basis: evidence('basis') } as const
  const made: SessionCreation = creation({
    ...task?.carried,
    purpose: CONTINUITY_HANDOFF_PURPOSE,
    line: ownLine(sessionId(origin)),
    relation: { ...relation, chain: [relation.origin] },
  })
  const spied = vi.spyOn(a.provider.storage, 'commit')
  const created = await commit(a, {
    kind: 'create',
    input: { ...at(successor), operation: operationId('create-next'), creation: made },
  })
  expect(created).toHaveProperty('ok')
  const sizes = spied.mock.calls.flatMap(([request]) =>
    request.commands.map(command => Buffer.byteLength(JSON.stringify(command))),
  )
  return { a, origin, successor, bytes: Math.max(...sizes) }
}

it('the title, the pin and the pending to-dos are of the session that goes on, in the list and in its work', async () => {
  const { a, origin, successor } = await handedOn(['one', 'two'])
  expect(await listed(a)).toEqual([
    { session: successor, title: TITLE, pinned: true },
    { session: origin, title: TITLE, pinned: false },
  ])
  const [from, to] = [await work(a, origin), await work(a, successor)]
  expect(from).toMatchObject({ continuedBy: successor, todos: [] })
  expect(to).toMatchObject({ line: origin, todos: [{ text: 'one' }, { text: 'two' }] })
})

it.each([
  ['short items', Array.from({ length: 420 }, (_, index) => String(index))],
  ['the longest items', Array.from({ length: 40 }, () => '字'.repeat(1_365))],
])(
  'what goes along of %s is bounded, and in the creating command once',
  async (_name, todos) => {
    const { a, origin, successor, bytes } = await handedOn(todos)
    const [from, to] = [await work(a, origin), await work(a, successor)]
    const came = to.todos?.length ?? 0
    expect(came).toBeGreaterThan(0)
    expect(came).toBeLessThan(todos.length)
    expect(from.todos).toHaveLength(todos.length - came)
    expect(to.creation.todosLeft).toEqual([{ session: origin, count: todos.length - came }])
    expect(bytes).toBeLessThan(96 * 1024)
  },
  120_000,
)
