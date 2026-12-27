import {
  landingId,
  type LandingId,
  type Toward,
  type WorkspaceLanded,
} from '@omne-harness/workspace-contract'
import type { LandingRecord } from '../copy-txn.ts'
import { roundsToTake } from '../landing/taken-out.ts'
import { leftOf } from '../landing/what-is-left.ts'
import { digestOf, NOT_PERMITTED, tenantText, unavailable } from '../gate.ts'
import { lineOf, type CopiesDependencies } from './dependencies.ts'
import { answering, isAnswer, type LandedAsking } from './landed-asking.ts'
import type { Places } from './places.ts'
import { committed, Hindered, kept, readIn } from './trouble.ts'

const SAID_LENGTH = 500

/** Whether any of what is to be taken out by hand is in the source still. That what was done is right is for nobody here to say. */
async function isLeft(
  { store, copies }: Pick<CopiesDependencies<unknown>, 'store' | 'copies'>,
  places: Places,
  tenant: string,
  record: LandingRecord,
): Promise<boolean> {
  const { workspace, source, landing, tangle } = record
  if (tangle === null) return false
  const found = await places.find(tenant, workspace, source)
  if (found.kind !== 'place') throw new Hindered('now', found.kind)
  const { root, as } = found.place
  const checkpoints = copies.checkpointsOf(workspace)
  const line = lineOf.landed(landing)
  const asked = { directory: root.root, as, line, ...(tangle.seen && { beside: tangle.seen }) }
  const { checkpoint } = kept(await checkpoints.record(asked))
  const latest = record.now === null ? record : readIn(await store.landing(record.now.by))
  const rounds = roundsToTake(record, latest ?? record, tangle.toward)
  return (await leftOf({ checkpoints, line }, rounds, checkpoint, tangle.seen)).length > 0
}

const moveDigest = (landing: LandingId, toward: Toward) => `${toward} ${landing}`

/** What landed is taken out or in again, or handed to a line that does it by hand. */
export function createLandedSteering<P>(
  deps: Pick<CopiesDependencies<P>, 'store' | 'copies' | 'terms' | 'now' | 'landingAsked'>,
  places: Places,
  { ofLanding }: LandedAsking<P>,
): Pick<WorkspaceLanded<P>, 'move' | 'wasAsked' | 'sortOut' | 'wasGiven' | 'sorted'> {
  const { store, now } = deps
  return {
    move: (access, { operation, landing, toward, by }) =>
      answering(async () => {
        const found = await ofLanding(access, landing)
        if (isAnswer(found)) return found
        const { record, asker } = found
        const terms = await deps.terms(access.tenant)
        if (terms === null) return unavailable('copy-settings')
        const answer = await store.onCopies('ask-to-undo', {
          operation,
          landing: landingId(`moved-${digestOf([asker.tenant, operation]).slice(0, 32)}`)!,
          root: landing,
          toward,
          tenant: asker.tenant,
          by,
          keepMs: terms.keepLandingMs,
          awayMs: terms.awayMs,
          atMs: now(),
        })
        if (answer.kind === 'unknown') return { kind: 'unknown' } as const
        if (answer.kind !== 'committed') return unavailable('store')
        const { kind } = answer.value
        if (kind === 'not-permitted') return NOT_PERMITTED
        if (kind === 'accepted') deps.landingAsked?.(record.source)
        return { kind }
      }),

    wasAsked: (access, { operation, landing, toward }) =>
      answering(async () => {
        const found = await ofLanding(access, landing)
        if (isAnswer(found)) return found
        const known = readIn(await store.operation(found.asker.tenant, operation))
        if (known === null) return { kind: 'not-accepted' } as const
        const isSame = known.kind === 'undo' && known.digest === moveDigest(landing, toward)
        return { kind: isSame ? 'accepted' : 'conflict' } as const
      }),

    sortOut: (access, { operation, landing, line }) =>
      answering(async () => {
        const found = await ofLanding(access, landing)
        if (isAnswer(found)) return found
        const { record, asker } = found
        if (record.tenant !== asker.tenant) return NOT_PERMITTED
        const answer = await store.onCopies('sort-out', {
          tenant: asker.tenant,
          operation,
          landing,
          line,
          atMs: now(),
        })
        if (answer.kind === 'unknown') return { kind: 'unknown' } as const
        if (answer.kind !== 'committed') return unavailable('store')
        if (answer.value.kind === 'accepted') deps.landingAsked?.(record.source)
        return answer.value
      }),

    async wasGiven(access, { operation, landing, line }) {
      const tenant = tenantText(access)
      if (tenant === null) return 'not-accepted'
      const known = await store.operation(tenant, operation)
      if (known.kind !== 'read') return 'unavailable'
      const isIt = known.value?.kind === 'sort-out' && known.value.digest === `${landing} ${line}`
      return isIt ? 'accepted' : 'not-accepted'
    },

    async sorted(access, line, { landed, said }) {
      const tenant = tenantText(access)
      if (tenant === null) return 'nothing'
      const done = await answering(async () => {
        let noted = 0
        for (const record of readIn(await store.landingsSorted(tenant, line))) {
          const answer = await store.onCopies('sorted-out', {
            landing: record.landing,
            line,
            isLeft: await isLeft(deps, places, tenant, record),
            by: landed,
            said: said.slice(0, SAID_LENGTH),
            atMs: now(),
          })
          if (committed(answer).kind === 'noted') noted += 1
        }
        return noted
      })
      if (typeof done !== 'number') return 'unavailable'
      return done > 0 ? 'noted' : 'nothing'
    },
  }
}
