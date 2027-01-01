import type { ImExchanges } from '@omne-harness/im-contract'
import type { ToolExecutionContext, ToolExecutionScope } from '@omne-harness/tool-contract/provider'

/** Who the call acts as and for which conversation. Nothing of it comes from the model. */
export type ImCallSource = Readonly<{
  tenant: string
  /** The reference of this call as Tool names it: the message it sends is found again by it. */
  call: string | undefined
  im(): ImExchanges | undefined
  context(): Promise<Readonly<{ tenant: string; session: string }> | undefined>
}>
export type Reached = Readonly<{ im: ImExchanges; tenant: string; session: string; call: string }>
export type BoundIm = Readonly<{ reach(): Promise<Reached | 'unavailable' | 'forbidden'> }>

/** Binds a call. A context of another tenant is refused before the register is asked. */
export function bindIm(source: ImCallSource): BoundIm {
  return {
    async reach() {
      const im = source.im()
      const { call, tenant } = source
      if (im === undefined || call === undefined) return 'unavailable'
      const context = await (async () => source.context())().catch(() => undefined)
      if (context === undefined) return 'unavailable'
      return context.tenant === tenant
        ? { im, tenant, session: context.session, call }
        : 'forbidden'
    },
  }
}

const attachments = new WeakMap<AbortSignal, BoundIm>()
export const imOf = (context: Pick<ToolExecutionContext, 'signal'>): BoundIm | undefined =>
  attachments.get(context.signal)

export function attachIm(scope: ToolExecutionScope, bound: BoundIm): ToolExecutionScope {
  const { context, limits } = scope
  attachments.set(context.signal, bound)
  let finished: ReturnType<ToolExecutionScope['finish']> | undefined
  return {
    context,
    limits,
    finish(exit) {
      finished ??= Promise.resolve().then(() => {
        attachments.delete(context.signal)
        return scope.finish(exit)
      })
      return finished
    },
  }
}

export type ImReleaseSource = Readonly<{
  tenant: string
  im(): ImExchanges | undefined
  /** The conversation that asks; undefined: that cannot be told. */
  session(): Promise<string | undefined>
}>
const lent = new WeakMap<AbortSignal, ImReleaseSource>()
export const imReleaseSourceOf = (signal: AbortSignal): ImReleaseSource | undefined =>
  lent.get(signal)
/** What a release card is written from, for as long as that one description is made. */
export function lendIm(signal: AbortSignal, source: ImReleaseSource): () => void {
  lent.set(signal, source)
  return () => void lent.delete(signal)
}
