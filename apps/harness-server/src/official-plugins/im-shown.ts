import type { Principal } from '@omne-harness/access-cordis-contract'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import type { ImHost } from '@omne-harness/im-plugin/cordis'
import { workspaceCodec } from '@omne-harness/legal-identity'
import { officialPrincipalsKey } from '../entry/official-principals.ts'
import { workspaceTargets } from '../rows/session-access/workspace-targets.ts'

const WORK = Object.freeze({ owner: '@omne-harness/im-plugin', work: 'im-reply' })

/** What the person let be shown is asked about for their tenant; the IM by itself may open no workspace. */
export const actingFor: ImHost['actingFor'] = (ctx, tenant) => {
  const actor = ctx.get(officialPrincipalsKey)?.of('im')
  const issuer = ctx.get(principalIssuerKey)
  if (actor === undefined || issuer === undefined) return undefined
  const issued = issuer.issueActingForTenant({ actor, tenant, work: WORK })
  return 'ok' in issued ? issued.ok : undefined
}

/** Where a conversation would be that is shown this workspace, judged by Workspace at this moment. */
export const placeShown: ImHost['placeShown'] = async (ctx, { principal, tenant, shows }) => {
  const workspace = workspaceCodec.parse(shows.workspace)
  if (!workspace.ok) return { kind: 'refused' }
  const at = { tenant, workspace: workspace.value, instance: shows.instance }
  const check = await workspaceTargets(ctx)
    ?.check({ ...at, principal: principal as Principal })
    .catch(() => undefined)
  if (check === undefined || check.kind === 'unavailable') return { kind: 'unavailable' }
  if (check.kind === 'refused') return check
  return {
    kind: 'read',
    value: {
      workspace: workspace.value,
      workspaceAttachment: check.attachment,
      attached: [check.attached],
    },
  }
}
