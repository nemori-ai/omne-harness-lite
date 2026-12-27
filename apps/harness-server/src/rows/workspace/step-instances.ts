import type { Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import type { ToolCallDirectory } from '@omne-harness/tool-contract'

export type StepInstance = Readonly<{ workspace: string; instance: string; name: string }>
/** Where a session works at the step that begins, and as whom. */
export type StepInstances = Readonly<{
  principal: unknown
  instances: readonly StepInstance[]
  /** What a tool call made now would be pinned to. */
  directory: ToolCallDirectory | undefined
}>

type Holder = {
  /** Mounted by whoever works that directory out. Null: it cannot be told now. */
  read: (tenant: TenantId, session: SessionId) => Promise<StepInstances | null>
}

const NOBODY: Holder['read'] = async () => null
const holders = new WeakMap<Context, Holder>()

function holderOf(ctx: Context): Holder {
  const holder = holders.get(ctx.root) ?? { read: NOBODY }
  holders.set(ctx.root, holder)
  return holder
}

export const stepInstancesOf =
  (ctx: Context): Holder['read'] =>
  (tenant, session) =>
    holderOf(ctx).read(tenant, session)

export function mountStepInstances(ctx: Context, read: Holder['read']): void {
  ctx.effect(() => {
    const holder = holderOf(ctx)
    holder.read = read
    return () => {
      if (holder.read === read) holder.read = NOBODY
    }
  }, 'workspace.step-instances')
}
