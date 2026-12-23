import { describe, expect, it } from 'vitest'
import type {
  CombinationRegistrationV2,
  RegisterResultV2,
  SqlStorage,
} from '@omne-harness/sql-contract'
import { UNIT_HELD_ELSEWHERE } from '@omne-harness/sqlite-provider'
import { createOwnerDomains } from '../../../src/rows/session-storage/owner-domains.ts'

const TENANT = 'org_a/acc_a'

function domains(answers: readonly ((input: CombinationRegistrationV2) => RegisterResultV2)[]) {
  const asked: string[] = []
  const storage = {
    registerCombination: (input: CombinationRegistrationV2) => {
      const answer = answers[Math.min(asked.length, answers.length - 1)]
      asked.push(input.transactionDomain)
      return Promise.resolve((answer as (typeof answers)[number])(input))
    },
  } as unknown as SqlStorage
  const owners = createOwnerDomains({ storage, combinationVersion: 'v1', isOpen: () => true })
  return { owners, asked }
}

const registered = (registration: CombinationRegistrationV2): RegisterResultV2 => ({
  kind: 'registered',
  registration,
})
const unknown =
  (diagnostic: string) =>
  ({
    scope,
    transactionDomain,
    combinationVersion,
  }: CombinationRegistrationV2): RegisterResultV2 => ({
    kind: 'unknown',
    key: { scope, transactionDomain, combinationVersion },
    diagnostic,
  })

describe('where the facts of one owner live', () => {
  it('registers the domain of a session once and remembers it', async () => {
    const { owners, asked } = domains([registered])
    const first = await owners.session({ tenant: TENANT, session: 's1' })
    expect(first).toEqual({
      kind: 'ready',
      domain: {
        scope: { kind: 'tenant', tenant: TENANT },
        transactionDomain: `session/${TENANT}/s1`,
      },
    })
    await owners.session({ tenant: TENANT, session: 's1' })
    expect(asked).toEqual([`session/${TENANT}/s1`])
  })

  it('names the domain of a session another process holds without registering it, and asks again next time', async () => {
    const { owners, asked } = domains([unknown(UNIT_HELD_ELSEWHERE), registered])
    const held = await owners.session({ tenant: TENANT, session: 's1' })
    expect(held).toEqual({
      kind: 'ready',
      domain: {
        scope: { kind: 'tenant', tenant: TENANT },
        transactionDomain: `session/${TENANT}/s1`,
      },
    })
    expect(asked).toHaveLength(1)
    await owners.session({ tenant: TENANT, session: 's1' })
    await owners.session({ tenant: TENANT, session: 's1' })
    expect(asked).toHaveLength(2)
  })

  it('asks again while the outcome of a registration is unknown, then says the domain is unavailable, and why', async () => {
    const { owners, asked } = domains([unknown('storage_service_gone')])
    expect(await owners.session({ tenant: TENANT, session: 's1' })).toEqual({
      kind: 'unavailable',
      diagnostic: 'registration outcome unknown (storage_service_gone)',
    })
    expect(asked).toHaveLength(3)
  })

  function standingAs(standing: 'held' | 'absent' | 'unknown', isOpen = true) {
    const asked: string[] = []
    const storage = {
      registerCombination: (input: CombinationRegistrationV2) => {
        asked.push(input.transactionDomain)
        return Promise.resolve(registered(input))
      },
    } as unknown as SqlStorage
    const owners = createOwnerDomains({
      storage,
      combinationVersion: 'v1',
      isOpen: () => isOpen,
      standing: () => Promise.resolve(standing),
    })
    return { owners, asked }
  }

  it('answers a session of a tenant the directory does not list as unregistered, and registers nothing', async () => {
    const { owners, asked } = standingAs('absent')
    expect(await owners.session({ tenant: TENANT, session: 's-1' })).toEqual({
      kind: 'unregistered',
    })
    expect(asked).toEqual([])
  })

  it('answers unavailable while the directory cannot be read, and registers nothing', async () => {
    const { owners, asked } = standingAs('unknown')
    expect(await owners.session({ tenant: TENANT, session: 's-1' })).toEqual({
      kind: 'unavailable',
      diagnostic: 'the tenant directory cannot be read',
    })
    expect(asked).toEqual([])
  })

  it('registers the domain of a session of a tenant the directory lists, and of none without a name', async () => {
    const { owners, asked } = standingAs('held')
    expect((await owners.session({ tenant: TENANT, session: 's-1' })).kind).toBe('ready')
    expect(asked).toHaveLength(1)
    expect(await owners.session({ tenant: TENANT, session: '' })).toEqual({
      kind: 'unavailable',
      diagnostic: 'a session domain needs an owner',
    })
    expect(asked).toHaveLength(1)
  })

  it('registers nothing once it is stopping, and asks again for what could not be registered', async () => {
    const stopping = standingAs('held', false)
    expect(await stopping.owners.session({ tenant: TENANT, session: 's-1' })).toEqual({
      kind: 'unavailable',
      diagnostic: 'owner domains are stopping',
    })
    expect(stopping.asked).toEqual([])
    const { owners, asked } = domains([
      () =>
        ({
          kind: 'rejected_before_accept',
          reason: 'manifest_mismatch',
          diagnostic: null,
        }) as RegisterResultV2,
      registered,
    ])
    expect(await owners.session({ tenant: TENANT, session: 's-1' })).toEqual({
      kind: 'unavailable',
      diagnostic: 'registration rejected: manifest_mismatch',
    })
    await new Promise(resolve => setImmediate(resolve))
    expect((await owners.session({ tenant: TENANT, session: 's-1' })).kind).toBe('ready')
    expect(asked).toHaveLength(2)
  })
})
