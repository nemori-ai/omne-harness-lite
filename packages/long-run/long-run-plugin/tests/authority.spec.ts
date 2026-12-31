import { describe, expect, it } from 'vitest'
import { createLongRunAuthority } from '../src/authority.ts'
import type { WhoAsks } from '../src/host.ts'

const tenant = JSON.stringify({
  organization: `org_${'a'.repeat(26)}`,
  account: `acc_${'1'.repeat(26)}`,
})
const ACTIONS = ['open', 'view', 'write', 'end'] as const
const decided = (who: WhoAsks | Error) => {
  const authority = createLongRunAuthority(async () => {
    if (who instanceof Error) throw who
    return who
  })
  return Promise.all(
    ACTIONS.map(action => authority.decide({ tenant, subject: 'x' }, 's1', action)),
  )
}
const all = (answer: string) => ACTIONS.map(() => answer)

describe('who does what to the book of a conversation', () => {
  it('the work of that session does everything', async () => {
    expect(await decided({ kind: 'session', session: 's1' })).toEqual(all('permitted'))
  })
  it('the work of another session does nothing', async () => {
    expect(await decided({ kind: 'session', session: 's2' })).toEqual(all('denied'))
  })
  it('a person opens it and reads it, and the rest they say in the conversation', async () => {
    expect(await decided({ kind: 'person' })).toEqual([
      'permitted',
      'permitted',
      'denied',
      'denied',
    ])
  })
  it('a system component and nobody have no standing', async () => {
    expect(await decided({ kind: 'system', component: 'goal' })).toEqual(all('denied'))
    expect(await decided({ kind: 'nobody' })).toEqual(all('denied'))
  })
  it('who asks cannot be told now: neither yes nor no', async () => {
    expect(await decided({ kind: 'unavailable' })).toEqual(all('unavailable'))
    expect(await decided(new Error('down'))).toEqual(all('unavailable'))
  })
  it('text that is no tenant is refused before anybody is asked', async () => {
    const authority = createLongRunAuthority(async () => ({ kind: 'person' }))
    expect(await authority.decide({ tenant: '', subject: 'x' }, 's1', 'view')).toBe('denied')
  })
})
