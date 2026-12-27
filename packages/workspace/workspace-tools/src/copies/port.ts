import type { ToolExecutionContext, ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import type { CopiesArguments } from './protocol.ts'

export type CopiesAsked = Exclude<CopiesArguments, { command: 'help' }>

export const COPIES_REFUSALS = [
  'no-copy-here',
  'no-such-copy',
  'no-such-landing',
  'landing-of-others',
  'going',
  'entangled',
  'kept-no-more',
  'being-written',
  'partly-in-source',
  'landing',
  'not-built',
  'expired',
  'source-gone',
  'closed',
  'too-many',
  'no-room',
  'never-went-back',
  'no-such-step',
  'conflict',
] as const
export type CopiesRefusal = (typeof COPIES_REFUSALS)[number]

/** `value` is what the agent reads. `unknown`: it was sent, and nobody knows whether it was done. */
export type CopiesAnswer =
  | Readonly<{ kind: 'done'; value: object }>
  | Readonly<{ kind: 'refused'; reason: CopiesRefusal; detail?: string }>
  | Readonly<{ kind: 'not-permitted' }>
  | Readonly<{ kind: 'unavailable' }>
  | Readonly<{ kind: 'unknown' }>

/** The copies as the session of one call has them. Whose session it is comes from the binder, not from the model. */
export type BoundIsolatedCopies = (asked: CopiesAsked) => Promise<CopiesAnswer>

const attachments = new WeakMap<AbortSignal, BoundIsolatedCopies>()
export const isolatedCopiesOf = (
  context: Pick<ToolExecutionContext, 'signal'>,
): BoundIsolatedCopies | undefined => attachments.get(context.signal)

export function attachIsolatedCopies(
  scope: ToolExecutionScope,
  bound: BoundIsolatedCopies,
): ToolExecutionScope {
  const { context, limits } = scope
  attachments.set(context.signal, bound)
  let finished: ReturnType<ToolExecutionScope['finish']> | undefined
  return {
    context,
    limits,
    finish(exit) {
      if (finished !== undefined) return finished
      attachments.delete(context.signal)
      finished = Promise.resolve().then(() => scope.finish(exit))
      return finished
    },
  }
}
