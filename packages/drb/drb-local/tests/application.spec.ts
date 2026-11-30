// @module-tag slow
// Opens a real SQLite storage with its worker threads.
import { directoryKind, fakePorts, kindsOf } from '@omne-harness/drb/testing'
import {
  drbIdSchema,
  type Actor,
  type Asker,
  type CallOutcome,
  type Instant,
  type TenantId,
} from '@omne-harness/drb-contract'
import { createDrbLocalApplication } from '@omne-harness/drb-local'
import { expect, it } from 'vitest'
import { openSqlWorld } from './storage/world.ts'

const T1 = 'tenant-1' as TenantId
const T2 = 'tenant-2' as TenantId
const ASKER: Asker = { tenant: T1, principal: 'p1' }
const AGENT: Actor = { kind: 'agent', principal: 'p1', consumer: 'session-1' }
const NOW = '2026-11-30T10:00:00.000Z' as Instant

async function opened() {
  const world = await openSqlWorld()
  const ports = fakePorts()
  const application = createDrbLocalApplication({
    sql: { storage: world.storage, bind: world.bind },
    kinds: kindsOf({ workspace: directoryKind() }),
    ports: ports.ports,
    clock: { now: () => NOW },
    kindTimeoutMs: 1000,
  })
  const make = (asker: Asker, request: string) =>
    application.services.manage.create(asker, AGENT, {
      title: request,
      purpose: '',
      scope: '',
      members: [{ ref: { kind: 'workspace', identity: '/w' }, role: { name: 'w', purpose: '' } }],
      request,
    })
  return { world, ports, application, make }
}

it('mints identities of its own by default and tells each commit once, for the tenant it was in', async () => {
  const { world, application, make } = await opened()
  try {
    const heard: TenantId[] = []
    application.subscribe(tenant => void heard.push(tenant))
    const one = await make(ASKER, 'r1')
    const two = await make({ tenant: T2, principal: 'p2' }, 'r1')
    if (one.kind !== 'done' || two.kind !== 'done') throw new Error('not made')
    const ids = [one.value.drb.id, two.value.drb.id]
    expect(
      ids.map(id => /^drb_[0-9a-z]{26}$/u.test(id) && drbIdSchema.safeParse(id).success),
    ).toEqual([true, true])
    expect(new Set(ids).size).toBe(2)
    expect(heard).toEqual([T1, T2])
    await application.services.manage.list(ASKER, { state: 'open', text: '', limit: 10 })
    expect(heard).toEqual([T1, T2])
  } finally {
    await application.close()
    await world.close()
  }
})

it('on close admits nothing new, lets the operation in flight end with its call recorded, then ends the subscriptions', async () => {
  const { world, ports, application, make } = await opened()
  try {
    const made = await make(ASKER, 'r1')
    if (made.kind !== 'done') throw new Error('not made')
    let land: ((outcome: CallOutcome) => void) | null = null
    const programCalls = ports.ports().programCalls!
    programCalls.call = () => new Promise(resolve => (land = resolve))
    const heard: TenantId[] = []
    application.subscribe(tenant => void heard.push(tenant))
    const doing = application.services.operate.do(ASKER, AGENT, {
      drb: made.value.drb.id,
      operation: 'm1.search',
      input: { path: 'notes' },
      request: null,
    })
    await expect.poll(() => land !== null).toBe(true)
    let closed = false
    const closing = application.close().then(() => void (closed = true))
    expect(await application.services.manage.show(ASKER, made.value.drb.id)).toEqual({
      kind: 'basis-unavailable',
      reason: 'the DRB provider is stopping',
    })
    await new Promise(resolve => setImmediate(resolve))
    expect(closed).toBe(false)
    land!({ kind: 'called', call: 'call-1', result: { found: [] } })
    expect(await doing).toEqual({
      kind: 'done',
      value: { call: 'call-1', result: { found: [] }, recalled: false },
    })
    await closing
    const records = await world.store.records(T1, made.value.drb.id, 0, 10)
    expect(records.kind === 'read' && records.value.map(entry => entry.what.kind)).toEqual([
      'created',
      'operation',
      'call',
    ])
    expect(heard).toEqual([T1, T1])
    await make(ASKER, 'r2')
    expect(heard).toEqual([T1, T1])
  } finally {
    await application.close()
    await world.close()
  }
})
