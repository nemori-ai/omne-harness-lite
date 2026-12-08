// What one process that holds units asks another by its holder name, on the port each answers reads of its units on.
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SqlStorage } from '@omne-harness/sql-contract'
import { leaseKeyOf } from '../src/leases.ts'
import { unitPeers } from '../src/peers.ts'
import { serveStorage } from '../src/service.ts'
import { makeWorkspace, type Workspace } from './support.ts'

let workspace: Workspace
let closing: (() => Promise<void> | void)[]
let asked: string[]

beforeEach(async () => {
  workspace = await makeWorkspace()
  closing = []
  asked = []
})

afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close()
  await workspace.remove()
})

const NO_STORAGE = {} as SqlStorage
const port = () => ({ prefix: join(workspace.root, 'u-'), suffix: '.sock' })

/** One holder: what it asks others with, and (when it is up) the port others reach it on. */
async function holder(name: string, up = true) {
  const made = unitPeers(
    port(),
    name,
    key => {
      asked.push(key)
      return Promise.resolve(key.endsWith('one') ? { owner: 'w9', live: true } : null)
    },
    { holders: () => Promise.resolve([]), holding: () => undefined },
  )
  closing.push(() => made.close())
  if (!up) return { ...made, down: async () => undefined }
  const served = await serveStorage({
    socket: `${port().prefix}${name}${port().suffix}`,
    storage: NO_STORAGE,
    asks: made.asks,
    unlink: path => rmSync(path, { force: true }),
  })
  let closed = false
  const down = async (): Promise<void> => {
    if (closed) return
    closed = true
    await served.close()
  }
  closing.push(down)
  return { ...made, down }
}

describe('a question to the process that holds units under a name', () => {
  it('is answered by what that process answers the topic with, and arrives as it was sent', async () => {
    const one = await holder('w1')
    const two = await holder('w2')
    const asked: unknown[] = []
    two.peers.answer('greet', async asking => {
      asked.push(asking)
      return { hello: (asking as { name: string }).name }
    })
    expect(await one.peers.ask('w2', 'greet', { name: 'one', at: [1, null] })).toEqual({
      kind: 'answered',
      answer: { hello: 'one' },
    })
    expect(asked).toEqual([{ name: 'one', at: [1, null] }])
    expect([one.peers.self, two.peers.self]).toEqual(['w1', 'w2'])
  })

  it('fails, and says so, when that process answers no such topic or its answerer throws', async () => {
    const one = await holder('w1')
    const two = await holder('w2')
    expect(await one.peers.ask('w2', 'greet', {})).toEqual({
      kind: 'failed',
      diagnostic: 'storage_service_serves_no_such_ask',
    })
    two.peers.answer('greet', async () => {
      throw new Error('not today')
    })
    expect(await one.peers.ask('w2', 'greet', {})).toEqual({
      kind: 'failed',
      diagnostic: 'not today',
    })
  })

  it('is not known to have arrived when that process is not there, and reaches it once it is', async () => {
    const one = await holder('w1')
    expect(await one.peers.ask('w2', 'greet', {})).toEqual({
      kind: 'unknown',
      diagnostic: 'unit_holder_unreachable',
    })
    const two = await holder('w2')
    two.peers.answer('greet', async () => 'here')
    expect(await one.peers.ask('w2', 'greet', {})).toEqual({ kind: 'answered', answer: 'here' })
  })

  it('is not known to have been answered when that process goes away while it answers', async () => {
    const one = await holder('w1')
    const two = await holder('w2')
    let reached = (): void => undefined
    const arrived = new Promise<void>(resolve => (reached = resolve))
    two.peers.answer('greet', () => {
      reached()
      return new Promise(() => undefined)
    })
    const asking = one.peers.ask('w2', 'greet', {})
    await arrived
    await two.down()
    expect(await asking).toEqual({ kind: 'unknown', diagnostic: 'storage_service_gone' })
  })

  it('is answered by the process itself when it asks under its own name, with the same plain copy and no port', async () => {
    const alone = await holder('w1', false)
    const given = { at: new Date(0), list: [1] }
    const asked: unknown[] = []
    alone.peers.answer('echo', async asking => {
      asked.push(asking)
      return asking
    })
    expect(await alone.peers.ask('w1', 'echo', given)).toEqual({
      kind: 'answered',
      answer: { at: '1970-01-01T00:00:00.000Z', list: [1] },
    })
    expect(asked).toEqual([{ at: '1970-01-01T00:00:00.000Z', list: [1] }])
    expect(await alone.peers.ask('w1', 'other', {})).toEqual({
      kind: 'failed',
      diagnostic: 'storage_service_serves_no_such_ask',
    })
  })

  it('asks who holds a unit by the key the storage service keeps its lease under', async () => {
    const one = await holder('w1', false)
    const scope = { kind: 'tenant', tenant: 'tenant-a' } as const
    expect(await one.peers.holderOf({ scope, transactionDomain: 'session/tenant-a/one' })).toEqual({
      owner: 'w9',
      live: true,
    })
    expect(
      await one.peers.holderOf({ scope, transactionDomain: 'session/tenant-a/two' }),
    ).toBeNull()
    expect(asked).toEqual([
      leaseKeyOf(scope, 'session/tenant-a/one'),
      leaseKeyOf(scope, 'session/tenant-a/two'),
    ])
  })

  it('has one answerer a topic: a second is refused, and the topic is free again once the first was taken away', async () => {
    const one = await holder('w1')
    const two = await holder('w2')
    const first = two.peers.answer('greet', async () => 'first')
    expect(() => two.peers.answer('greet', async () => 'second')).toThrow(
      'the topic greet is answered already',
    )
    first()
    first()
    expect(await one.peers.ask('w2', 'greet', {})).toMatchObject({ kind: 'failed' })
    const second = two.peers.answer('greet', async () => 'second')
    first()
    expect(await one.peers.ask('w2', 'greet', {})).toEqual({ kind: 'answered', answer: 'second' })
    second()
  })
})

