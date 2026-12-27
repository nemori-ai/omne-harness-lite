import { because } from '@omne-harness/workspace-contract'
import type {
  CopyStands,
  FilesNamed,
  InstanceId,
  LineOfWork,
  RelativePath,
} from '@omne-harness/workspace-contract'
import type { CopyRecord, LandingRecord } from '../copy-txn.ts'
import { lineOf, type CopyDeps } from './dependencies.ts'
import { tenantOf, type Places } from './places.ts'
import { Hindered, kept, readIn } from './trouble.ts'
import { putOffIn, viewOf } from './view.ts'

const NAMED = 20
const LANDINGS_LOOKED_AT = 200
const NOTHING: FilesNamed = { count: 0, first: [] }
type Left = Pick<CopyStands, 'left' | 'repositories'>
const named = (paths: readonly RelativePath[]): FilesNamed => ({
  count: paths.length,
  first: paths.slice(0, NAMED),
})
const COPIES_REMEMBERED = 1_000

/** Of several landings, the files of all; a landing names only the first of its own, so more of them are only counted. */
function together(all: readonly FilesNamed[]): FilesNamed {
  const names = new Set(all.flatMap(({ first }) => first))
  const unnamed = all.map(({ count, first }) => count - first.length)
  return { count: names.size + Math.max(0, ...unnamed), first: [...names].slice(0, NAMED) }
}

function asideOf(last: LandingRecord | undefined): CopyStands['putAside'] {
  if (last?.isPartly !== true || last.putAside.length === 0) return null
  const paths = [...new Set(last.putAside.map(({ path }) => path))]
  return { landing: last.landing, files: { count: paths.length, first: paths.slice(0, NAMED) } }
}

export function createStanding(deps: CopyDeps, places: Places) {
  const { store, copies } = deps
  const unreadSince = new Map<InstanceId, number>()

  async function filesLeft({
    copy,
    workspace,
    origin,
    state,
    last,
    why,
  }: CopyRecord): Promise<Left> {
    if (state.kind === 'building' || why?.kind === 'not-built')
      return { left: NOTHING, repositories: NOTHING }
    const checkpoints = copies.checkpointsOf(workspace)
    let now = last
    let repositories = NOTHING
    if (state.kind !== 'closed') {
      const found = await places.find(origin.tenant, workspace, copy)
      if (found.kind !== 'place')
        throw new Hindered('never', found.kind === 'gone' ? found.reason : found.kind)
      const { root, as } = found.place
      const asked = { directory: root.root, as, line: lineOf.copy(copy), beside: origin.base }
      const recorded = kept(await checkpoints.record(asked))
      now = recorded.checkpoint
      repositories = named(recorded.repositoriesWithWork)
    }
    if (now === null) throw new Hindered('never', because('kept-nothing'))
    if (now === origin.base) return { left: NOTHING, repositories }
    const { changes } = kept(await checkpoints.compare(origin.base, now))
    return { left: named(changes.map(({ path }) => path)), repositories }
  }

  /** What cannot be read now may be read soon: that it cannot is an answer only once it has been so for long. */
  async function leftIn(record: CopyRecord): Promise<Left> {
    const { copy, origin } = record
    try {
      const left = await filesLeft(record)
      unreadSince.delete(copy)
      return left
    } catch (error) {
      if (!(error instanceof Hindered) || error.is === 'now') {
        const terms = await deps.terms(tenantOf(origin.tenant))
        const sinceMs = unreadSince.get(copy) ?? deps.now()
        unreadSince.set(copy, sinceMs)
        const [oldest] = unreadSince.keys()
        if (unreadSince.size > COPIES_REMEMBERED) unreadSince.delete(oldest!)
        if (terms === null || deps.now() - sinceMs < terms.awayMs) throw error
      }
      const unread = error instanceof Error ? error.message : String(error)
      return { left: { unread }, repositories: NOTHING }
    }
  }

  async function landingsOf({ origin }: CopyRecord): Promise<readonly LandingRecord[]> {
    const all = readIn(await store.landings(origin.source, null, LANDINGS_LOOKED_AT))
    const isTheirs = ({ line, tenant, undoes }: LandingRecord) =>
      line === origin.line && tenant === origin.tenant && undoes === null
    return all.filter(isTheirs)
  }

  async function sourceAt({ origin, workspace }: CopyRecord): Promise<string> {
    const state = readIn(await store.state(origin.tenant, workspace))
    const source = state?.instances.find(({ instance }) => instance === origin.source)
    return source?.address ?? origin.source
  }

  async function standsOf(record: CopyRecord): Promise<CopyStands> {
    const landings = await landingsOf(record)
    return {
      copy: viewOf(record),
      sourceAt: await sourceAt(record),
      landed: {
        files: together(landings.map(({ files }) => files)),
        checked: landings[0]?.checked ?? null,
        isUnseen: landings[0]?.isUnseen === true,
      },
      ...(await leftIn(record)),
      putAside: asideOf(landings[0]),
      putOff: putOffIn(record),
    }
  }

  return async (tenant: string, line: LineOfWork): Promise<readonly CopyStands[]> => {
    const found: CopyStands[] = []
    for (const record of readIn(await store.copiesFor(tenant, line))) {
      const stands = await standsOf(record)
      // It may have landed and gone since it was looked up, and is told as it is now.
      const now = 'unread' in stands.left ? readIn(await store.copy(record.copy)) : null
      const isStill = now === null || now.state.kind === record.state.kind
      found.push(isStill ? stands : await standsOf(now))
    }
    return found
  }
}
