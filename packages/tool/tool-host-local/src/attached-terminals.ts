import {
  withinScope,
  type AttachedTerminal,
  type FilesScope,
  type TerminalRef,
} from '@omne-harness/execution-environment-contract'
import type { ToolCallRoot } from '@omne-harness/tool-contract'
import { ownerOf } from '@omne-harness/tool-contract/provider'
import { HOST_PATHS } from './host-paths.ts'

type OpenedAmong = readonly Readonly<{ workspace: Readonly<{ instance: string; root: string }> }>[]

const isOpenedAmong = (value: unknown): value is OpenedAmong =>
  Array.isArray(value) &&
  value.every(
    ({ workspace } = {}) =>
      typeof workspace?.instance === 'string' && typeof workspace.root === 'string',
  )

function openedAmong(text: string | undefined): OpenedAmong | undefined {
  if (text === undefined) return []
  try {
    const read: unknown = JSON.parse(text)
    return isOpenedAmong(read) ? read : undefined
  } catch {
    return undefined
  }
}

/** The retained terminals of one call: which of them it may send a command to. `standing` are the roots its tenant may work in now. */
export function attachedTerminals(
  standing: readonly ToolCallRoot[],
  scope: FilesScope | undefined,
) {
  const attached: AttachedTerminal[] = []
  const find = ({ id }: TerminalRef) => attached.find(({ terminal }) => terminal.id === id)
  const workspaces = standing.flatMap(({ workspace }) =>
    workspace === null
      ? []
      : [{ workspace: { instance: workspace.instance, root: workspace.root } }],
  )

  /** Whether the workspace it was opened in is none this call may work in, or is not known. */
  function isLost(ref: TerminalRef): boolean {
    const terminal = find(ref)
    if (terminal === undefined) return false
    const among = openedAmong(terminal.openedWith)
    if (among === undefined) return true
    const owner = ownerOf(among, terminal.startedIn, HOST_PATHS)?.workspace
    return (
      owner !== undefined &&
      !workspaces.some(({ workspace }) => workspace.instance === owner.instance)
    )
  }

  return {
    /** What is kept with a terminal this call opens. */
    openedWith: workspaces.length === 0 ? {} : { openedWith: JSON.stringify(workspaces) },
    attached: (terminal: AttachedTerminal) => void attached.push(terminal),
    isLost,
    takesCommands(ref: TerminalRef): boolean {
      const startedIn = find(ref)?.startedIn
      const isWritable =
        scope === undefined ||
        startedIn === undefined ||
        withinScope(scope, 'write', startedIn, HOST_PATHS)
      return isWritable && !isLost(ref)
    },
  }
}
