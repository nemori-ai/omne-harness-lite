import { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import type { DomainRef, SqlStorage } from '@omne-harness/sql-contract'
import { holdSessionUnit } from '../../../src/rows/session-storage/unit-holds.ts'
import { bindUnitLetGo } from '../../../src/rows/session-storage/unit-let-go.ts'

type Goer = Readonly<{ may(domain: DomainRef): Promise<boolean>; gone(domain: DomainRef): void }>

const TENANT = '{"organization":"org_let_go","account":"acc_let_go"}'

function bound(session: string) {
  let goer: Goer | undefined
  const storage = {
    [Symbol.for('@omne-harness/sqlite-provider/units')]: {
      letGo: (given: Goer) => {
        goer = given
        return () => undefined
      },
    },
  } as unknown as SqlStorage
  const domain: DomainRef = {
    scope: { kind: 'tenant', tenant: TENANT },
    transactionDomain: `session/${session}`,
  }
  const atRest = vi.fn(async () => true as const)
  const told: string[][] = []
  const root = new Context()
  bindUnitLetGo(
    root,
    storage,
    name => (name === domain.transactionDomain ? { tenant: TENANT, session } : undefined),
    units => told.push([...units]),
    atRest,
  )
  if (goer === undefined) throw new Error('no goer was registered')
  return { goer, domain, atRest, told }
}

it('a session unit that work of this process holds is not let go, and is not asked whether it rests', async () => {
  const { goer, domain, atRest } = bound('held-unit')
  const release = holdSessionUnit({ tenant: TENANT, session: 'held-unit' })
  expect(await goer.may(domain)).toBe(false)
  expect(atRest).not.toHaveBeenCalled()
  release()
  expect(await goer.may(domain)).toBe(true)
  expect(atRest).toHaveBeenCalledTimes(1)
})

it('a unit held twice stays until both holds are given back, and giving one back twice counts once', async () => {
  const { goer, domain } = bound('held-twice')
  const first = holdSessionUnit({ tenant: TENANT, session: 'held-twice' })
  const second = holdSessionUnit({ tenant: TENANT, session: 'held-twice' })
  first()
  first()
  expect(await goer.may(domain)).toBe(false)
  second()
  expect(await goer.may(domain)).toBe(true)
})

it('a hold on one session does not keep the unit of another', async () => {
  const { goer, domain, told } = bound('not-held')
  const release = holdSessionUnit({ tenant: TENANT, session: 'another-session' })
  expect(await goer.may(domain)).toBe(true)
  goer.gone(domain)
  expect(told).toEqual([[`${TENANT.toLowerCase()}/not-held`]])
  release()
})
