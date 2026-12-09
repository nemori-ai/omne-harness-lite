import { type Context, Service } from '@deepseek-ai/cordis'

/** The tenants registered while the server runs, told as they come; a telling that is missed is not made up for. */
export type TenantRegistrations = Readonly<{
  subscribe(listener: (tenant: string) => void): () => void
}>

export abstract class TenantRegistrationsService extends Service implements TenantRegistrations {
  static readonly provide = 'tenantRegistrations'
  constructor(ctx: Context) {
    super(ctx, TenantRegistrationsService.provide)
  }
  abstract readonly subscribe: TenantRegistrations['subscribe']
}

export const tenantRegistrationsKey = TenantRegistrationsService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    tenantRegistrations: TenantRegistrationsService
  }
}
