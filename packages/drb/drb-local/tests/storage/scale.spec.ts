import { expect, it } from 'vitest'
import { createDrbServices } from '@omne-harness/drb'
import { directoryKind, fakePorts, kindsOf, SESSION_SIDE } from '@omne-harness/drb/testing'
import type { Drb, DrbId, Instant, Outcome, TenantId } from '@omne-harness/drb-contract'
import { sqlTxn } from '../../src/storage/facts.ts'
import { createInProcessStore, portOf } from './in-process.ts'

const TENANT = 't1' as TenantId
const ASKER = { tenant: TENANT, principal: 'p1' }
const PERSON = { kind: 'person', principal: 'p1' } as const
const AT = '2026-11-30T10:00:00.000Z' as Instant
const HERE = 'session-1'
const dir = (path: string) => ({ kind: 'workspace', identity: path })
const place = (path: string) => ({ ref: dir(path), role: { name: path, purpose: '' } })
const valueOf = <T>(outcome: Outcome<T>): T => {
  if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
  return outcome.value
}

/** How many rows each thing a session does with its own DRB reads, in a tenant with so many DRBs of other sessions that nobody selects any more. */
async function rowsRead(left: number): Promise<Readonly<Record<string, number>>> {
  let rows = 0
  const store = createInProcessStore({ ran: (_sql, found) => void (rows += found.length) })
  const ports = fakePorts()
  let minted = 0
  const services = createDrbServices({
    store,
    kinds: kindsOf({ workspace: directoryKind() }),
    ports: ports.ports,
    clock: { now: () => AT },
    mint: () => `drb_n${String((minted += 1)).padStart(7, '0')}` as DrbId,
    kindTimeoutMs: 5000,
  })
  ports.follow((asker, consumer, to) => services.use.moved(asker, SESSION_SIDE, consumer, to))
  const add = [place('/a'), place('/b')]
  const input = { request: 'make', purpose: '', scope: '', add }
  valueOf(await services.attached.make(ASKER, PERSON, HERE, input))
  const mine = ports.selected.get(HERE)!
  const read = await store.get(TENANT, mine)
  const { definition, ...rest } = (read as { value: Drb }).value
  const txn = sqlTxn(portOf(store.database(TENANT)))
  for (let at = 0; at < left; at += 1) {
    const id = `drb_o${String(at).padStart(7, '0')}` as DrbId
    const onlyFor = `old-${String(at)}`
    const life = { state: 'open', sleep: 'sleeping', unused: true } as const
    txn.putDrb({ ...rest, id, life, definition: { ...definition, onlyFor } as Drb['definition'] })
    for (const kind of ['used', 'left'] as const)
      txn.appendRecord(id, AT, SESSION_SIDE, { kind, consumer: onlyFor })
  }
  const operation = { kind: 'set-readonly', what: dir('/b'), readonly: true } as const
  const steps = {
    selected: () => services.selection.of(ASKER, mine),
    marks: () => services.selection.marks(ASKER, [mine], []),
    changed: () => services.selection.changed(ASKER, mine),
    attached: () => services.attached.read(ASKER, HERE),
    change: () => services.attached.change(ASKER, PERSON, HERE, { request: 'mark', operation }),
    moved: () => services.use.moved(ASKER, SESSION_SIDE, HERE, mine),
    pass: () => services.close.idle(ASKER, SESSION_SIDE),
  }
  const told: Record<string, number> = {}
  for (const [name, step] of Object.entries(steps)) {
    rows = 0
    valueOf(await (step as () => Promise<Outcome<unknown>>)())
    told[name] = rows
  }
  return told
}

it('reads no more for a session, nor in a pass over the tenant, however many DRBs of others are there that nobody selects any more', async () => {
  expect(await rowsRead(300)).toEqual(await rowsRead(0))
})
