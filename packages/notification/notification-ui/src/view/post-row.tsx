import type { NotificationSummaryBody } from '@omne-harness/notification-protocol'
import type { Reader } from '@omne-harness/shell-contract'
import { Button } from '@omne-harness/ui-kit'
import type { JSX, ReactNode } from 'react'
import type { SessionTitles } from '../model/sessions.ts'
import { notificationRowPost } from '../parts.ts'
import { useSessionTitles } from './session-titles.ts'

export type PostRowProps = Readonly<{
  entry: NotificationSummaryBody
  tenant: string
  generic: () => ReactNode
  titles: Reader<SessionTitles> | undefined
  open: ((session: string) => void) | undefined
}>

/** What an agent posted: the row every notification has, and under it whether a newer one under its replace key will
 * take its place, and the session its agent wrote in where that is another than the one its block is of. */
export function PostRow({ entry, tenant, generic, titles, open }: PostRowProps): JSX.Element {
  const session = entry.subject ?? null
  const elsewhere = session !== null && (entry.place ?? session) !== session
  const named = useSessionTitles(titles, tenant, elsewhere ? [session] : [])
  const replaceable = (entry.replaceKey ?? null) !== null && entry.marks.supersededBy === null
  return (
    <>
      {generic()}
      {elsewhere || replaceable ? (
        <p className="notification-post" {...notificationRowPost.props}>
          {elsewhere ? <Writer session={session} title={named.get(session)} open={open} /> : null}
          {elsewhere && replaceable ? ' · ' : null}
          {replaceable ? '新的一份会顶替这一份' : null}
        </p>
      ) : null}
    </>
  )
}

function Writer({
  session,
  title,
  open,
}: Readonly<{ session: string; title: string | null | undefined; open: PostRowProps['open'] }>) {
  const named = title === undefined || title === null ? '一个会话' : `「${title}」`
  return (
    <>
      {open === undefined ? (
        named
      ) : (
        <Button variant="link" size="compact" onClick={() => open(session)}>
          {named}
        </Button>
      )}
      里的 agent 写的
    </>
  )
}
