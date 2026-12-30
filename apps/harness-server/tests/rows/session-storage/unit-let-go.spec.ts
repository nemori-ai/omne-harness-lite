import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { liveLegsKey } from '@omne-harness/live-cordis-contract/cordis'
import type { DomainRef, SqlStorage } from '@omne-harness/sql-contract'
import { bindUnitLetGo, sessionWorkEnded } from '../../../src/rows/session-storage/unit-let-go.ts'
import { unitHanding } from '../../../src/unit-handing.ts'

type Goer = Readonly<{ may(domain: DomainRef): Promise<boolean>; gone(domain: DomainRef): void }>

const TENANT = '{"organization":"org_let_go","account":"acc_let_go"}'
const SESSION = 'ses-let-go'
const DOMAIN: DomainRef = {
  scope: { kind: 'tenant', tenant: TENANT },
  transactionDomain: `session/${SESSION}`,
}
const NAMED = { tenant: TENANT, session: SESSION }

describe('whether the work of a session ended', () => {
  const storage = {} as SqlStorage
  const ended = (atRest: boolean | 'unknown', unsettled: boolean | null) =>
    sessionWorkEnded(
      storage,
      DOMAIN,
      NAMED,
      async () => atRest,
      async () => unsettled,
    )

  it('it ended when its snapshot gives no reason and no execution is left unsettled', async () => {
    expect(await ended(true, false)).toBe(true)
  })

  it('a call in the background keeps it going: its execution is not settled though the snapshot rests', async () => {
    expect(await ended(true, true)).toBe(false)
  })

  it('what cannot be read has not ended', async () => {
    expect(await ended('unknown', false)).toBe(false)
    expect(await ended(true, null)).toBe(false)
  })

  it('a snapshot that gives a reason is not asked about its executions', async () => {
    const unsettled = vi.fn(async () => false)
    expect(await sessionWorkEnded(storage, DOMAIN, NAMED, async () => false, unsettled)).toBe(false)
    expect(unsettled).not.toHaveBeenCalled()
  })

  it('asks both of the session the unit names', async () => {
    const atRest = vi.fn(async () => true as const)
    const unsettled = vi.fn(async () => false)
    await sessionWorkEnded(storage, DOMAIN, NAMED, atRest, unsettled)
    expect(atRest).toHaveBeenCalledWith(storage, DOMAIN, SESSION)
    expect(unsettled).toHaveBeenCalledWith(storage, DOMAIN, TENANT, SESSION)
  })
})

describe('a worker lets a session unit go', () => {
  function bound(ended: boolean, ctx = new Context()) {
    let goer: Goer | undefined
    const storage = {
      [Symbol.for('@omne-harness/sqlite-provider/units')]: {
        letGo: (given: Goer) => {
          goer = given
          return () => undefined
        },
      },
    } as unknown as SqlStorage
    const told: string[][] = []
    const asked: unknown[] = []
    bindUnitLetGo(
      ctx,
      storage,
      name => (name === DOMAIN.transactionDomain ? NAMED : undefined),
      units => told.push([...units]),
      async (_storage, domain, named) => {
        asked.push([domain, named])
        return ended
      },
    )
    if (goer === undefined) throw new Error('no goer was registered')
    return { goer, told, asked }
  }

  it('a unit whose work ended may go, and the daemon is told once it is gone', async () => {
    const { goer, told, asked } = bound(true)
    expect(await goer.may(DOMAIN)).toBe(true)
    expect(asked).toEqual([[DOMAIN, NAMED]])
    goer.gone(DOMAIN)
    expect(told).toEqual([[`${TENANT.toLowerCase()}/${SESSION}`]])
  })

  it('a unit whose work has not ended stays', async () => {
    expect(await bound(false).goer.may(DOMAIN)).toBe(false)
  })

  it('a session at rest stays while a call with it is open here: the call is in this process alone', async () => {
    const ctx = new Context()
    const open = new Set([JSON.stringify([TENANT, SESSION])])
    ctx.provide(liveLegsKey, { holds: (...at: string[]) => open.has(JSON.stringify(at)) } as never)
    const { goer } = bound(true, ctx)
    expect(await goer.may(DOMAIN)).toBe(false)
    open.clear()
    expect(await goer.may(DOMAIN)).toBe(true)
  })

  it('a session on its way to another process leaves with its work open, but not while a call with it is open here', async () => {
    const ctx = new Context()
    let isCalled = true
    ctx.provide(liveLegsKey, { holds: () => isCalled } as never)
    const { goer } = bound(false, ctx)
    const word = { tell: () => undefined, stays: () => undefined, after: () => undefined }
    await unitHanding.made(NAMED, word, async () => ({ ok: true }))
    expect(await goer.may(DOMAIN)).toBe(false)
    isCalled = false
    expect(await goer.may(DOMAIN)).toBe(true)
    unitHanding.stays(NAMED)
    expect(await goer.may(DOMAIN)).toBe(false)
  })

  it('a session this process never looked up stays, and is not asked about', async () => {
    const { goer, asked } = bound(true)
    const other = { ...DOMAIN, transactionDomain: 'session/another' }
    expect(await goer.may(other)).toBe(false)
    expect(asked).toEqual([])
  })
})
