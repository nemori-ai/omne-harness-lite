import type { ToolExecutionContext, ToolExecutionScope } from '@omne-harness/tool-contract/provider'

/** Where the agent wants its session to work. A directory may be one that is not an instance yet. */
export type SwitchTarget =
  | Readonly<{ kind: 'directory'; directory: string }>
  | Readonly<{ kind: 'workspace'; workspace: string }>

/** `switched`: its `directory` is null when it cannot be told now, and `unfinished` is what is not done yet in the workspace that left. `half-done`: the directory was made an instance, and the session was not switched. `association-unknown`: the session was not switched, and nobody knows whether the directory was made an instance. `unknown`: the switch was sent and nobody knows whether it holds. `choices` are the directories a refusal leaves to pick from; `said` is why and what to do instead, when the one who refused says so. */
export type SwitchAnswer =
  | Readonly<{
      kind: 'switched'
      directory: string | null
      associated: boolean
      unfinished: readonly string[]
      /** Why nothing may be written there though it is switched to: what keeps each place, in a sentence. */
      still: readonly string[]
    }>
  | Readonly<{
      kind: 'refused'
      reason: string
      choices?: readonly string[]
      said?: Readonly<{ why: string; next: string }>
    }>
  | Readonly<{ kind: 'half-done'; associated: string; reason: string }>
  | Readonly<{ kind: 'association-unknown' }>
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
