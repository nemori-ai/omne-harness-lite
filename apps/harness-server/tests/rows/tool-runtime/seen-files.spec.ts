import { describe, expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import type { TouchedFile, WorkSnapshot } from '@omne-harness/session-contract'
import { toolRuntimeConfigSchema } from '../../../src/rows/tool-runtime/config.ts'
import { seenBySession } from '../../../src/rows/tool-runtime/seen-files.ts'
import { fixtureTenant } from '../../entry/support.ts'

const tenant = fixtureTenant('a')
const principal = {
  kind: 'acting-for-tenant',
  tenant,
  actor: { kind: 'system', component: 'sessionWorkPrincipals' },
  work: { owner: 'session', work: 'session-1' },
}
const OLD = `sha256:${'a'.repeat(64)}` as const
const NOW = `sha256:${'b'.repeat(64)}` as const

const seen = (version: string | null, over: Partial<TouchedFile> = {}): TouchedFile =>
  ({
    kind: 'seen',
    workspace: 'wsp_1',
    instance: 'wsi_1',
    path: 'src/cart.ts',
    atMs: 1,
    version,
    stamp: null,
    ...over,
  }) as TouchedFile

type Read = Parameters<typeof seenBySession>[0]['readWork']

/** A session whose state holds the one list, and once it has caught up the other. */
function session(before: readonly TouchedFile[], after = before) {
  const asked: Parameters<Read>[0][] = []
  let files = before
  let caughtUp = 0
  const lastSeen = seenBySession({
    async readWork(access) {
      asked.push(access)
      return succeed({ touchedFiles: files } as unknown as WorkSnapshot)
    },
    async catchUp() {
      caughtUp += 1
      files = after
    },
  })
  const ask = (over: object = {}) =>
    lastSeen({
      principal,
      tenant,
      call: 'call-1' as never,
      workspace: 'wsp_1',
      instance: 'wsi_1',
      path: 'src/cart.ts',
      now: NOW,
      ...over,
    })
  return { ask, asked, caughtUp: () => caughtUp }
}

describe('what the session a call works for last saw of a file', () => {
  it('is the version its state holds, read once for that session by its name', async () => {
    const { ask, asked, caughtUp } = session([seen(NOW)])
    expect(await ask()).toBe(NOW)
    expect(asked).toEqual([{ principal, tenant, session: 'session-1' }])
    expect(caughtUp()).toBe(0)
  })

  it('is asked for again once the session took what its calls ended with, when that differs', async () => {
    const late = session([seen(OLD)], [seen(NOW)])
    expect(await late.ask()).toBe(NOW)
    expect(late.caughtUp()).toBe(1)
    expect(await session([], [seen(NOW)]).ask()).toBe(NOW)
    expect(await session([seen(OLD)]).ask()).toBe(OLD)
  })

  it.each<[string, TouchedFile]>([
    ['another instance', seen(NOW, { instance: 'wsi_2' })],
    ['another workspace', seen(NOW, { workspace: 'wsp_2' })],
    ['another path', seen(NOW, { path: 'cart.ts' })],
    ['a file it saw go', { ...seen(null), kind: 'gone', isDirectory: false } as TouchedFile],
    ['one it read only a part of', seen(null)],
  ])('is not known from %s', async (_, file) => {
    expect(await session([file]).ask()).toBeNull()
  })

  it('is not known where the state cannot be read, and for a call that is no session of the tenant', async () => {
    const down = fail({ kind: 'unavailable', owner: 'session', diagnostic: 'down' } as const)
    const reads: Read[] = [async () => down as never, () => undefined]
    for (const readWork of reads) {
      const lastSeen = seenBySession({ readWork, catchUp: async () => undefined })
      const at = { workspace: 'wsp_1', instance: 'wsi_1', path: 'src/cart.ts', now: NOW }
      expect(await lastSeen({ principal, tenant, call: 'c' as never, ...at })).toBeNull()
    }
    const { ask, asked } = session([seen(NOW)])
    expect(await ask({ tenant: fixtureTenant('b') })).toBeNull()
    expect(
      await ask({ principal: { ...principal, work: { owner: 'login', work: 'x' } } }),
    ).toBeNull()
    expect(asked).toEqual([])
  })
})

it('takes how often a change is tried anew, and how much is kept to tell the lines, from the assembly', () => {
  const { seenFiles } = toolRuntimeConfigSchema.shape
  expect(seenFiles.parse(undefined)).toEqual({ attempts: 4, keptBytes: 32 * 1024 * 1024 })
  expect(seenFiles.parse({ attempts: 2 })).toMatchObject({ attempts: 2 })
  expect(seenFiles.safeParse({ attempts: 0 }).success).toBe(false)
})
