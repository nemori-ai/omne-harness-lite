import type { Context } from '@deepseek-ai/cordis'
import type { Principal } from '@omne-harness/access-cordis-contract'
import type { ImHost } from '@omne-harness/im-plugin/cordis'
import { access, workspaceCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  instanceId,
  lineOfWork,
  operationId,
  type CopyNotBuilt,
} from '@omne-harness/workspace-contract'
import { workspaceCopiesKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { tenantCallsKey } from '../rows/drb-session/tenant-calls-service.ts'
import { workspaceTargets } from '../rows/session-access/workspace-targets.ts'
import { notBuiltText } from '../rows/workspace-copies/dispatch-side.ts'

type Copies = ReturnType<ImHost['copies']>
type Laid = Awaited<ReturnType<Copies['lay']>>
type NotBegun = Extract<Laid, { kind: 'barred' }>['why']
const unknown = (said: string): Laid => ({ kind: 'unknown', said })
const AWAY = 'the workspaces are away'
const barred = (why: NotBegun, said: string): Laid => ({ kind: 'barred', why, said })

function notBuilt(refusal: CopyNotBuilt): Laid {
  const said = notBuiltText(refusal)
  const { why } = refusal
  return barred(why === 'no-room' || why === 'too-many' ? why : 'no-copies', said)
}

/** Copies are laid and let as the person the tenant is: they let it be made, and they let it go. */
export const copiesOf: ImHost['copies'] = (ctx: Context) => {
  const asPerson = (tenant: TenantId) => {
    const principal = ctx.get(tenantCallsKey, false)?.principalOf(tenant)
    return principal === undefined ? null : access<unknown>(principal, tenant)
  }
  return {
    async lay({ tenant, session, operation, name, held, ...at }) {
      const [caller, copies] = [asPerson(tenant), ctx.get(workspaceCopiesKey, false)]
      if (caller === null || copies === undefined) return unknown(AWAY)
      const workspace = workspaceCodec.parse(at.workspace)
      const [instance, line] = [instanceId(at.instance), lineOfWork(session)]
      const asked = operationId(operation)
      if (!workspace.ok || instance === null || line === null || asked === null)
        return barred('refused', 'what is shown there names no workspace')
      const built = await copies.build(caller, {
        operation: asked,
        line,
        name,
        roots: [{ workspace: workspace.value, instance, isReadOnly: false }],
        held,
      })
      if (built.kind === 'refused') return notBuilt(built.refusal)
      if (built.kind === 'unavailable') return unknown(built.diagnostic)
      if (built.kind === 'unknown') return unknown('whether the copy is laid')
      if (built.kind !== 'built') return barred('refused', `the workspace is ${built.kind}`)
      const copy = built.roots[0]?.copy
      if (copy == null) return barred('no-copies', 'no copy of the workspace was laid')
      const principal = caller.principal as Principal
      const asPlace = { principal, tenant, workspace: workspace.value, instance: copy }
      const there = await workspaceTargets(ctx)?.check(asPlace)
      if (there?.kind !== 'attachable') return unknown(`the copy is ${there?.kind ?? 'away'}`)
      const { attachment, attached } = there
      return {
        kind: 'laid',
        place: {
          workspace: workspace.value,
          workspaceAttachment: attachment,
          attached: [attached],
        },
      }
    },
    async letLand({ tenant, session }) {
      const [caller, line] = [asPerson(tenant), lineOfWork(session)]
      const copies = ctx.get(workspaceCopiesKey, false)
      if (caller === null || copies === undefined || line === null) return 'unknown'
      // Where the copy is gone, or somebody else goes on in it, there is nothing left to let.
      return (await copies.letLand(caller, line)) === 'unavailable' ? 'unknown' : 'let'
    },
  }
}
