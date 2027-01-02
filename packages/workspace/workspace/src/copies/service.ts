import { type CopiesBuilt, type WorkspaceCopies } from '@omne-harness/workspace-contract'
import { admitted, NOT_PERMITTED, tenantText, unavailable, workspaceText } from '../gate.ts'
import { createInstances } from '../instances.ts'
import { createEarly } from '../landing/early.ts'
import { createBuilding } from './building.ts'
import { createClosing, type CopyClosing } from './closing.ts'
import { createComingBack } from './coming-back.ts'
import { createDetails, placesOfClash } from './detail.ts'
import { createLayingOut } from './laying-out.ts'
import { createLanded, type Landed } from './landed.ts'
import type { CopiesDependencies } from './dependencies.ts'
import { createFinishing } from './finishing.ts'
import { createGoingBack } from './going-back.ts'
import { createLetting } from './letting.ts'
import { oneBehind } from './one-behind.ts'
import { createPlaces } from './places.ts'
import { createStanding } from './standing.ts'
import { createTelling } from './telling.ts'
import { NONE, changesIn, seen } from './seen.ts'
import { createSteering } from './steering.ts'
import { answering } from './landed-asking.ts'
import { readIn } from './trouble.ts'
import { maySteer } from '../transactions/copies.ts'

export type CopiesService<P> = WorkspaceCopies<P> &
  Pick<CopyClosing, 'tidy'> &
  Readonly<{ landed: Landed<P> }>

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
  const coming = createComingBack(deps, places, { closing, laying })
  const goingBack = createGoingBack(deps, places, early)
  const looking = oneBehind<Awaited<ReturnType<typeof changesIn>>>()
  const underWay = new Map<string, Promise<CopiesBuilt>>()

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
        const mine = await seen(deps, access, copy)
        if ('kind' in mine) return mine
        const { record, tenant, relation } = mine
        const checkpoints = copies.checkpointsOf(record.workspace)
        const [detail] = await detailsOf([record], { tenant, relation })
        const looked = looking(copy, () => changesIn(deps, places, record))
        const { changes, repositories } = await looked.catch((error: unknown) => ({
          changes: { unread: error instanceof Error ? error.message : String(error) },
          repositories: NONE,
        }))
        const placed = await placesOfClash(record, checkpoints, detail!.isOwn).catch(() => [])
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

    ...createLetting(deps),
    ...createSteering(deps, closing, { ...coming, goBack: goingBack }),
    tidy: closing.tidy,
  }
}
