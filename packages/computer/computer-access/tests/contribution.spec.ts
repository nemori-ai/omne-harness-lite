import { describe, expect, it } from 'vitest'
import type { Principal } from '@omne-harness/access-cordis-contract'
import {
  LIST_CHANGE_LIMIT,
  LIST_CHANGES_TITLE,
  type Answer,
  type KeepOutView,
} from '@omne-harness/computer-contract'
import { KEEP_OUT_SETTING } from '@omne-harness/computer-protocol'
import { createComputerContribution, type DesktopPeople } from '@omne-harness/computer-access'

const VIEW: KeepOutView = {
  apps: [{ key: 'k', name: 'Notes', running: true }],
  given: [
    { key: 'opens:web-addresses', kind: 'web-addresses', name: null },
    { key: 'k', kind: 'app', name: 'Notes' },
  ],
  denied: [
    { key: 'k', name: 'Notes', site: null },
    { key: 's', name: 'Surf', site: 'https://a.example' },
  ],
  lookOnly: [{ key: 'b', name: 'Bank' }],
}
const away = (because: string) =>
  ({ kind: 'refused', refusal: { why: 'away', because } }) as Answer<KeepOutView>

type Login = 'acting' | 'denied' | 'basis-unavailable' | 'throws'
async function read(
  keepOut: (() => Promise<Answer<KeepOutView> | undefined>) | undefined,
  login: Login = 'acting',
): Promise<unknown> {
  const { operations } = createComputerContribution({
    principals: {
      async actingFor() {
        if (login === 'throws') throw new Error('identity is down')
        return login === 'acting' ? { ok: {} as Principal } : { refused: login }
      },
    },
    people: () => {
      if (keepOut === undefined) return undefined
      const asked: DesktopPeople['keepOut'] = async () => {
        const answer = await keepOut()
        return answer === undefined ? { kind: 'unavailable' } : { kind: 'answered', answer }
      }
      return { keepOut: asked } as unknown as DesktopPeople
    },
    sessions: () => undefined,
    cards: () => undefined,
  })
  return operations['read-keep-out']({ principal: {} } as never, { tenant: 'mine' } as never)
}

describe('read-keep-out', () => {
  it('gives what the holder tells, and leaves out what it cannot say', async () => {
    expect(await read(async () => ({ kind: 'given', value: VIEW }))).toEqual({
      outcome: 'succeeded',
      body: {
        apps: VIEW.apps,
        lookOnly: VIEW.lookOnly,
        given: [
          { key: 'opens:web-addresses', kind: 'web-addresses' },
          { key: 'k', kind: 'app', name: 'Notes' },
        ],
        denied: [
          { key: 'k', name: 'Notes' },
          { key: 's', name: 'Surf', site: 'https://a.example' },
        ],
      },
    })
  })

  it('says why the desktop cannot be asked', async () => {
    for (const reason of ['locked', 'another-tenant', 'list-unread'])
      expect(await read(async () => away(reason))).toEqual({
        outcome: 'conflict',
        body: { reason },
      })
  })

  it.each<[string, Parameters<typeof read>[0], Login, string]>([
    ['nobody holds a desktop here', undefined, 'acting', 'basis-unavailable'],
    ['the holder does not answer', async () => undefined, 'acting', 'basis-unavailable'],
    [
      'the holder refuses for a reason that is not the desktop',
      async () => ({ kind: 'refused', refusal: { why: 'closed' } }),
      'acting',
      'basis-unavailable',
    ],
    ['asking throws', () => Promise.reject(new Error('gone')), 'acting', 'basis-unavailable'],
    ['the login may not act for the tenant', undefined, 'denied', 'denied'],
    ['the identity cannot tell', undefined, 'basis-unavailable', 'basis-unavailable'],
    ['the identity throws', undefined, 'throws', 'basis-unavailable'],
  ])('answers without a word more when %s', async (_name, keepOut, login, outcome) => {
    expect(await read(keepOut, login)).toEqual({ outcome })
  })

  it('asks no desktop for a login that may not act for the tenant', async () => {
    let asked = 0
    await read(async () => {
      asked += 1
      return undefined
    }, 'denied')
    expect(asked).toBe(0)
  })
})

it('the protocol marks the setting as the group itself does', () => {
  expect(KEEP_OUT_SETTING).toEqual({ title: LIST_CHANGES_TITLE, limit: LIST_CHANGE_LIMIT })
})
