import type {
  InstanceId,
  LandedFileRead,
  LandingRead,
  LandingTold,
  WorkspaceLanded,
} from '@omne-harness/workspace-contract'
import { versionOf } from '../content-parts.ts'
import type { LandingRecord } from '../copy-txn.ts'
import { NOT_PERMITTED, workspaceText } from '../gate.ts'
import type { CopiesDependencies } from './dependencies.ts'
import { answering, createLandedAsking, isAnswer } from './landed-asking.ts'
import { createLandedSteering } from './landed-steering.ts'
import { settledAt, sidesOf, told } from './landed-told.ts'
import { workspaceOf, type Places } from './places.ts'
import { kept, readIn } from './trouble.ts'

const MOST_AT_ONCE = 100
const LOOKED_AT = 1_000
const MOST_BYTES = 64 * 1024 * 1024

/** The landings of a source, for whoever looks at them and for whoever takes one out or in again. */
export function createLanded<P>(
  deps: Pick<
    CopiesDependencies<P>,
    'authority' | 'store' | 'copies' | 'terms' | 'now' | 'landingAsked'
  >,
  places: Places,
): WorkspaceLanded<P> &
  Readonly<{ toldOf(record: LandingRecord, tenant: string): Promise<LandingTold> }> {
  const { store, copies } = deps
  const asks = createLandedAsking(deps)
  const { asking, ofLanding } = asks
  const standingAt = async (source: InstanceId) => readIn(await store.sourceAt(source)).standing
  /** What is under way is read first: what came to its end since is in the record then. */
  const nowOf = async (known: LandingRecord) => {
    const standing = await standingAt(known.source)
    return { standing, record: readIn(await store.landing(known.landing)) ?? known }
  }

  return {
    toldOf: async (known, tenant) => {
      const { standing, record } = await nowOf(known)
      return told(deps, record, standing, { tenant, governs: false })
    },

    list: (access, { workspace, instance }, { before, limit }) =>
      answering(async () => {
        const text = workspaceText(workspace)
        const asker = text === null ? NOT_PERMITTED : await asking(access, text)
        if (isAnswer(asker)) return asker
        const most = Math.max(1, Math.min(limit, MOST_AT_ONCE))
        const standing = await standingAt(instance)
        const found: LandingRecord[] = []
        let from = before
        for (let looked = 0; looked < LOOKED_AT && found.length <= most; looked += MOST_AT_ONCE) {
          const page = readIn(await store.landings(instance, from, MOST_AT_ONCE))
          found.push(...page.filter(each => each.undoes === null && each.workspace === text))
          from = page.at(-1)?.position ?? null
          if (page.length < MOST_AT_ONCE) break
        }
        const shown = found.slice(0, most)
        const landings = await Promise.all(shown.map(record => told(deps, record, standing, asker)))
        const next = found.length > most ? shown.at(-1)!.position : null
        return { kind: 'read', landings, next } as const
      }),

    told: (access, landing) =>
      answering(async () => {
        const found = await ofLanding(access, landing)
        if (isAnswer(found)) return found
        const { standing, record } = await nowOf(found.record)
        const value = await told(deps, record, standing, found.asker)
        return {
          kind: 'read',
          value: { ...value, workspace: workspaceOf(record.workspace) },
        } as const
      }),

    read: (access, landing) =>
      answering(async () => {
        const found = await ofLanding(access, landing)
        if (isAnswer(found)) return found
        const { asker } = found
        const { standing, record } = await nowOf(found.record)
        const sides = await sidesOf(deps, record)
        const isOwn = record.tenant === asker.tenant
        const checkpoints = copies.checkpointsOf(record.workspace)
        const value: LandingRead = {
          landing: await told(deps, record, standing, asker),
          changes:
            sides === null
              ? null
              : kept(await checkpoints.compare(sides.before, sides.after)).changes,
          settled:
            sides === null || !isOwn
              ? []
              : await Promise.all(
                  record.settled.map(clash => settledAt(deps, clash, record, sides)),
                ),
        }
        return { kind: 'read', value } as const
      }),

    readFile: (access, { landing, path, side }, { from, bytes }) =>
      answering(async () => {
        const found = await ofLanding(access, landing)
        if (isAnswer(found)) return found
        const { record } = found
        const sides = await sidesOf(deps, record)
        const answer = (value: LandedFileRead) => ({ kind: 'read', value }) as const
        if (sides === null) return answer({ kind: 'not-found', what: 'contents' })
        const checkpoints = copies.checkpointsOf(record.workspace)
        const { changes } = kept(await checkpoints.compare(sides.before, sides.after))
        const isItsOwn = changes.some(
          change => change.path === path || (change.kind === 'renamed' && change.from === path),
        )
        if (!isItsOwn) return answer({ kind: 'not-found', what: 'path' })
        const read = kept(await checkpoints.read(sides[side], path, MOST_BYTES))
        if (read.kind !== 'file') return answer(read)
        return answer({
          kind: 'file',
          version: versionOf(read.bytes),
          bytes: read.bytes.length,
          from,
          part: read.bytes.subarray(from, from + bytes),
        })
      }),

    ...createLandedSteering(deps, places, asks),
  }
}

export type Landed<P> = ReturnType<typeof createLanded<P>>
