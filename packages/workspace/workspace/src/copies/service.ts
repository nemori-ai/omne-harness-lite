import type { Access } from '@omne-harness/legal-identity'
import {
  because,
  type CopiesBuilt,
  type CopyClosed,
  type FilesNamed,
  type InstanceId,
  type Relation,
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
import { createEarly } from '../landing/early.ts'
import { createBuilding } from './building.ts'
import { named } from '../landing/rework.ts'
import { createClosing, type CopyClosing } from './closing.ts'
import { createComingBack } from './coming-back.ts'
import { createDetails, placesOfClash } from './detail.ts'
import { createLayingOut } from './laying-out.ts'
import { createLanded, type Landed } from './landed.ts'
import { lineOf, type CopiesDependencies } from './dependencies.ts'
import { createFinishing } from './finishing.ts'
import { oneBehind } from './one-behind.ts'
import { createPlaces, tenantOf } from './places.ts'
import { createStanding } from './standing.ts'
import { createTelling } from './telling.ts'
import { Hindered, kept, readIn } from './trouble.ts'
import { maySteer } from '../transactions/copies.ts'
import { viewOf } from './view.ts'

const LATEST = 50
const NONE: FilesNamed = { count: 0, first: [] }

export type CopiesService<P> = WorkspaceCopies<P> &
  Pick<CopyClosing, 'tidy'> &
  Readonly<{ landed: Landed<P> }>

type Unavailable = ReturnType<typeof unavailable>

async function answering<T>(work: () => Promise<T>): Promise<T | Unavailable> {
  try {
    return await work()
  } catch (error) {
    return unavailable(error instanceof Hindered ? error.message : String(error))
  }
}

export function createCopies<P>(deps: CopiesDependencies<P>): CopiesService<P> {
  const { store, copies, news } = deps
  const places = createPlaces(deps)
  const instances = createInstances(deps)
  const closing = createClosing(deps)
  const laying = createLayingOut(deps, closing)
  const build = createBuilding(deps, places, laying)
  const finishing = createFinishing(deps, places)
  const standsOf = createStanding(deps, places)
  const tellOf = createTelling(deps, places)
  const early = createEarly(deps, places)
  const detailsOf = createDetails(store)
  const landed = createLanded(deps, places)
  const coming = createComingBack(deps, places, { closing, laying, early })
  const underWay = new Map<string, Promise<CopiesBuilt>>()

  const looking = oneBehind<Awaited<ReturnType<typeof changesIn>>>()

  type Mine = Readonly<{ record: CopyRecord; tenant: string; relation: Relation | null }>

  /** One of the tenant, or any of the workspace for whoever governs it. A copy nobody told of is as if it were not there. */
  async function seen(access: Access<P>, copy: InstanceId): Promise<Mine | Blocked> {
    const tenant = tenantText(access)
    const record = readIn(await store.copy(copy))
    if (tenant === null || record === null) return NOT_PERMITTED
    const blocked = await admitted(deps.authority, access, 'workspace.attach', record.workspace)
    if (blocked !== null) return blocked
    const state = readIn(await store.state(tenant, record.workspace))
    if (state === null) return NOT_PERMITTED
    const { relation } = state
    return maySteer(relation, record, tenant) ? { record, tenant, relation } : NOT_PERMITTED
  }

  /** What a landing that ended half done left in the source. */
  async function leftInSource({ state, origin }: CopyRecord) {
    if (state.kind !== 'unfinished') return null
    const landings = readIn(await store.landings(origin.source, null, LATEST))
    return landings.find(({ line, isPartly }) => isPartly && line === origin.line)?.files ?? null
  }

  async function changesIn({ copy, origin, workspace, state, last, why }: CopyRecord) {
    const checkpoints = copies.checkpointsOf(workspace)
    let now = last
    let repositories = NONE
    if (state.kind !== 'building' && state.kind !== 'closed') {
      const found = await places.find(origin.tenant, workspace, copy)
      if (found.kind !== 'place')
        throw new Hindered('never', found.kind === 'gone' ? found.reason : found.kind)
      const { root, as } = found.place
      const asked = { directory: root.root, as, line: lineOf.copy(copy), beside: origin.base }
      const recorded = kept(await checkpoints.record(asked))
      now = recorded.checkpoint
      repositories = named(recorded.repositoriesWithWork)
    }
    if (now === null && state.kind === 'closed' && why?.kind !== 'not-built')
      throw new Hindered('never', because('kept-nothing'))
    const changes = now === null ? [] : kept(await checkpoints.compare(origin.base, now)).changes
    return { changes, repositories }
  }

  return {
    landed,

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
        const all = readIn(await store.copiesIn(text))
        const theirs = all.filter(record => maySteer(state.relation, record, tenant))
        const support = await copies.support()
        return {
          kind: 'read',
          copies: await detailsOf(theirs, { tenant, relation: state.relation }),
          support:
            support.kind === 'supported'
              ? support
              : { kind: 'unsupported', reason: support.reason },
        } as const
      })
    },

    news,

    async mayLook(access, workspace) {
      const [tenant, text] = [tenantText(access), workspaceText(workspace)]
      if (tenant === null || text === null) return false
      const blocked = await admitted(deps.authority, access, 'workspace.view', text)
      if (blocked !== null) return blocked.kind === 'not-permitted' ? false : 'unavailable'
      const state = await store.state(tenant, text)
      return state.kind === 'read' ? state.value !== null : 'unavailable'
    },

    look: (access, copy) =>
      answering(async () => {
        const mine = await seen(access, copy)
        if ('kind' in mine) return mine
        const { record, tenant, relation } = mine
        const checkpoints = copies.checkpointsOf(record.workspace)
        const [detail] = await detailsOf([record], { tenant, relation })
        const looked = looking(copy, () => changesIn(record))
        const { changes, repositories } = await looked.catch((error: unknown) => ({
          changes: { unread: error instanceof Error ? error.message : String(error) },
          repositories: NONE,
        }))
        const placed = await placesOfClash(record, checkpoints).catch(() => [])
        return {
          kind: 'read',
          copy: detail!,
          changes,
          repositories,
          places: placed,
        } as const
      }),

    async among(access, instances) {
      const tenant = tenantText(access)
      if (tenant === null) return []
      return early.among(tenant, instances).catch(() => 'unavailable' as const)
    },

    async stand(access, copy) {
      const tenant = tenantText(access)
      return tenant === null ? { copy, missing: 'closed' } : early.stand(tenant, copy)
    },

    async takeIn(access, line, copy, signal) {
      const tenant = tenantText(access)
      if (tenant === null) return { kind: 'nothing' }
      return answering(() => early.takeIn(tenant, line, copy, signal))
    },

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

    async say(access, line, saying) {
      const tenant = tenantText(access)
      if (tenant === null) return 'no-copy'
      const said = await answering(async () => finishing.say(tenant, line, saying))
      return typeof said === 'string' ? said : 'unavailable'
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

    discard: (access, copy, operation) =>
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
          ...(operation !== undefined && { operation }),
        })
        if (closed.kind === 'changed-since') return unavailable('the copy changed meanwhile')
        if (closed.kind !== 'closed') return closed
        if (!closed.copy.isCleared)
          await closing.clear(closed.copy).catch(error => deps.diagnose(String(error)))
        return { kind: 'closed', copy: viewOf(closed.copy), inSource }
      }),

    bringBack: (access, copy, operation) =>
      answering(async () => {
        const mine = await seen(access, copy)
        if ('kind' in mine) return mine
        const { record, tenant } = mine
        const terms = await deps.terms(tenantOf(record.origin.tenant))
        if (terms === null) return unavailable('copy-settings')
        return coming.bringBack(record, tenant, terms, operation ?? null)
      }),

    async reopen(access, line) {
      const tenant = tenantText(access)
      if (tenant === null) return 'none'
      const done = await answering(async () => {
        const closed = readIn(await store.copiesFor(tenant, line)).filter(
          ({ state, why }) => state.kind === 'closed' && why?.kind === 'all-landed',
        )
        if (closed.length === 0) return 'none' as const
        const terms = await deps.terms(access.tenant)
        if (terms === null) return unavailable('copy-settings')
        let isAny = false
        for (const record of closed)
          if ((await coming.bringBack(record, tenant, terms, null)).kind === 'open') isAny = true
        return isAny ? ('reopened' as const) : ('none' as const)
      })
      return typeof done === 'string' ? done : 'unavailable'
    },

    goBack: (access, copy, to) =>
      answering(async () => {
        const mine = await seen(access, copy)
        if ('kind' in mine) return mine
        return mine.record.origin.tenant === mine.tenant
          ? coming.goBack(mine.record, to)
          : NOT_PERMITTED
      }),

    continueWith: (access, copy, line, operation) =>
      answering(async () => {
        const mine = await seen(access, copy)
        if ('kind' in mine) return mine
        const { tenant } = mine
        const { line: from } = mine.record.origin
        const isTaken = from !== line && mine.record.state.kind !== 'closed'
        const inUse = isTaken && (await deps.uses.isInUse({ copy, tenant, line: from }))
        if (inUse === 'unavailable') return unavailable('whoever knows the sessions')
        if (inUse) return { kind: 'refused', reason: 'round-running' } as const
        // A round of that line which begins from here on only shares the copy. What one before it lands is refused below, in the commit itself.
        const asked = { copy, tenant, from, line, operation: operation ?? null, atMs: deps.now() }
        const answer = await store.onCopies('continue-copy', asked)
        if (answer.kind !== 'committed') return { kind: 'unknown' } as const
        const { kind } = answer.value
        if (kind === 'stale') return unavailable('another took it over meanwhile')
        return kind === 'closed' || kind === 'not-built' || kind === 'landing'
          ? ({ kind: 'refused', reason: kind } as const)
          : { kind }
      }),

    async wasAsked(access, { operation, what, copy, line }) {
      const tenant = tenantText(access)
      if (tenant === null) return 'not-done'
      const known = await store.operation(tenant, operation)
      if (known.kind !== 'read') return 'unavailable'
      if (known.value === null) return 'not-done'
      const digest = what === 'continue' ? `${copy} ${line}` : copy
      return known.value.kind === what && known.value.digest === digest ? 'done' : 'conflict'
    },

    tidy: closing.tidy,
  }
}
