import { describe, expect, it } from 'vitest'
import { createDrbServices } from '@omne-harness/drb'
import { createMemoryStore, directoryKind, fakePorts, kindsOf } from '@omne-harness/drb/testing'
import type {
  DrbId,
  DrbServices,
  Instant,
  TenantId as DrbTenantId,
} from '@omne-harness/drb-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  unsettledContribution,
  unsettledItems,
} from '../../../src/rows/drb-notification/standing.ts'
import { PERSON } from './world.ts'

const TEXT = JSON.stringify({
  organization: `org_${'a'.repeat(26)}`,
  account: `acc_${'1'.repeat(26)}`,
})
const ASKER = { tenant: TEXT as DrbTenantId, principal: 'ana' }
const legal = tenantCodec.parse(TEXT)

/** DRB in memory with one kind that does not finish a settle until it is let. */
function drbWorld() {
  const state = { stuck: true }
  const store = createMemoryStore()
  let minute = 0
  let minted = 0
  const services = createDrbServices({
    store,
    kinds: kindsOf({
      workspace: directoryKind(),
      mail: {
        ...directoryKind(),
        settle: async () =>
          state.stuck
            ? ({ state: 'basis-unavailable', reason: 'busy' } as const)
            : ({ state: 'done' } as const),
      },
    }),
    ports: fakePorts().ports,
    clock: {
      now: () => `2026-12-01T09:${String((minute += 1)).padStart(2, '0')}:00.000Z` as Instant,
    },
    mint: () => `drb_${String((minted += 1)).padStart(8, '0')}` as DrbId,
    kindTimeoutMs: 500,
  })
  return { state, store, services }
}

async function releasedWith(services: DrbServices, title: string, roles: readonly string[]) {
  const made = await services.manage.create(ASKER, PERSON, {
    title,
    purpose: '',
    scope: '',
    members: roles.map((name, at) => ({
      ref: { kind: 'mail', identity: `box-${String(at)}` },
      role: { name, purpose: name },
    })),
    request: title,
  })
  if (made.kind !== 'done') throw new Error(JSON.stringify(made))
  const id = made.value.drb.id
  const impact = await services.close.impact(ASKER, id, 'release')
  if (impact.kind !== 'done') throw new Error(JSON.stringify(impact))
  await services.close.release(ASKER, PERSON, id, impact.value.basis)
  return id
}

describe('收尾没收完 as a standing item of DRB', () => {
  it('is one item per DRB, titled with its name and the roles it waits for, cut to what a title holds', () => {
    const long = '长'.repeat(300)
    const items = unsettledItems([
      {
        drb: 'drb_00000001' as DrbId,
        title: 'Spring',
        roles: ['mail', 'drafts'],
        since: '2026-12-01T09:00:00.000Z' as Instant,
      },
      {
        drb: 'drb_00000002' as DrbId,
        title: long,
        roles: ['x'],
        since: '2026-12-01T09:01:00.000Z' as Instant,
      },
    ])
    expect(items).toEqual([
      {
        id: 'drb.drbs/drb_00000001/drb.unsettled',
        source: 'drb.drbs',
        type: 'drb.unsettled',
        subject: 'drb_00000001',
        title: '「Spring」收尾没收完：还差 mail，drafts',
        locator: { kind: 'drb', ref: 'drb_00000001' },
        since: '2026-12-01T09:00:00.000Z',
      },
      {
        id: 'drb.drbs/drb_00000002/drb.unsettled',
        source: 'drb.drbs',
        type: 'drb.unsettled',
        subject: 'drb_00000002',
        title: [...`「${long}」收尾没收完：还差 x`].slice(0, 200).join(''),
        locator: { kind: 'drb', ref: 'drb_00000002' },
        since: '2026-12-01T09:01:00.000Z',
      },
    ])
  })

  it('the block holds what DRB has not settled, empties once it is settled, and is not known while DRB cannot be read or is not there', async () => {
    const { state, store, services } = drbWorld()
    const there: { services: DrbServices | undefined } = { services }
    const block = unsettledContribution(() => there.services).blocks?.[0]
    if (!legal.ok || block === undefined) throw new Error('no block')
    const supply = () => block.supply({ tenant: legal.value } as never)
    const empty = await supply()
    const id = await releasedWith(services, 'Spring', ['mail', 'outbox'])
    const open = await supply()
    const kept = await store.allPending(ASKER.tenant)
    const since = kept.kind === 'read' ? kept.value.map(each => each.since).sort()[0] : undefined
    store.unreadable(true)
    const blind = await supply()
    store.unreadable(false)
    there.services = undefined
    const gone = await supply()
    there.services = services
    state.stuck = false
    await services.close.retry(ASKER, PERSON)
    expect([empty, open, blind, gone, await supply()]).toEqual([
      { kind: 'value', value: [] },
      {
        kind: 'value',
        value: [
          {
            id: `drb.drbs/${id}/drb.unsettled`,
            source: 'drb.drbs',
            type: 'drb.unsettled',
            subject: id,
            title: '「Spring」收尾没收完：还差 mail，outbox',
            locator: { kind: 'drb', ref: id },
            since,
          },
        ],
      },
      { kind: 'unknown' },
      { kind: 'unknown' },
      { kind: 'value', value: [] },
    ])
  })
})
