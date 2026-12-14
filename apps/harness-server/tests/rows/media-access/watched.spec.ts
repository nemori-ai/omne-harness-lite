// What a client watches of the preparation of a medium: it reads again after a change of this process, and after a
// commit another process made in the tenant.
import { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { mediaKey } from '@omne-harness/media-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'
import { localityKey } from '../../../src/locality/index.ts'
import { mediaFaceOf } from '../../../src/rows/media-access/index.ts'
import { fixtureTenant } from '../../entry/support.ts'

const alice = fixtureTenant('a')
const text = tenantCodec.encode(alice)
if (!text.ok) throw new Error('fixture tenant')

const settle = () => new Promise(done => setTimeout(done, 0))

function tree() {
  let state = 'not-started'
  let wakeLocal: (() => void) | undefined
  const elsewhere = new Set<(tenant: string) => void>()
  const ctx = new Context()
  ctx.provide(mediaKey)
  ctx.set(mediaKey, {
    uploads: {},
    custody: {},
    reads: {},
    representations: {
      read: async () => ({ ok: { kind: state } }),
      ensure: async () => ({ ok: { kind: state } }),
      async *watch({ signal }: { signal: AbortSignal }) {
        while (!signal.aborted) {
          await new Promise<void>(resolve => {
            wakeLocal = resolve
            signal.addEventListener('abort', () => resolve())
          })
          yield { kind: state }
        }
      },
    },
  } as never)
  ctx.provide(localityKey)
  ctx.set(localityKey, {
    signal: () => ({
      emit: (tenant: string) => elsewhere.forEach(told => told(tenant)),
      subscribe: (told: (tenant: string) => void) => {
        elsewhere.add(told)
        return () => void elsewhere.delete(told)
      },
      withdraw: () => undefined,
    }),
  } as never)
  return {
    ctx,
    set: (to: string) => void (state = to),
    changedHere: () => wakeLocal?.(),
    committedElsewhere: (tenant: string) => elsewhere.forEach(told => told(tenant)),
    elsewhere,
  }
}

describe('the watch of the preparation of a medium a client opens', () => {
  it('gives what is now, then each change made here or committed in the tenant elsewhere, and stops with its signal', async () => {
    const t = tree()
    const stop = new AbortController()
    const watch = mediaFaceOf(t.ctx)?.representations.watch({
      tenant: alice,
      ref: { key: 'k' } as never,
      signal: stop.signal,
    })
    const seen: unknown[] = []
    const reading = (async () => {
      for await (const each of watch ?? []) seen.push(each)
    })()
    await settle()
    t.set('running')
    t.changedHere()
    await settle()
    t.set('ready')
    t.committedElsewhere('another tenant')
    await settle()
    t.committedElsewhere(text.value as string)
    await settle()
    stop.abort()
    await reading
    expect(seen).toEqual([{ kind: 'not-started' }, { kind: 'running' }, { kind: 'ready' }])
    expect(t.elsewhere.size).toBe(0)
  })
})
