import type { Context } from '@deepseek-ai/cordis'
import { sessionKey } from '@omne-harness/session-cordis-contract/cordis'
import { tenantPermissionDeclarations } from '../../entry/permission-declarations.ts'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { createSessionDenials, type SessionDenials } from './session-denials.ts'

/** What a person decided enters the session as the person's input does: through intake. */
export function sessionDenialsOf(ctx: Context): SessionDenials {
  const intake = ctx.intercept(sessionKey, { caller: 'intake' })
  return createSessionDenials({
    declarations: tenant => tenantPermissionDeclarations(ctx, tenant),
    readWork: sessionWorkReaderOf(ctx),
    change: (actor, operation, declaration) =>
      intake.get(sessionKey, false)?.management.change({ ...actor, operation, declaration }),
  })
}
