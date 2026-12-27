import type { ToolExecutionContext, ToolExecutionScope } from '@omne-harness/tool-contract/provider'

/** What the application binds to one call, for as long as the call runs. */
export function attachments<T>() {
  const held = new WeakMap<ToolExecutionContext, T>()
  return {
    of: (context: ToolExecutionContext): T | undefined => held.get(context),
    attach(scope: ToolExecutionScope, bound: T): ToolExecutionScope {
      const { context, limits } = scope
      held.set(context, bound)
      let finished: ReturnType<ToolExecutionScope['finish']> | undefined
      return {
        context,
        limits,
        finish(exit) {
          if (finished !== undefined) return finished
          held.delete(context)
          finished = Promise.resolve().then(() => scope.finish(exit))
          return finished
        },
      }
    },
  }
}
