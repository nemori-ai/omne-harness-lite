import { Service, type Context } from '@deepseek-ai/cordis'
import type { ActingForTenantPrincipal } from '@omne-harness/identity'
import type { TenantId } from '@omne-harness/legal-identity'
import type { EntryEnv, EntryObjectModule } from '../types.ts'

type Issue = (tenant: TenantId) => ActingForTenantPrincipal | undefined

/** Issues the principal of one fixed work for a tenant that no session asked for; it takes a tenant and nothing else. */
export abstract class TenantWorkPrincipalsService extends Service {
  abstract readonly forTenant: Issue
}

export function tenantWorkEntry(
  key: string,
  issuerOf: (env: EntryEnv) => Issue,
): EntryObjectModule {
  class EntryTenantWork extends TenantWorkPrincipalsService {
    readonly forTenant: Issue
    constructor(ctx: Context, issue: Issue) {
      super(ctx, key)
      let active = true
      ctx.effect(
        () => () => {
          active = false
        },
        `${key}.active`,
      )
      this.forTenant = tenant => (active ? issue(tenant) : undefined)
    }
  }
  return {
    name: key,
    implementation: 'real',
    install(scope, env) {
      new EntryTenantWork(scope, issuerOf(env))
    },
  }
}
