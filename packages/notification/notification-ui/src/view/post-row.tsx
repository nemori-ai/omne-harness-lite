import type { NotificationSummaryBody } from '@omne-harness/notification-protocol'
import { readTenantText } from '@omne-harness/public-contract'
import type { Reader } from '@omne-harness/shell-contract'
import { Button } from '@omne-harness/ui-kit'
import { useEffect, useState, useSyncExternalStore, type JSX, type ReactNode } from 'react'
import type { SessionTitles } from '../model/sessions.ts'
import { notificationRowPost } from '../parts.ts'

const NONE: Reader<SessionTitles> = { get: () => undefined, subscribe: () => () => {} }

/** The title of a session as the assembly lends it; null while it is not read, untitled, or cannot be read. */
export function useSessionTitle(
  titles: Reader<SessionTitles> | undefined,
  tenant: string,
  session: string | null,
): string | null {
  const source = useSyncExternalStore((titles ?? NONE).subscribe, (titles ?? NONE).get)
  const [known, setKnown] = useState<Readonly<{ session: string; title: string | null }>>()
  useEffect(() => {
    const id = readTenantText(tenant)
    if (source === undefined || session === null || id === undefined) return undefined
    let gone = false
    source.read(id, [session]).then(
      read => gone || setKnown({ session, title: read.get(session) ?? null }),
      () => undefined,
    )
    return () => {
      gone = true
    }
  }, [source, tenant, session])
  return known !== undefined && known.session === session ? known.title : null
}

export type PostRowProps = Readonly<{
  entry: NotificationSummaryBody
  tenant: string
  generic: () => ReactNode
  titles: Reader<SessionTitles> | undefined
  open: ((session: string) => void) | undefined
}>

/** What an agent posted: the row every notification has, and under it the session its agent wrote in, which opens
 * that session, and whether a newer one under its replace key will take its place. */
export function PostRow({ entry, tenant, generic, titles, open }: PostRowProps): JSX.Element {
  const session = entry.subject ?? null
  const title = useSessionTitle(titles, tenant, session)
  const named = title === null ? '一个会话' : `「${title}」`
  const replaceable = (entry.replaceKey ?? null) !== null && entry.marks.supersededBy === null
  return (
    <>
      {generic()}
      <p className="notification-post" {...notificationRowPost.props}>
        {session === null || open === undefined ? (
          named
        ) : (
          <Button variant="link" size="compact" onClick={() => open(session)}>
            {named}
          </Button>
        )}
        里的 agent 写的
        {replaceable ? ' · 新的一份会顶替这一份' : null}
      </p>
    </>
  )
}
