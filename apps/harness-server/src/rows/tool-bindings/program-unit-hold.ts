import type { PrincipalVerifier } from '@omne-harness/identity'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import { holdSessionUnit } from '../session-storage/unit-holds.ts'
import { verifySessionWork } from '../tool-runtime/session-work.ts'

/** A program asks its session at each call, also after the Run that started it has ended. The unit of that
 *  session stays in this process until the execution of the program finishes, on every way it finishes. */
export function holdingSessionUnit(
  verifier: () => PrincipalVerifier | undefined,
  input: Readonly<{ principal: unknown; tenant: TenantId }>,
  scope: ToolExecutionScope,
  hold: typeof holdSessionUnit = holdSessionUnit,
): ToolExecutionScope {
  const tenant = tenantCodec.encode(input.tenant)
  if (!tenant.ok) return scope
  const held = verifySessionWork(verifier(), input.principal, input.tenant).then(work =>
    work.kind === 'session' ? hold({ tenant: tenant.value, session: work.session }) : undefined,
  )
  let finished: ReturnType<ToolExecutionScope['finish']> | undefined
  return {
    context: scope.context,
    limits: scope.limits,
    finish(exit) {
      finished ??= (async () => {
        try {
          return await scope.finish(exit)
        } finally {
          ;(await held)?.()
        }
      })()
      return finished
    },
  }
}
