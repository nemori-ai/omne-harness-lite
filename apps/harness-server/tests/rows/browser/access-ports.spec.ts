import { describe, expect, it } from 'vitest'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import {
  noBrowserFrom,
  peopleFrom,
  principalsFrom,
  rememberedFrom,
  sightsFrom,
} from '../../../src/rows/browser/access.ts'

const tenant = (() => {
  const parsed = tenantCodec.parse(
    JSON.stringify({
      organization: 'org_0123456789abcdefghjkmnpqrs',
      account: 'acc_0123456789abcdefghjkmnpqrs',
    }),
  )
  if (!parsed.ok) throw new Error('tenant fixture did not parse')
  return parsed.value as TenantId
})()
const PRINCIPAL = { kind: 'login' } as unknown as Principal
const LOGIN = { kind: 'login' } as unknown as LoginIdentity
const listener = { changed: () => undefined, closed: () => undefined }

describe('the ports the browser-access row hands its plugin', () => {
  it('acts for a tenant only when the login was issued a principal for it', async () => {
    const asked: unknown[] = []
    const principals = principalsFrom(async (login, text) => {
      asked.push([login, text])
      return { outcome: 'issued', principal: PRINCIPAL }
    })
    expect(await principals.actingFor(LOGIN, tenant)).toEqual({ ok: PRINCIPAL })
    const text = tenantCodec.encode(tenant)
    expect(text.ok && asked).toEqual([[LOGIN, text.ok ? text.value : '']])

    const denied = principalsFrom(async () => ({ outcome: 'denied' }))
    expect(await denied.actingFor(LOGIN, tenant)).toEqual({ refused: 'denied' })
    const away = principalsFrom(async () => ({ outcome: 'basis-unavailable' }))
    expect(await away.actingFor(LOGIN, tenant)).toEqual({ refused: 'basis-unavailable' })
    const unminted = { ...tenant, account: 'not minted' } as unknown as TenantId
    const never = principalsFrom(async () => {
      throw new Error('must not be asked for an unencodable tenant')
    })
    expect(await never.actingFor(LOGIN, unminted)).toEqual({ refused: 'denied' })
  })

  it('answers no browser: every reach is absent and the kept login can still be cleared', async () => {
    const cleared: TenantId[] = []
    const people = noBrowserFrom(t => {
      cleared.push(t)
      return { clear: async () => 'cleared' as const }
    })
    for (const ask of [
      people.list(tenant),
      people.take(tenant, 'tab', null),
      people.lock(tenant, 'tab'),
      people.giveBack(tenant, 'tab', 'done'),
    ])
      expect(await ask).toEqual({ kind: 'absent' })
    expect(await people.clearIdentity(tenant)).toEqual({ kind: 'answered', value: 'cleared' })
    expect(cleared).toEqual([tenant])
  })

  it('chooses the people of the host offer: none, the person browser, or nothing while unoffered', () => {
    const none = noBrowserFrom(() => ({ clear: async () => 'cleared' }))
    const made = peopleFrom(
      undefined,
      () => none,
      () => {
        throw new Error('no seat')
      },
    )
    expect(made).toBeUndefined()
    expect(
      peopleFrom(
        'none',
        () => none,
        () => {
          throw new Error('no seat')
        },
      ),
    ).toBe(none)
    const seats: unknown[] = []
    const people = peopleFrom(
      { seat: { id: 'seat' }, changes: { subscribe: () => () => undefined }, limit: 1 } as never,
      () => none,
      seat => {
        seats.push(seat)
        return none
      },
    )
    expect(people).toBe(none)
    expect(seats).toEqual([{ id: 'seat' }])
  })

  it('remembers per tenant through the one it is given', async () => {
    const calls: unknown[] = []
    const remembered = rememberedFrom(
      t => ({
        entries: async () => {
          calls.push(['entries', t])
          return []
        },
        replace: async (site, name, value) => {
          calls.push(['replace', t, site, name, value])
          return 'done'
        },
        remove: async (site, name) => {
          calls.push(['remove', t, site, name])
          return 'not-found'
        },
      }),
      t => ({
        sites: async () => {
          calls.push(['sites', t])
          return 'unavailable'
        },
      }),
    )
    expect(await remembered.list(tenant)).toEqual([])
    expect(await remembered.sites(tenant)).toBe('unavailable')
    expect(await remembered.replace(tenant, 'site', 'name', 'value')).toBe('done')
    expect(await remembered.remove(tenant, 'site', 'name')).toBe('not-found')
    expect(calls).toEqual([
      ['entries', tenant],
      ['sites', tenant],
      ['replace', tenant, 'site', 'name', 'value'],
      ['remove', tenant, 'site', 'name'],
    ])
  })

  it('watches and subscribes at the host offer under the tenant text, and never for none or unoffered', () => {
    const heard: string[] = []
    const watched: unknown[] = []
    let changed = 0
    let closed = 0
    const offer = {
      seat: {},
      limit: 1,
      watch: (...input: unknown[]) => {
        watched.push(input)
        return 'sights'
      },
      changes: {
        subscribe: (tenantText: string, notify: () => void) => {
          heard.push(tenantText)
          return () => {
            notify()
            closed += 1
          }
        },
      },
    }
    const changes = sightsFrom(offer as never)
    const room = { width: 1, height: 1, pixels: 1 }
    const { signal } = new AbortController()
    expect(changes?.watch(tenant, 't1', room, signal)).toBe('sights')
    expect(watched).toEqual([[expect.any(String), 't1', room, signal]])
    const stop = changes?.subscribe(tenant, {
      changed: () => {
        changed += 1
      },
      closed: () => undefined,
    })
    expect(typeof stop).toBe('function')
    stop?.()
    expect(heard).toHaveLength(1)
    expect(changed).toBe(1)
    const text = tenantCodec.encode(tenant)
    expect(heard[0]).toBe(text.ok ? text.value : '')
    expect(sightsFrom(undefined)).toBeUndefined()
    expect(sightsFrom('none')?.subscribe(tenant, listener)()).toBeUndefined()
    expect(sightsFrom('none')?.watch(tenant, 't1', room, signal)).toBeUndefined()
  })
})