describe('the names that held a unit before this process', () => {
  const UNIT = {
    scope: { kind: 'tenant', tenant: 't1' },
    transactionDomain: 'session/t1/one',
  } as const
  const KEY = leaseKeyOf(UNIT.scope, UNIT.transactionDomain)

  function held(script: { epoch: number | undefined; names: readonly string[] | undefined }) {
    const read: string[] = []
    const made = unitPeers(port(), 'w2', () => Promise.resolve(null), {
      holders: key => {
        read.push(key)
        return Promise.resolve(script.names)
      },
      holding: key => (key === KEY ? script.epoch : undefined),
    })
    closing.push(() => made.close())
    return { peers: made.peers, read }
  }

  it('are read from the service once for the epoch it holds the unit at, without its own name, and again at another epoch', async () => {
    const script = {
      epoch: 3 as number | undefined,
      names: ['w1', 'w2', 'w3'] as readonly string[],
    }
    const { peers, read } = held(script)
    expect(await peers.heldBefore(UNIT)).toEqual(['w1', 'w3'])
    script.names = ['w1', 'w2', 'w3', 'w4']
    expect(await peers.heldBefore(UNIT)).toEqual(['w1', 'w3'])
    expect(read).toEqual([KEY])
    script.epoch = 5
    expect(await peers.heldBefore(UNIT)).toEqual(['w1', 'w3', 'w4'])
    expect(read).toEqual([KEY, KEY])
  })

  it('are read every time while this process does not hold the unit, and are none for a unit only it held', async () => {
    const script = { epoch: undefined as number | undefined, names: ['w2'] as readonly string[] }
    const { peers, read } = held(script)
    expect(await peers.heldBefore(UNIT)).toEqual([])
    expect(await peers.heldBefore(UNIT)).toEqual([])
    expect(read).toEqual([KEY, KEY])
  })

  it('cannot be told when the service cannot be asked, and that is asked again the next time', async () => {
    const script = {
      epoch: 3 as number | undefined,
      names: undefined as readonly string[] | undefined,
    }
    const { peers, read } = held(script)
    expect(await peers.heldBefore(UNIT)).toBeUndefined()
    script.names = ['w1']
    expect(await peers.heldBefore(UNIT)).toEqual(['w1'])
    expect(read).toEqual([KEY, KEY])
  })
})
