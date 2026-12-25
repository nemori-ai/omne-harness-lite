import type { GuidedWorkspace, WorkspaceGuidance } from '../src/index.ts'

type Attached = Omit<Extract<GuidedWorkspace, { state: 'attached' }>, 'state' | 'name'>
/** What is read of these workspaces, the main one first, each by the name of its root. */
export const guided = (...workspaces: readonly Attached[]): WorkspaceGuidance => ({
  workspaces: workspaces.map(each => ({
    state: 'attached',
    name: each.root.split('/').at(-1) || each.root,
    ...each,
  })),
})
