import type { Principal } from '@omne-harness/access-cordis-contract'
import type { ImHost } from '@omne-harness/im-plugin/cordis'
import { workspaceCodec } from '@omne-harness/legal-identity'
import { workspaceTargets } from '../rows/session-access/workspace-targets.ts'

/** Where a conversation would be that is shown this workspace, judged by Workspace for whoever lets it be shown. */
export const placeShown: ImHost['placeShown'] = async (ctx, asked) => {
  const workspace = workspaceCodec.parse(asked.workspace)
  if (!workspace.ok) return { kind: 'refused' }
  const at = { ...asked, workspace: workspace.value, principal: asked.principal as Principal }
  const check = await workspaceTargets(ctx)
    ?.check(at)
    .catch(() => undefined)
  if (check === undefined || check.kind === 'unavailable') return { kind: 'unavailable' }
  if (check.kind === 'refused') return check
  const { attachment, attached } = check
  return {
    kind: 'read',
    value: { workspace: workspace.value, workspaceAttachment: attachment, attached: [attached] },
  }
}
