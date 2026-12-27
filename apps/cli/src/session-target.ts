import type { TenantId } from '@omne-harness/public-contract'
import { tenantOption, type Option } from './command-support.ts'

export type Targeted = {
  session: string
  tenant: TenantId | undefined
  controlId: string | undefined
}

export function targeted(values: Option): Targeted | undefined {
  const tenant = tenantOption(values)
  if (tenant === null) return undefined
  return { session: values.get('--session') ?? '', tenant, controlId: values.get('--control-id') }
}

export type ModeTarget = Omit<Targeted, 'controlId'>

export const modeTarget = (values: Option): ModeTarget | undefined => {
  const target = targeted(values)
  return target === undefined ? undefined : { session: target.session, tenant: target.tenant }
}
