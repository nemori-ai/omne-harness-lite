import type { Calling, DrbId, DrbServices, PortRead, TenantId } from '@omne-harness/drb-contract'
import type { ToolExecutionContext, ToolExecutionScope } from '@omne-harness/tool-contract/provider'

/** What one call of the DRB tool needs, given by the binding. Who acts comes from the call; the model cannot give it. */
export type DrbCallSource = Readonly<{
  tenant: TenantId
  /** Who asks, as the DRB services judge what it may see and do. */
  principal: unknown
  /** The verified agent the records name and the session this call started in; denied when the call is not a session's agent. */
  caller(): Promise<DrbCaller>
  /** This tool call's own identity: the request key of a change it asks the session for. */
  call: string
  /** The application services of DRB, read at each call; undefined when they cannot be had now. */
  services(): DrbServices | undefined
  calling?: Calling
  /** The DRB the session of this call has selected now: null when it uses none. A fact of the session. */
  selected(): Promise<PortRead<DrbId | null>>
}>

export type DrbCaller =
  | Readonly<{ kind: 'caller'; agent: string; session: string }>
  | Readonly<{ kind: 'denied' }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

const attachments = new WeakMap<AbortSignal, DrbCallSource>()

export function drbSourceOf(
  context: Pick<ToolExecutionContext, 'signal'>,
): DrbCallSource | undefined {
  return attachments.get(context.signal)
}

export function attachDrbReleaseSource(signal: AbortSignal, source: DrbCallSource): () => void {
  attachments.set(signal, source)
  return () => {
    if (attachments.get(signal) === source) attachments.delete(signal)
  }
}

export function attachDrbSource(
  scope: ToolExecutionScope,
  source: DrbCallSource,
): ToolExecutionScope {
  const context = scope.context
  attachments.set(context.signal, source)
  let finished: ReturnType<ToolExecutionScope['finish']> | undefined
  return {
    context,
    limits: scope.limits,
    finish(exit) {
      if (finished !== undefined) return finished
      if (attachments.get(context.signal) === source) attachments.delete(context.signal)
      finished = Promise.resolve().then(() => scope.finish(exit))
      return finished
    },
  }
}
