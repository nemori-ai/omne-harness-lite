// The session ports of a tenant this process does not hold: absent is denied, unread is unavailable.
import { readTenantText } from '@omne-harness/public-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import type { SessionFailure, SessionTransactionPort } from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import {
  emptyListWhenUnregistered,
  LIST_WAIT_MS,
  listsAfterOwnProjections,
  tenantLists,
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

describe('the session lists of a tenant whose sessions this process holds', () => {
  const some = succeed({ items: ['s'], next: null, completeness: 'complete' as const })
  const world = (shown: (tenant: string) => Promise<void>) => {
    const order: string[] = []
    const read = (name: string) => () => {
      order.push(name)
      return Promise.resolve(some)
    }
    const inner = {
      marker: 'kept',
      directory: { list: read('list'), listArchived: read('listArchived') },
    } as unknown as Port
    const port = listsAfterOwnProjections(inner, async text => {
      order.push(`shown:${text}`)
      await shown(text)
      order.push('written')
    })
    const directory = port.directory as unknown as Record<'list' | 'listArchived', Call>
    return { port, directory, order }
  }

  it('are read after what the sessions of that tenant left for the view is written', async () => {
    const w = world(() => new Promise(resolve => setTimeout(resolve, 5)))
    expect(await w.directory.list({ tenant })).toEqual(some)
    expect(await w.directory.listArchived({ tenant })).toEqual(some)
    const waited = [`shown:${TEXT}`, 'written']
    expect(w.order).toEqual([...waited, 'list', ...waited, 'listArchived'])
    expect((w.port as unknown as { marker: string }).marker).toBe('kept')
  })

  it('are read all the same when the write cannot be waited for, and at once for what is no tenant', async () => {
    const failing = world(() => Promise.reject(new Error('the storage is away')))
    expect(await failing.directory.list({ tenant })).toEqual(some)
    expect(failing.order).toEqual([`shown:${TEXT}`, 'list'])
    const none = world(() => Promise.resolve())
    expect(await none.directory.list({ tenant: { organization: 'x' } })).toEqual(some)
    expect(none.order).toEqual(['list'])
  })

  it('are read after the wait limit when the write does not end: a list is not held by a view that cannot be written', async () => {
    const order: string[] = []
    const inner = {
      directory: {
        list: () => (order.push('list'), Promise.resolve(some)),
        listArchived: () => Promise.resolve(some),
      },
    } as unknown as Port
    const never = new Promise<void>(() => undefined)
    const port = listsAfterOwnProjections(inner, () => never, { waitMs: 30 })
    const directory = port.directory as unknown as Record<'list', Call>
    const began = Date.now()
    const reading = directory.list({ tenant })
    await new Promise(resolve => setTimeout(resolve, 5))
    expect(order).toEqual([])
    expect(await reading).toEqual(some)
    expect(Date.now() - began).toBeGreaterThanOrEqual(25)
    expect(LIST_WAIT_MS).toBe(2000)
  })

  it('narrowed to DRBs, are read once the rows of an earlier version are filled', async () => {
    const order: string[] = []
    const inner = {
      directory: {
        list: () => (order.push('list'), Promise.resolve(some)),
        listArchived: () => (order.push('archived'), Promise.resolve(some)),
      },
    } as unknown as Port
    const filled = Promise.withResolvers<void>()
    const port = listsAfterOwnProjections(inner, () => Promise.resolve(), {
      filled: filled.promise,
    })
    const directory = port.directory as unknown as Record<'list' | 'listArchived', Call>
    const reads = [
      directory.list({ tenant, filter: { drbs: ['drb_a'] } }),
      directory.listArchived({ tenant, filter: { drbs: 'any' } }),
      directory.list({ tenant }),
    ]
    await reads[2]
    expect(order).toEqual(['list'])
    filled.resolve()
    await Promise.all(reads)
    expect([...order].sort()).toEqual(['archived', 'list', 'list'])
  })

  it('is the port itself when the port lists nothing', () => {
    const port = { marker: 'kept' } as unknown as Port
    expect(listsAfterOwnProjections(port, () => Promise.resolve())).toBe(port)
  })
})

describe('the lists of a tenant as a process answers them', () => {
  it('waits for its own projections first, and is empty for a tenant nobody registered whose list cannot be read', async () => {
    const order: string[] = []
    const down = fail<SessionFailure>({ kind: 'unavailable', owner: 'storage', diagnostic: 'down' })
    const inner = {
      directory: {
        list: () => (order.push('list'), Promise.resolve(down)),
        listArchived: () => (order.push('listArchived'), Promise.resolve(down)),
      },
    } as unknown as Port
    const port = tenantLists(inner, standingOf('absent'), async () => void order.push('shown'))
    const directory = port.directory as unknown as Record<'list' | 'listArchived', Call>
    const empty = succeed({ items: [], next: null, completeness: 'complete' as const })
    expect(await directory.list({ tenant })).toEqual(empty)
    expect(await directory.listArchived({ tenant })).toEqual(empty)
    expect(order).toEqual(['shown', 'list', 'shown', 'listArchived'])
  })
})
