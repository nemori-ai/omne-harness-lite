import type { CopyNews } from '@omne-harness/workspace-contract'
import { workspaceText } from '../gate.ts'
import type { WorkspaceStore } from '../store.ts'

type Command = Readonly<{ workspace?: string; copy?: string; source?: string }>
const COPIES_REMEMBERED = 5_000

/** The store, with each commit to copies and landings told to whoever listens here. */
export function withCopyNews(
  store: WorkspaceStore,
): Readonly<{ store: WorkspaceStore; news: CopyNews }> {
  const listeners = new Map<object, Readonly<{ workspace: string; changed: () => void }>>()
  const workspaces = new Map<string, string>()

  const learn = (instance: string, workspace: string): void => {
    workspaces.set(instance, workspace)
    const [oldest] = workspaces.keys()
    if (workspaces.size > COPIES_REMEMBERED) workspaces.delete(oldest!)
  }

  async function workspaceOf({ workspace, copy, source }: Command): Promise<string | null> {
    if (workspace !== undefined) return workspace
    const known = workspaces.get(copy ?? '') ?? workspaces.get(source ?? '')
    if (known !== undefined || copy === undefined) return known ?? null
    const read = await store.copy(copy).catch(() => null)
    if (read?.kind !== 'read' || read.value === null) return null
    learn(copy, read.value.workspace)
    learn(read.value.origin.source, read.value.workspace)
    return read.value.workspace
  }

  function tell(workspace: string | null): void {
    for (const each of listeners.values())
      if (workspace === null || each.workspace === workspace) each.changed()
  }

  return {
    store: {
      ...store,
      async onCopies(script, command) {
        const answer = await store.onCopies(script, command)
        if (listeners.size > 0 && answer.kind !== 'rolled-back')
          void workspaceOf(command as Command).then(tell)
        return answer
      },
    },
    news: {
      subscribe(workspace, changed) {
        const text = workspaceText(workspace)
        if (text === null) return () => undefined
        const own = {}
        listeners.set(own, { workspace: text, changed })
        return () => void listeners.delete(own)
      },
      changedElsewhere: () => tell(null),
    },
  }
}
