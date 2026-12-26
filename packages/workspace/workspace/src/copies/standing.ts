import type {
  CopyStands,
  FilesNamed,
  LineOfWork,
  RelativePath,
} from '@omne-harness/workspace-contract'
import type { CopyRecord, LandingRecord } from '../copy-txn.ts'
import { lineOf, type CopyDeps } from './dependencies.ts'
import type { Places } from './places.ts'
import { kept, readIn } from './trouble.ts'
import { viewOf } from './view.ts'

const NAMED = 20
const LANDINGS_LOOKED_AT = 200
const NOTHING: FilesNamed = { count: 0, first: [] }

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

  async function leftIn({ copy, workspace, origin, state, last }: CopyRecord): Promise<FilesNamed> {
    if (state.kind === 'building') return NOTHING
    const checkpoints = copies.checkpointsOf(workspace)
    const found = state.kind === 'closed' ? null : await places.find(origin.tenant, workspace, copy)
    let now = last
    if (found?.kind === 'place') {
      const { root, as } = found.place
      const asked = { directory: root.root, as, line: lineOf.copy(copy), beside: origin.base }
      now = kept(await checkpoints.record(asked)).checkpoint
    }
    if (now === null || now === origin.base) return NOTHING
    const { changes } = kept(await checkpoints.compare(origin.base, now))
    const paths = changes.map(({ path }): RelativePath => path)
    return { count: paths.length, first: paths.slice(0, NAMED) }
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

  return async (tenant: string, line: LineOfWork): Promise<readonly CopyStands[]> => {
    const found: CopyStands[] = []
    for (const record of readIn(await store.copiesFor(tenant, line))) {
      const landings = await landingsOf(record)
      found.push({
        copy: viewOf(record),
        sourceAt: await sourceAt(record),
        landed: {
          files: together(landings.map(({ files }) => files)),
          checked: landings[0]?.checked ?? null,
        },
        left: await leftIn(record),
        putAside: asideOf(landings[0]),
      })
    }
    return found
  }
}
