import { describe, expect, it } from 'vitest'
import type { Principal } from '@omne-harness/access-cordis-contract'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  sessionScopes,
  type SessionScopesDeps,
} from '../../../src/rows/session-access/scope-places.ts'

const tenantOf = (account: string): TenantId => {
  const parsed = tenantCodec.parse(
    JSON.stringify({ organization: 'org_0123456789abcdefghjkmnpqrs', account }),
  )
  if (!parsed.ok) throw new Error('tenant fixture did not parse')
  return parsed.value
}
const tenant = tenantOf('acc_0123456789abcdefghjkmnpqrs')
const OTHER = tenantOf('acc_1123456789abcdefghjkmnpqrs')
const PRINCIPAL = { kind: 'login' } as unknown as Principal

const scopesOver = (readWork: SessionScopesDeps['readWork']) =>
  sessionScopes({ readWork, owners: () => undefined, place: () => undefined })

describe('the scope a session opens tabs in', () => {
  it('takes the scope of the latest context scope, ending when it is missing or ended', async () => {
    const reply = (value: unknown) => scopesOver(async () => value as never)
    const asked: unknown[] = []
    const live = scopesOver(async access => {
      asked.push(access)
      return {
        ok: {
          contextScopes: [
            { scope: 'first', ended: 'x' },
            { scope: 'old', ended: 'x' },
            { scope: 'now', ended: null },
          ],
        },
      }
    })
    expect(await live.scopeOf(PRINCIPAL, tenant, 's-1')).toEqual({ kind: 'scope', scope: 'now' })
    expect(asked).toEqual([{ principal: PRINCIPAL, tenant, session: 's-1' }])
    expect(
      await reply({
        ok: {
          contextScopes: [
            { scope: 'old', ended: null },
            { scope: 'now', ended: 'at' },
          ],
        },
      }).scopeOf(PRINCIPAL, tenant, 's-1'),
    ).toEqual({ kind: 'ended' })
    expect(await reply({ ok: {} }).scopeOf(PRINCIPAL, tenant, 's-1')).toEqual({ kind: 'ended' })
    expect(await reply({ failure: { kind: 'denied' } }).scopeOf(PRINCIPAL, tenant, 's-1')).toEqual({
      kind: 'denied',
    })
    expect(
      await reply({ failure: { kind: 'unavailable' } }).scopeOf(PRINCIPAL, tenant, 's-1'),
    ).toEqual({ kind: 'unavailable' })
    expect(
      await reply({ failure: { kind: 'quarantined' } }).scopeOf(PRINCIPAL, tenant, 's-1'),
    ).toEqual({ kind: 'unavailable' })
    expect(await reply(undefined).scopeOf(PRINCIPAL, tenant, 's-1')).toEqual({
      kind: 'unavailable',
    })
  })
})

describe('which session opened the tabs of a scope', () => {
  type Relation = { parent: string | null; conversation: string }
  const PLACES: Readonly<Record<string, Relation>> = {
    main: { parent: null, conversation: 'main' },
    child: { parent: 'main', conversation: 'main' },
    grandchild: { parent: 'child', conversation: 'main' },
    stranger: { parent: null, conversation: 'stranger' },
  }
  const world = (work: unknown = { ok: { contextScopes: [] } }) => {
    const looked: string[] = []
    const scopes = sessionScopes({
      readWork: async () => work as never,
      owners: () => ({
        async lookup({ ref }) {
          if (ref === 'broken') throw new Error('the owners cannot be read')
          if (ref === 'gone') return { kind: 'unbound' }
          const [session = '', whose] = ref.split('/')
          const at = whose === 'theirs' ? OTHER : tenant
          return { kind: 'bound', tenant: at, session: session as never, generation: '1' }
        },
      }),
      place: () => async input => {
        looked.push(input.session)
        const at = PLACES[input.session]
        return at === undefined
          ? { refused: 'basis-unavailable' }
          : { ok: { ...at, earlier: null, title: `the ${input.session}` } as never }
      },
    })
    const placesOf = async (session: string, ...asked: string[]) => {
      const placed = await scopes.placesOf(PRINCIPAL, tenant, session, asked)
      return placed.kind === 'placed' ? Object.fromEntries(placed.of) : placed.kind
    }
    return { placesOf, looked }
  }

  it('is the session itself, or one it sent out however far down, and else another', async () => {
    const { placesOf } = world()
    const all = ['main/1', 'main/2', 'child/1', 'grandchild/1', 'stranger/1']
    expect(await placesOf('main', ...all)).toEqual({
      'main/1': { session: 'main' },
      'main/2': { session: 'main' },
      'child/1': { session: 'child', title: 'the child' },
      'grandchild/1': { session: 'grandchild', title: 'the grandchild' },
      'stranger/1': 'elsewhere',
    })
    expect(await placesOf('child', 'main/1', 'child/1', 'grandchild/1')).toEqual({
      'main/1': 'elsewhere',
      'child/1': { session: 'child' },
      'grandchild/1': { session: 'grandchild', title: 'the grandchild' },
    })
  })

  it('is not known where nobody can say, and never one of another tenant', async () => {
    const { placesOf } = world()
    expect(await placesOf('main', 'gone', 'broken', 'child/theirs', 'nobody/1')).toEqual({
      gone: 'unknown',
      broken: 'unknown',
      'child/theirs': 'unknown',
      'nobody/1': 'unknown',
    })
  })

  it('looks a session up once however many scopes it had, and itself never', async () => {
    const { placesOf, looked } = world()
    await placesOf('main', 'child/1', 'child/2', 'main/1', 'child/3')
    expect(looked).toEqual(['child'])
  })

  it('is refused for a session that is not of the tenant or cannot be read', async () => {
    expect(await world({ failure: { kind: 'denied' } }).placesOf('main', 'main/1')).toBe('denied')
    expect(
      await world(null)
        .placesOf('main', 'main/1')
        .catch(() => 'threw'),
    ).toBe('threw')
    expect(await world({ failure: { kind: 'quarantined' } }).placesOf('main', 'main/1')).toBe(
      'unavailable',
    )
  })
})
