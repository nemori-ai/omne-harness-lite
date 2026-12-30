import { ENTRY_COMPONENTS, searchRewordingIssuerOf } from './principals.ts'
import { tenantWorkEntry, type TenantWorkPrincipalsService } from './tenant-work-principals.ts'

export const searchRewordingPrincipalsKey = ENTRY_COMPONENTS.searchRewording

declare module '@deepseek-ai/cordis' {
  interface Context {
    searchRewordingPrincipals: TenantWorkPrincipalsService
  }
}

export const searchRewordingPrincipals = tenantWorkEntry(
  searchRewordingPrincipalsKey,
  searchRewordingIssuerOf,
)
