import type { Access } from '@omne-harness/legal-identity'
import {
  decide,
  standingOf,
  type CopiesBuilt,
  type CopyClosed,
  type InstanceId,
  type WorkspaceCopies,
} from '@omne-harness/workspace-contract'
import type { CopyRecord } from '../copy-txn.ts'
import {
  admitted,
  NOT_PERMITTED,
  tenantText,
  unavailable,
  workspaceText,
  type Blocked,
} from '../gate.ts'
import { createInstances } from '../instances.ts'
import { createBuilding } from './building.ts'
import { createClosing, type CopyClosing } from './closing.ts'
import { lineOf, type CopiesDependencies } from './dependencies.ts'
import { createFinishing } from './finishing.ts'
import { createPlaces, tenantOf } from './places.ts'
import { createStanding } from './standing.ts'
import { createTelling } from './telling.ts'
import { Hindered, kept, readIn } from './trouble.ts'
import { viewOf } from './view.ts'

const LATEST = 50

export type CopiesService<P> = WorkspaceCopies<P> & Pick<CopyClosing, 'tidy'>

type Unavailable = ReturnType<typeof unavailable>

async function answering<T>(work: () => Promise<T>): Promise<T | Unavailable> {
  try {
    return await work()
  } catch (error) {
    return unavailable(error instanceof Hindered ? error.message : String(error))
  }
}

export function createCopies<P>(deps: CopiesDependencies<P>): CopiesService<P> {
  const { store, copies } = deps
  const places = createPlaces(deps)
  const instances = createInstances(deps)
  const closing = createClosing(deps)
  const build = createBuilding(deps, places, closing)
  const finishing = createFinishing(deps, places)
  const standsOf = createStanding(deps, places)
  const tellOf = createTelling(deps, places)
  const underWay = new Map<string, Promise<CopiesBuilt>>()

  type Mine = Readonly<{ record: CopyRecord; tenant: string }>

  /** One of the tenant, or any of the workspace for whoever governs it. A copy nobody told of is as if it were not there. */
  async function seen(access: Access<P>, copy: InstanceId): Promise<Mine | Blocked> {
    const tenant = tenantText(access)
    const record = readIn(await store.copy(copy))
    if (tenant === null || record === null) return NOT_PERMITTED
    const blocked = await admitted(deps.authority, access, 'workspace.attach', record.workspace)
    if (blocked !== null) return blocked
    const state = readIn(await store.state(tenant, record.workspace))
    if (state === null) return NOT_PERMITTED
    const isTheirs = record.origin.tenant === tenant
    const governs = decide(standingOf(state.relation), 'dissociate') === 'allow'
    return isTheirs || governs ? { record, tenant } : NOT_PERMITTED
  }

  /** What a landing that ended half done left in the source. */
  async function leftInSource({ state, origin }: CopyRecord) {
    if (state.kind !== 'unfinished') return null
    const landings = readIn(await store.landings(origin.source, null, LATEST))
    return landings.find(({ line, isPartly }) => isPartly && line === origin.line)?.files ?? null
  }

  return {
    async build(access, asked, told = {}) {
      const key = JSON.stringify([tenantText(access), asked.operation])
      const known = underWay.get(key)
      if (known !== undefined) return known
      const building = build(instances, access, asked, told).finally(() => underWay.delete(key))
      underWay.set(key, building)
      return building
    },

    async list(access, workspace) {
      const [tenant, text] = [tenantText(access), workspaceText(workspace)]
      if (tenant === null || text === null) return NOT_PERMITTED
      const blocked = await admitted(deps.authority, access, 'workspace.view', text)
      if (blocked !== null) return blocked
      return answering(async () => {
        const state = readIn(await store.state(tenant, text))
        if (state === null) return NOT_PERMITTED
        const governs = decide(standingOf(state.relation), 'dissociate') === 'allow'
        const all = readIn(await store.copiesIn(text))
        const theirs = all.filter(({ origin }) => governs || origin.tenant === tenant)
        return { kind: 'read', copies: theirs.map(viewOf) } as const
      })
    },

    look: (access, copy) =>
      answering(async () => {
        const mine = await seen(access, copy)
        if ('kind' in mine) return mine
        const { record } = mine
        const { origin, workspace, state, last, why } = record
        const checkpoints = copies.checkpointsOf(workspace)
        const found =
          state.kind === 'building' || state.kind === 'closed'
            ? null
            : await places.find(origin.tenant, workspace, copy)
        if (found !== null && found.kind !== 'place')
          return unavailable(found.kind === 'gone' ? found.reason : found.kind)
        const now =
          found === null
            ? last
            : kept(
                await checkpoints.record({
                  directory: found.place.root.root,
                  as: found.place.as,
                  line: lineOf.copy(copy),
                  beside: origin.base,
                }),
              ).checkpoint
        if (now === null && state.kind === 'closed' && why?.kind !== 'not-built')
          return unavailable('nothing was kept of it')
        const changes =
          now === null ? [] : kept(await checkpoints.compare(origin.base, now)).changes
        return { kind: 'read', copy: viewOf(record), changes } as const
      }),

    async finish(access, line, asked) {
      const tenant = tenantText(access)
      if (tenant === null) return NOT_PERMITTED
      return answering(async () => {
        const terms = await deps.terms(access.tenant)
        if (terms === null) return unavailable('copy-settings')
        return finishing.finish(tenant, line, asked, terms)
      })
    },

    async stands(access, line) {
      const tenant = tenantText(access)
      if (tenant === null) return NOT_PERMITTED
      return answering(
        async () => ({ kind: 'read', copies: await standsOf(tenant, line) }) as const,
      )
    },

    async checked(access, line, of) {
      const tenant = tenantText(access)
      if (tenant === null) return 'taken'
      const took = await answering(async () => finishing.checked(tenant, line, of))
      return took === undefined ? 'taken' : 'unavailable'
    },

    async callAway(access, line, pass) {
      const tenant = tenantText(access)
      if (tenant !== null) await finishing.callAway(tenant, line, pass)
    },

    async tell(access, instance) {
      const tenant = tenantText(access)
      if (tenant === null) return null
      return tellOf(tenant, instance).catch(() => 'unavailable' as const)
    },

    discard: (access, copy) =>
      answering(async (): Promise<CopyClosed> => {
        const mine = await seen(access, copy)
        if ('kind' in mine) return mine
        const { record, tenant } = mine
        // How long it can be brought back is up to whoever it was built for.
        const terms = await deps.terms(tenantOf(record.origin.tenant))
        if (terms === null) return unavailable('copy-settings')
        const inSource = await leftInSource(record)
        const closed = await closing.close({
          copy,
          tenant,
          why: { kind: 'discarded' },
          keepMs: terms.keepDiscardedMs,
          asOf: null,
        })
        if (closed.kind === 'changed-since') return unavailable('the copy changed meanwhile')
        if (closed.kind !== 'closed') return closed
        if (!closed.copy.isCleared)
          await closing.clear(closed.copy).catch(error => deps.diagnose(String(error)))
        return { kind: 'closed', copy: viewOf(closed.copy), inSource }
      }),

    tidy: closing.tidy,
  }
}
