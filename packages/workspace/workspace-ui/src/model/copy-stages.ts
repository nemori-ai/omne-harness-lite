import type { WorkspaceCopyBody } from '@omne-harness/workspace-protocol'

const kindOf = ({ stage }: WorkspaceCopyBody): string =>
  typeof stage === 'string' ? stage : stage.kind

export const isClosed = (copy: WorkspaceCopyBody): boolean => kindOf(copy) === 'closed'

export const isBeingWritten = (copy: WorkspaceCopyBody): boolean => kindOf(copy) === 'writing'

export const isUnderWay = (copy: WorkspaceCopyBody): boolean =>
  kindOf(copy) !== 'done' && !isClosed(copy)
