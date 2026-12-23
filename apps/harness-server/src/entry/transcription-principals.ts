import { Service, type Context } from '@deepseek-ai/cordis'
import type { ActingForTenantPrincipal } from '@omne-harness/identity'
import type { TenantId } from '@omne-harness/legal-identity'
import type { EntryObjectModule } from '../types.ts'
import { ENTRY_COMPONENTS, transcriptionIssuerOf } from './principals.ts'

export const transcriptionPrincipalsKey = ENTRY_COMPONENTS.transcription

export abstract class TranscriptionPrincipalsService extends Service {
  constructor(ctx: Context) {
    super(ctx, transcriptionPrincipalsKey)
  }
  abstract readonly forTenant: (tenant: TenantId) => ActingForTenantPrincipal | undefined
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    transcriptionPrincipals: TranscriptionPrincipalsService
  }
}

export const transcriptionPrincipals: EntryObjectModule = {
  name: transcriptionPrincipalsKey,
  implementation: 'real',
  install(scope, env) {
    new EntryTranscriptionPrincipals(scope, transcriptionIssuerOf(env))
  },
}

class EntryTranscriptionPrincipals extends TranscriptionPrincipalsService {
  readonly forTenant: TranscriptionPrincipalsService['forTenant']
  constructor(ctx: Context, issue: TranscriptionPrincipalsService['forTenant']) {
    super(ctx)
    let active = true
    ctx.effect(
      () => () => {
        active = false
      },
      'transcription-principals.active',
    )
    this.forTenant = tenant => (active ? issue(tenant) : undefined)
  }
}
