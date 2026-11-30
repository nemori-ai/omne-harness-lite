import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import type { ByteStore } from '@omne-harness/media-contract'
import { succeed } from '@omne-harness/operation-result'
import type { RequestJournal } from '@omne-harness/session-access'
import type { StorageSyncResult } from '@omne-harness/sql-contract'
import { StorageSyncService } from '@omne-harness/sql-contract/cordis'
import { OutboundRefused, outboundGateOf, scopeOfTenant } from '../src/outbound-gate.ts'
import { afterGate, type Runner } from '../src/rows/goal-session/rerun.ts'
import { removingOnDisk } from '../src/rows/media-storage-local/index.ts'
import { leavingOnDisk } from '../src/rows/session-access/index.ts'
import { deriveTransactionDomain } from '../src/rows/session-storage/directory.ts'
import { indexingOnDisk } from '../src/rows/session-history-index/index.ts'
import { webPort } from '../src/rows/tool-bindings/web-port.ts'
import { fixtureTenant } from './entry/support.ts'

type Gate = Readonly<{ pass: () => Promise<void>; open(): void; refuse(): void; asked(): number }>

function gate(): Gate {
  const waiting: { resolve(): void; reject(error: Error): void }[] = []
  let asked = 0
  return {
    pass: () => {
      asked += 1
      return new Promise<void>((resolve, reject) => waiting.push({ resolve, reject }))
    },
    open: () => waiting.shift()?.resolve(),
    refuse: () => waiting.shift()?.reject(new Error('not on disk')),
    asked: () => asked,
  }
}

const turn = (): Promise<void> => new Promise(resolve => setImmediate(resolve))

describe('the gate a row builds from the storage sync service', () => {
  async function withSync(answer: StorageSyncResult) {
    const root = new Context()
    const asked: unknown[] = []
    class Sync extends StorageSyncService {
      readonly sync: StorageSyncService['sync'] = input => {
        asked.push(input)
        return Promise.resolve(answer)
      }
    }
    await root.plugin({ name: 'sync', apply: (ctx: Context) => void new Sync(ctx) })
    return { pass: outboundGateOf(root), asked }
  }

  it('resolves when the storage answers synced, and hands on the scope it was given', async () => {
    const { pass, asked } = await withSync({ kind: 'synced' })
    await pass({ tenant: 't' })
    await pass()
    expect(asked).toEqual([{ tenant: 't' }, undefined])
  })

  it('rejects when the storage answers unknown', async () => {
    const { pass } = await withSync({ kind: 'unknown', diagnostic: 'sync_failed' })
    await expect(pass()).rejects.toBeInstanceOf(OutboundRefused)
  })

  it('names the tenant of an effect by the text the tenant directory puts in a storage scope', () => {
    const { tenant } = scopeOfTenant(fixtureTenant('a'))
    expect(deriveTransactionDomain(tenant ?? '')).toMatch(/^tenant\//)
  })
})

describe('what is written outside storage on the strength of a commit waits for the gate', () => {
  it('the request queue writes left only after the gate, and enqueued without it', async () => {
    const written: string[] = []
    const journal: RequestJournal = {
      pending: [],
      close: () => Promise.resolve(),
      append: record => {
        written.push(record.kind)
        return Promise.resolve(true)
      },
    }
    const held = gate()
    const gated = leavingOnDisk(journal, held.pass)
    expect(await gated.append({ kind: 'enqueued' } as never)).toBe(true)
    expect(held.asked()).toBe(0)
    const left = gated.append({ kind: 'left', tenant: 't', session: 's', acceptId: 'a' })
    await turn()
    expect(written).toEqual(['enqueued'])
    held.open()
    expect(await left).toBe(true)
    expect(written).toEqual(['enqueued', 'left'])
    const refused = gated.append({ kind: 'left', tenant: 't', session: 's', acceptId: 'b' })
    await turn()
    held.refuse()
    expect(await refused).toBe(false)
    expect(written).toEqual(['enqueued', 'left'])
  })

  it('the media byte store removes and aborts only after the gate', async () => {
    const done: string[] = []
    const store = {
      remove: (key: string) => (done.push(`remove ${key}`), Promise.resolve(succeed(null))),
      abort: (write: string) => (done.push(`abort ${write}`), Promise.resolve(succeed(null))),
    } as unknown as ByteStore
    const held = gate()
    const gated = removingOnDisk(store, held.pass)
    const removed = gated.remove('k')
    await turn()
    expect(done).toEqual([])
    held.open()
    expect(await removed).toEqual(succeed(null))
    const aborted = gated.abort('w')
    await turn()
    held.refuse()
    expect(await aborted).toEqual({
      failure: { kind: 'unavailable', diagnostic: 'storage-not-on-disk' },
    })
    expect(done).toEqual(['remove k'])
  })

  it('the history index appends only after the gate, with the tenant of what it takes in', async () => {
    const appended: unknown[] = []
    const asked: unknown[] = []
    let refuse = false
    const index = {
      append: (input: unknown) => (appended.push(input), Promise.resolve(succeed(null))),
    } as never
    const gated = indexingOnDisk(index, scope => {
      asked.push(scope)
      return refuse ? Promise.reject(new Error('not on disk')) : Promise.resolve()
    })
    const input = { tenant: fixtureTenant('a') } as never
    expect(await gated.append(input)).toEqual(succeed(null))
    expect(asked).toEqual([scopeOfTenant(fixtureTenant('a'))])
    refuse = true
    expect(await gated.append(input)).toEqual({ failure: 'unavailable' })
    expect(appended).toHaveLength(1)
  })
})

describe('an effect a row starts itself waits for the gate', () => {
  it('a goal command runs only after the gate, and does not run when it refuses', async () => {
    const ran: string[] = []
    const runner: Runner = command => (ran.push(command), Promise.resolve({ exit: 0, tail: '' }))
    const held = gate()
    const gated = afterGate(runner, held.pass)
    const first = gated('true', { cwd: '/', timeoutMs: 1 })
    await turn()
    expect(ran).toEqual([])
    held.open()
    expect(await first).toEqual({ exit: 0, tail: '' })
    const second = gated('false', { cwd: '/', timeoutMs: 1 })
    await turn()
    held.refuse()
    expect((await second).exit).toBeNull()
    expect(ran).toEqual(['true'])
  })

  it('the web port of plugins sends nothing when the gate refuses', async () => {
    const port = webPort({} as never, () => Promise.reject(new Error('not on disk')))({} as never)
    const refused = { outcome: 'unavailable', reason: 'storage-not-on-disk' }
    expect(await port.fetch?.({ url: 'http://127.0.0.1:9/' })).toEqual(refused)
    expect(await port['fetch-bytes']?.({ url: 'http://127.0.0.1:9/' })).toEqual(refused)
  })
})
