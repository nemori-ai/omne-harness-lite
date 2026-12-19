import { Service, type Context } from '@deepseek-ai/cordis'
import { noArguments, referenceAdmissionCheck } from '@omne-harness/authorization'
import type { PrincipalVerifier, TenantStandingSource } from '@omne-harness/identity'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { DeclarationState, DeclarationStateRead } from '../../entry/permission-declarations.ts'
import type {
  CurrentPermissionRead,
  CurrentPermissionSource,
  ToolPermissionAction,
} from '../authorization/current-tool-permission.ts'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'
import { capturedInquirySchema } from './permission-inquiry.ts'

type Options = Readonly<{
  identity: Readonly<{ verifier: PrincipalVerifier; standing: TenantStandingSource }>
  runtime(tenant: string): Promise<
    | Readonly<{
        permissionBasis: CurrentPermissionSource | undefined
        declarationState?: DeclarationStateRead
      }>
    | undefined
  >
}>

function snapshot(input: ToolPermissionAction): ToolPermissionAction {
  const { principal, tenant, ...data } = input
  return { ...structuredClone(data), principal, tenant }
}
const unavailable = (): CurrentPermissionRead => ({
  request: null,
  reading: { kind: 'unavailable', sourceRef: 'harness.current-permission' },
})

export class CurrentPermissionService extends Service implements CurrentPermissionSource {
  static readonly provide = 'currentToolPermission'
  readonly readCurrent: CurrentPermissionSource['readCurrent']
  /** Where the declaration of the capability an action names stands, as the governance of its tenant tells it now. */
  readonly declarationState: (input: ToolPermissionAction) => Promise<DeclarationState>

  constructor(ctx: Context, options: Options) {
    super(ctx, CurrentPermissionService.provide)
    let active = true
    ctx.effect(
      () => () => {
        active = false
      },
      'governance.current-permission',
    )
    const admission = referenceAdmissionCheck({ ...options.identity, permits: null })
    const runtimeFor = async (input: ToolPermissionAction) => {
      if (!active) return undefined
      const who = sessionWorkOf(input.principal, input.tenant)
      const tenant = tenantCodec.encode(input.tenant)
      if (who === undefined || !tenant.ok) return undefined
      const checked = await admission.check({
        access: { principal: input.principal, tenant: input.tenant },
        operation: { owner: 'permissions', name: 'read-current' },
        target: { owner: 'session', kind: 'session', key: who.session },
        arguments: noArguments(),
        requires: [],
        permit: null,
      })
      if (!active || checked.kind !== 'allowed') return undefined
      const runtime = await options.runtime(tenant.value)
      return active ? runtime : undefined
    }
    this.declarationState = async raw => {
      try {
        const runtime = await runtimeFor(snapshot(raw))
        if (runtime === undefined) return { kind: 'unreadable' }
        if (runtime.declarationState === undefined) return { kind: 'unsupported' }
        const state = await runtime.declarationState({ ...raw.capability })
        return active ? state : { kind: 'unreadable' }
      } catch {
        return { kind: 'unreadable' }
      }
    }
    this.readCurrent = async raw => {
      try {
        const input = { ...snapshot(raw), inquiry: capturedInquirySchema.parse(raw.inquiry) }
        const runtime = await runtimeFor(input)
        if (runtime?.permissionBasis === undefined) return unavailable()
        const result = await runtime.permissionBasis.readCurrent(input)
        return active ? result : unavailable()
      } catch {
        return unavailable()
      }
    }
  }
}
export const currentToolPermissionKey = CurrentPermissionService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    currentToolPermission: CurrentPermissionService
  }
}
