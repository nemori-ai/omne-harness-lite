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

  it('asks once more when the outcome of a registration is unknown, then says the domain is unavailable', async () => {
    const { owners, asked } = domains([unknown('storage_service_gone')])
    expect(await owners.session({ tenant: TENANT, session: 's1' })).toEqual({
      kind: 'unavailable',
      diagnostic: 'registration outcome unknown after one retry',
    })
    expect(asked).toHaveLength(2)
  })
})
