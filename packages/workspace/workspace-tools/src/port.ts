import type { ToolExecutionContext, ToolExecutionScope } from '@omne-harness/tool-contract/provider'

/** Where the agent wants its session to work. A directory may be one that is not an instance yet. */
export type SwitchTarget =
  | Readonly<{ kind: 'directory'; directory: string }>
  | Readonly<{ kind: 'workspace'; workspace: string }>

/** `directory`: null when it cannot be told now. `unfinished`: what is not done yet in the workspace that left. `said`: why it is refused and what to do, when the one who refused says so. `half-done`: the directory was made an instance, and the session was not switched. `unknown`: it is not known whether it was. */
export type SwitchAnswer =
  | Readonly<{
      kind: 'switched'
      directory: string | null
      associated: boolean
      unfinished: readonly string[]
    }>
  | Readonly<{ kind: 'refused'; reason: string; said?: string }>
  | Readonly<{ kind: 'half-done'; associated: string; reason: string }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
  | Readonly<{ kind: 'unknown' }>

/** What this tool needs of whoever runs it. The session and its tenant are the binder's to know. */
export type BoundWorkspaceSwitch = Readonly<{
  switch(target: SwitchTarget): Promise<SwitchAnswer>
}>

const attachments = new WeakMap<ToolExecutionContext, BoundWorkspaceSwitch>()

export function workspaceSwitchOf(context: ToolExecutionContext): BoundWorkspaceSwitch | undefined {
  return attachments.get(context)
}

export function attachWorkspaceSwitch(
  scope: ToolExecutionScope,
  bound: BoundWorkspaceSwitch,
): ToolExecutionScope {
  const { context, limits } = scope
  attachments.set(context, bound)
  let finished: ReturnType<ToolExecutionScope['finish']> | undefined
  return {
    context,
    limits,
    finish(exit) {
      if (finished !== undefined) return finished
      attachments.delete(context)
      finished = Promise.resolve().then(() => scope.finish(exit))
      return finished
    },
  }
}
