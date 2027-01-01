import { Service, type Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import type { TenantCalls } from './person-calls.ts'

export const tenantCallsKey = 'harnessTenantCalls'

/**
 * Calls of a tool the application makes for the person a tenant is, where no session of theirs makes it: whoever asks has settled that it may be made.
 * @owner apps/harness-server/src/rows/drb-session
 */
export class TenantCallsService extends Service {
  readonly callNowhere: TenantCalls['callNowhere']
  /** As whom such a call is made; undefined: nobody can be told now. */
  readonly principalOf: (tenant: TenantId) => unknown

  constructor(ctx: Context, calls: TenantCalls, principalOf: (tenant: TenantId) => unknown) {
    super(ctx, tenantCallsKey)
    this.callNowhere = calls.callNowhere
    this.principalOf = principalOf
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    harnessTenantCalls: TenantCallsService
  }
}
