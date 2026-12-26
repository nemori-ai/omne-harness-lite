import type { Context } from '@deepseek-ai/cordis'
import type { Principal } from '@omne-harness/access-cordis-contract'
import type { AttachedNow } from '@omne-harness/session-access'
import {
  sessionWorkPrincipalsKey,
  type MentionHost,
  type MentionRoot,
} from '@omne-harness/session-cordis-contract/cordis'
import { resourceSelections } from '../session-access/resource-selections.ts'

/** Sending waits for the check: past this what is looked at is left out, and what a person pointed at is told as not to be checked now. */
const CHECK_MS = 2_000

/** The roots a step beginning now would work in. One that cannot be used now is none a thing can be pointed at in. */
export const mentionRoots = (attached: readonly AttachedNow[] = []): readonly MentionRoot[] =>
  attached.flatMap(({ workspace, standing }, at) =>
    standing.state === 'usable'
      ? [
          {
            workspace: workspace.workspace,
            instance: workspace.instance,
            name: workspace.name,
            directory: standing.directory,
            within: workspace.subdirectory ?? null,
            isMain: at === 0,
            isWritable: workspace.writable,
          },
        ]
      : [],
  )

export const mentionHost = (ctx: Context): MentionHost => ({
  timeoutMs: CHECK_MS,
  async given({ tenant, session }, signal) {
    const principals = ctx.get(sessionWorkPrincipalsKey, false)
    if (principals === undefined) return { unavailable: 'nothing can act for the session now' }
    const issued = await principals.forSession({ actor: 'coordinator', tenant, session })
    if ('failure' in issued)
      return { unavailable: `the session cannot act: ${issued.failure.kind}` }
    const principal = issued.ok as Principal
    const read = await resourceSelections(ctx).read({ principal, tenant, session })
    if (read.kind !== 'read') return { unavailable: 'what the session works in cannot be told now' }
    return { principal, tenant, session, roots: mentionRoots(read.attached), signal }
  },
})
