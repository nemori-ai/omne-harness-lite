import type { Reader } from '@omne-harness/shell-contract'
import { useCallback, useSyncExternalStore, type ReactNode } from 'react'
import { filesOf, filesSaid, givenFile, type PlacesReader } from '../model/file-target.ts'
import { toolFilesCall } from '../parts.ts'
import type { ToolCallSubject } from './code-card.tsx'

/** The tool whose calls say, folded too, which file of which workspace they are on. */
export const FILES_TOOL = 'Files'

const UNREAD = { kind: 'unread' } as const

/** The conversation's own row of the call, with the files it is on under it. */
export function FilesCall({
  places,
  tenant,
  subject,
  generic,
}: {
  readonly places: Reader<PlacesReader>
  readonly tenant: string
  readonly subject: ToolCallSubject
  readonly generic: () => ReactNode
}) {
  const reader = useSyncExternalStore(places.subscribe, places.get)
  const { session } = subject
  const subscribe = useCallback(
    (listener: () => void) => reader?.subscribe(tenant, session, listener) ?? (() => undefined),
    [reader, tenant, session],
  )
  const attached = useSyncExternalStore(subscribe, () => reader?.read(tenant, session) ?? UNREAD)
  const files = filesOf(subject.arguments, subject.result)
  const said = filesSaid(files, attached)
  // The line of the call says its file as it was given already.
  if (files.length === 0 || said === givenFile(subject.arguments)) return generic()
  return (
    <div className="omne-process-stack" {...toolFilesCall.props}>
      {generic()}
      <p className="omne-process-note" title={files.join('\n')}>
        {said}
      </p>
    </div>
  )
}
