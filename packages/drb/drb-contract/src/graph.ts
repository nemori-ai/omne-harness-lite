import { standingOf } from './lifecycle.ts'
import { DRB_KIND, type Changed, type Drb, type DrbId } from './values.ts'

/** The DRBs of one tenant by id. A deleted one has no definition left, so no edge leaves it. */
export type Tenant = ReadonlyMap<DrbId, Drb>

const innerOf = (drb: Drb): readonly DrbId[] =>
  drb.definition.members
    .filter(member => member.ref.kind === DRB_KIND)
    .map(member => member.ref.identity as DrbId)

/** A path from one DRB to another over DRB members, or null. Released ones count: their definitions remain. */
export function pathBetween(tenant: Tenant, from: DrbId, to: DrbId): readonly DrbId[] | null {
  const seen = new Set<DrbId>()
  const walk = (at: DrbId, trail: readonly DrbId[]): readonly DrbId[] | null => {
    if (at === to) return [...trail, at]
    if (seen.has(at)) return null
    seen.add(at)
    const drb = tenant.get(at)
    if (drb === undefined || drb.life.state === 'deleted') return null
    for (const next of innerOf(drb)) {
      const found = walk(next, [...trail, at])
      if (found !== null) return found
    }
    return null
  }
  return walk(from, [])
}

/** The DRBs that hold this one as a direct member and are awake: the reverse edges of the member graph. A sleeping one does not hear, nor pass on. */
export function holdersOf(tenant: Tenant, inner: DrbId): readonly DrbId[] {
  return [...tenant.values()]
    .filter(drb => standingOf(drb) === 'awake' && innerOf(drb).includes(inner))
    .map(drb => drb.id)
}

export function outersOf(tenant: Tenant, inner: DrbId): readonly DrbId[] {
  const seen = new Set<DrbId>([inner])
  const outers: DrbId[] = []
  for (let layer = [inner]; layer.length > 0;) {
    layer = [...new Set(layer.flatMap(each => holdersOf(tenant, each)))].filter(
      each => !seen.has(each),
    )
    for (const each of layer) seen.add(each)
    outers.push(...layer)
  }
  return outers
}

/** The last change of what is reached from a DRB: one of its own, or one of a DRB in it. A released one changed when it was. */
export function lastChanged(tenant: Tenant, from: DrbId): Changed | null {
  const seen = new Set<DrbId>()
  let last: Changed | null = null
  const visit = (id: DrbId): void => {
    const drb = tenant.get(id)
    if (drb === undefined || seen.has(id)) return
    seen.add(id)
    const { changed, life } = drb
    const closed = life.state === 'open' ? undefined : { at: life.at, by: life.by }
    for (const each of [changed, closed])
      if (each !== undefined && (last === null || each.at >= last.at)) last = each
    innerOf(drb).forEach(visit)
  }
  visit(from)
  return last
}
