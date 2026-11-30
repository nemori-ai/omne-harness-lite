import { createDrbServices } from '@omne-harness/drb'
import { createMemoryStore, fakePorts, kindsOf, type MemoryStore } from '@omne-harness/drb/testing'
import type {
  Actor,
  DrbId,
  DrbServices,
  Instant,
  Json,
  ResourceKind,
  TenantId,
} from '@omne-harness/drb-contract'
import { tenantCodec, type Access } from '@omne-harness/legal-identity'

const KIND = 'test.source'
const AGENT: Actor = { kind: 'agent', principal: 'p1', consumer: 'session-1' }

/** A resource kind made up for the test: a member gives the one layer source its identity names, and is counted when asked. */
function sourceKind(state: { asked: number; failing: boolean }): ResourceKind {
  return {
    title: 'Source',
    reference: 'a test resource by its identity',
    resolve: async ref => ({ state: 'found', title: ref.identity, describe: '' }),
    availability: async () => ({ state: 'ready' }),
    operations: async () => ({ state: 'unsupported', reason: 'a source is only given' }),
    changes: async () => ({ state: 'query-only', how: 'read it again' }),
    async contributes(ref) {
      state.asked += 1
      if (state.failing) throw new Error('away')
      const { key, source } = JSON.parse(ref.identity) as { key: string; source: Json }
      return { roots: [], layer: [{ key, source }] }
    },
    settle: async () => ({ state: 'done' }),
  }
}

export type Given = Readonly<{ key: string; source: Json }>

/** DRB as the release runs it, over a store that outlives the services: `reopen` is a process started again. */
export function drbOverMemory() {
  const store: MemoryStore = createMemoryStore()
  const state = { asked: 0, failing: false }
  let minted = 0
  const open = (): DrbServices =>
    createDrbServices({
      store,
      kinds: kindsOf({ [KIND]: sourceKind(state) }),
      ports: fakePorts().ports,
      clock: { now: () => '2026-11-30T10:00:00.000Z' as Instant },
      mint: () => `drb_${String((minted += 1)).padStart(8, '0')}` as DrbId,
      kindTimeoutMs: 500,
    })
  let services = open()
  const asker = (access: Access<unknown>) => {
    const tenant = tenantCodec.encode(access.tenant)
    if (!tenant.ok) throw new Error('tenant')
    return { tenant: tenant.value as TenantId, principal: access.principal }
  }
  /** Makes a DRB whose members give these sources, in this order. */
  async function make(access: Access<unknown>, given: readonly Given[]): Promise<DrbId> {
    const made = await services.manage.create(asker(access), AGENT, {
      title: 'Sources',
      purpose: '',
      scope: '',
      members: given.map((each, at) => ({
        ref: { kind: KIND, identity: JSON.stringify(each) },
        role: { name: `m${String(at)}`, purpose: '' },
      })),
      request: `make-${String(minted)}`,
    })
    if (made.kind !== 'done') throw new Error(JSON.stringify(made))
    return made.value.drb.id
  }
  return {
    state,
    store,
    make,
    asker,
    services: () => services,
    reopen: () => void (services = open()),
  }
}
