// The session ports of a tenant this process does not hold: absent is denied, unread is unavailable.
import { readTenantText } from '@omne-harness/public-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import type { SessionFailure, SessionTransactionPort } from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import {
  emptyListWhenUnregistered,
  unregisteredTenantIsAbsent,
} from '../../../src/rows/session-storage/standing-ports.ts'
import {
  DIRECTORY_UNREAD,
  type Standing,
} from '../../../src/rows/session-storage/tenant-directory.ts'

const TEXT = JSON.stringify({
  organization: `org_${'1'.repeat(26)}`,
  account: `acc_${'1'.repeat(26)}`,
})
const tenant = readTenantText(TEXT) as TenantId
const OWNER = 'apps/harness-server/session-storage'

type Port = SessionTransactionPort<unknown>
type Call = (input: unknown) => Promise<unknown>

/** Each guarded port, and the action a denial names for it. */
const ACTIONS: ReadonlyArray<readonly [path: string, action: string]> = [
  ['commit', 'commit'],
  ['readWork', 'readWork'],
  ['readCurrentScope', 'readCurrentScope'],
  ['readCall', 'readWork'],
  ['readInput', 'readInput'],
  ['queryOperation', 'queryOperation'],
  ['queryControlOperation', 'queryControlOperation'],
  ['readModelSelection', 'readModelSelection'],
  ['history.begin', 'history.begin'],
  ['history.next', 'history.next'],
  ['history.since', 'history.since'],
  ['history.readModelView', 'history.readModelView'],
  ['history.readForkPoint', 'history.readModelView'],
  ['history.readCompactionContext', 'history.readCompactionContext'],
]

function recordingPort(): Readonly<{ port: Port; calls: string[] }> {
  const calls: string[] = []
  const answering = (path: string): Call => {
    return input => {
      calls.push(`${path}:${String(input)}`)
      return Promise.resolve(succeed(path))
    }
  }
  const port: Record<string, unknown> = { history: {}, marker: 'kept' }
  for (const [path] of ACTIONS) {
    const [first, second] = path.split('.') as [string, string | undefined]
    if (second === undefined) port[first] = answering(path)
    else (port[first] as Record<string, unknown>)[second] = answering(path)
  }
  return { port: port as unknown as Port, calls }
}

const callOf = (port: Port, path: string): Call => {
  const [first, second] = path.split('.') as [string, string | undefined]
  const top = (port as unknown as Record<string, unknown>)[first]
  return (second === undefined ? top : (top as Record<string, unknown>)[second]) as Call
}

const standingOf = (standing: Standing, asked: string[] = []) => ({
  standing: (text: string): Promise<Standing> => {
    asked.push(text)
    return Promise.resolve(standing)
  },
})

describe('a view bound to one tenant', () => {
  it('is the view itself when the request names no tenant', () => {
    const { port } = recordingPort()
    expect(unregisteredTenantIsAbsent(port, standingOf('absent'), null)).toBe(port)
  })

  it('passes every port through while the tenant is held, asking about that tenant each time', async () => {
    const { port, calls } = recordingPort()
    const asked: string[] = []
    const view = unregisteredTenantIsAbsent(port, standingOf('held', asked), TEXT)
    for (const [path] of ACTIONS) expect(await callOf(view, path)('in')).toEqual(succeed(path))
    expect(calls).toEqual(ACTIONS.map(([path]) => `${path}:in`))
    expect(asked).toEqual(ACTIONS.map(() => TEXT))
    expect((view as unknown as { marker: string }).marker).toBe('kept')
  })

  it('denies every port by its action when nobody registered the tenant, and calls nothing', async () => {
    const { port, calls } = recordingPort()
    const view = unregisteredTenantIsAbsent(port, standingOf('absent'), TEXT)
    for (const [path, action] of ACTIONS)
      expect(await callOf(view, path)('in'), path).toEqual(
        fail<SessionFailure>({ kind: 'denied', action }),
      )
    expect(calls).toEqual([])
  })

  it('says the directory cannot be read when the standing is unknown, and calls nothing', async () => {
    const { port, calls } = recordingPort()
    const view = unregisteredTenantIsAbsent(port, standingOf('unknown'), TEXT)
    for (const [path] of ACTIONS)
      expect(await callOf(view, path)('in'), path).toEqual(
        fail<SessionFailure>({ kind: 'unavailable', owner: OWNER, diagnostic: DIRECTORY_UNREAD }),
      )
    expect(calls).toEqual([])
  })
})

describe('the session lists of a tenant nobody registered', () => {
  const page = succeed({ items: [], next: null, completeness: 'complete' as const })
  const down = fail<SessionFailure>({ kind: 'unavailable', owner: 'storage', diagnostic: 'down' })
  const denied = fail<SessionFailure>({ kind: 'denied', action: 'list' })
  const listing = (answer: unknown): Port =>
    ({
      marker: 'kept',
      directory: {
        list: () => Promise.resolve(answer),
        listArchived: () => Promise.resolve(answer),
      },
    }) as unknown as Port
  const lists = async (port: Port, input: unknown): Promise<unknown[]> => {
    const directory = port.directory as unknown as Record<'list' | 'listArchived', Call>
    return [await directory.list(input), await directory.listArchived(input)]
  }

  it('is the port itself when the port lists nothing', () => {
    const port = { marker: 'kept' } as unknown as Port
    expect(emptyListWhenUnregistered(port, standingOf('absent'))).toBe(port)
  })

  it('are empty and complete when the lists are unavailable and the tenant is absent', async () => {
    const asked: string[] = []
    const port = emptyListWhenUnregistered(listing(down), standingOf('absent', asked))
    expect(await lists(port, { tenant })).toEqual([page, page])
    expect(asked).toEqual([TEXT, TEXT])
    expect((port as unknown as { marker: string }).marker).toBe('kept')
  })

  it('stay unavailable when the tenant is held or its standing is unknown', async () => {
    for (const standing of ['held', 'unknown'] as const) {
      const port = emptyListWhenUnregistered(listing(down), standingOf(standing))
      expect(await lists(port, { tenant }), standing).toEqual([down, down])
    }
  })

  it('stay unavailable for what is no tenant, without asking the directory', async () => {
    const asked: string[] = []
    const port = emptyListWhenUnregistered(listing(down), standingOf('absent', asked))
    expect(await lists(port, { tenant: { organization: 'x' } })).toEqual([down, down])
    expect(asked).toEqual([])
  })

  it('pass an answer and any other failure through without asking the directory', async () => {
    const asked: string[] = []
    const some = succeed({ items: ['s'], next: null, completeness: 'complete' as const })
    for (const answer of [some, denied]) {
      const port = emptyListWhenUnregistered(listing(answer), standingOf('absent', asked))
      expect(await lists(port, { tenant })).toEqual([answer, answer])
    }
    expect(asked).toEqual([])
  })
})
