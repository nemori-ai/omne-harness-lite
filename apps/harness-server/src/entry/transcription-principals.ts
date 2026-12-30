import { ENTRY_COMPONENTS, transcriptionIssuerOf } from './principals.ts'
import { tenantWorkEntry, type TenantWorkPrincipalsService } from './tenant-work-principals.ts'

export const transcriptionPrincipalsKey = ENTRY_COMPONENTS.transcription
export type TranscriptionPrincipalsService = TenantWorkPrincipalsService

declare module '@deepseek-ai/cordis' {
  interface Context {
    transcriptionPrincipals: TranscriptionPrincipalsService
  }
}

export const transcriptionPrincipals = tenantWorkEntry(
  transcriptionPrincipalsKey,
  transcriptionIssuerOf,
)
