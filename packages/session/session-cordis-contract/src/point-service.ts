import { Service, type Context } from '@deepseek-ai/cordis'
import {
  declare,
  deployment,
  type Contract,
  type Entry,
  type Instance,
  type Scope,
} from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { TenantId } from '@omne-harness/legal-identity'

/** The scope a point is read in for the tenant whose session asks. */
export type ScopeOf = (tenant: TenantId) => Scope

function entryOf(point: string, key: string, item: object, by: Instance): Entry {
  const digest = `${key}@${by.fiber}#${by.generation}`
  return { point, key, id: '', scope: deployment, rank: 0, digest, item, lock: true }
}

/** A point the service declares: what it puts is for the whole deployment, locked, an effect of the caller. */
export abstract class PointService extends Service {
  protected readonly tree: DynamisService
  protected readonly scopeOf: ScopeOf
  protected constructor(ctx: Context, provide: string, contract: Contract, scopeOf: ScopeOf) {
    super(ctx, provide)
    this.tree = ctx.get(dynamisKey) as DynamisService
    this.tree.put([declare(contract)])
    this.scopeOf = scopeOf
  }

  protected putItem(point: string, key: string, item: object): void {
    const { tree } = this
    this.ctx.effect(() => tree.put(by => [entryOf(point, key, item, by)]), `${point}.register`)
  }
}
