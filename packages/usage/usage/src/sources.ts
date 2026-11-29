import type { UsageSource } from '@omne-harness/usage-contract'
import type { UsageSources } from '@omne-harness/usage-cordis-contract'

/** The sources and how one is put: the answer takes back that registration only. */
export type UsageSourceRegistry<P> = UsageSources<P> &
  Readonly<{ register(source: UsageSource<P>): () => void }>

/** The sources held in memory, for a use without the registry: a name two sources share is no source until one leaves. */
export function createUsageSources<P>(): UsageSourceRegistry<P> {
  let held: readonly Readonly<{ source: UsageSource<P> }>[] = []
  return {
    register(source) {
      const mine = { source }
      held = [...held, mine]
      return () => {
        held = held.filter(each => each !== mine)
      }
    },
    current() {
      const sources = [...new Set(held.map(each => each.source))]
      const shared = sources.find(source =>
        sources.some(other => other !== source && other.name === source.name),
      )
      return shared === undefined
        ? { kind: 'read', sources }
        : { kind: 'unreadable', what: shared.name, why: 'two sources share this name' }
    },
  }
}
