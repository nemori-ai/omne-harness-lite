import { InlineNotice } from '@omne-harness/ui-kit'
import type { Reader } from '@omne-harness/shell-contract'
import { useCallback, useSyncExternalStore } from 'react'
import { pathBelow, ROOT } from '../model/file-identity.ts'
import type { OpenNow } from '../model/open-file.ts'
import type { Attached, AttachedPlace, AttachedReader } from '../ports.ts'

const UNREAD = { kind: 'unread' } as const

/** Whether the session has the place of an open file now; null while that is not known. */
export function standsIn(
  attached: Attached,
  { within, path }: OpenNow,
): 'attached' | 'gone' | null {
  if (attached.kind === 'unread' || attached.kind === 'unreadable') return null
  if (attached.kind !== 'attached') return 'gone'
  const { workspace, instance } = within.at
  const has = (place: AttachedPlace): boolean =>
    place.workspace === workspace &&
    place.instance === instance &&
    path.startsWith(pathBelow(place.subdirectory ?? ROOT, ''))
  return attached.places.some(has) ? 'attached' : 'gone'
}

/** Stands with an open file: it stays when its workspace is taken away and says so, and once there are several it says which it is of. */
export function StillAttached({
  attached,
  now,
}: Readonly<{ attached: Reader<AttachedReader>; now: () => OpenNow }>) {
  const reader = useSyncExternalStore(attached.subscribe, attached.get)
  const { scope, session } = now().within.from
  const subscribe = useCallback(
    (listener: () => void) => reader?.subscribe(scope, session, listener) ?? (() => undefined),
    [reader, scope, session],
  )
  const read = useSyncExternalStore(subscribe, () => reader?.read(scope, session) ?? UNREAD)
  const file = now()
  const { name, isNamed } = file.within
  const stands = standsIn(read, file)
  if (stands === 'gone')
    return (
      <InlineNotice tone="neutral" role="status">
        <p>{`这个工作区已经拿掉：「${name}」不再挂在这个会话上。开着的文件和没存的字都还在。`}</p>
      </InlineNotice>
    )
  const isOneOfSeveral = read.kind === 'attached' && read.places.length > 1
  return stands === 'attached' && isOneOfSeveral && !isNamed ? (
    <p className="workspace-file-of">{`在「${name}」里`}</p>
  ) : null
}
