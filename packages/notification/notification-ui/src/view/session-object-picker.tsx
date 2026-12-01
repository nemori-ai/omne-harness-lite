import type { Reader } from '@omne-harness/shell-contract'
import {
  AddIcon,
  ChoiceList,
  ChoiceRow,
  IconButton,
  InlineNotice,
  LoadingState,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@omne-harness/ui-kit'
import { useEffect, useState, useSyncExternalStore, type JSX } from 'react'
import type { NotificationSessionListing, NotificationSessionPicker } from '../model/sessions.ts'
import type { ObjectPickerSubject } from '../points.ts'

export type SessionObjectPickerProps = Readonly<{
  sessions: Reader<NotificationSessionPicker>
  subject: ObjectPickerSubject
}>

function useListing(
  picker: NotificationSessionPicker | undefined,
  tenant: string,
  wanted: boolean,
): NotificationSessionListing | null {
  const [listing, setListing] = useState<NotificationSessionListing | null>(null)
  useEffect(() => {
    if (picker === undefined || !wanted) return undefined
    let live = true
    picker.list(tenant).then(
      value => live && setListing(value),
      () => live && setListing({ kind: 'unavailable', reason: '会话的清单读不出来。' }),
    )
    return () => {
      live = false
    }
  }, [picker, tenant, wanted])
  return listing
}

function Choosing({
  listing,
  subject,
}: { listing: NotificationSessionListing | null } & Pick<SessionObjectPickerProps, 'subject'>) {
  if (listing === null) return <LoadingState label="正在读取会话" />
  if (listing.kind === 'unavailable')
    return <InlineNotice tone="caution">{listing.reason}</InlineNotice>
  if (listing.sessions.length === 0) return <InlineNotice tone="neutral">还没有会话。</InlineNotice>
  return (
    <ChoiceList label="哪个会话" value={undefined} onValueChange={subject.pick}>
      {listing.sessions.map(each => (
        <ChoiceRow key={each.session} value={each.session} label={each.label} />
      ))}
    </ChoiceList>
  )
}

/** Names the session picked, or lets the person pick one session: the agent whose posts they subscribe to, or that they set a ceiling for. */
export function SessionObjectPicker({
  sessions,
  subject,
}: SessionObjectPickerProps): JSX.Element | null {
  const picker = useSyncExternalStore(
    listener => sessions.subscribe(listener),
    () => sessions.get(),
  )
  const [open, setOpen] = useState(false)
  const named = subject.picked !== null
  const listing = useListing(picker, subject.tenant, named || open)
  if (picker === undefined) return named ? <span>一个会话</span> : null
  if (named) {
    if (listing === null) return null
    const label =
      listing.kind === 'listed'
        ? listing.sessions.find(each => each.session === subject.picked)?.label
        : undefined
    return <span>{label ?? (listing.kind === 'listed' ? '已不在的会话' : '一个会话')}</span>
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <IconButton label="挑一个会话" size="icon-compact">
          <AddIcon aria-hidden="true" />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent align="start">
        {open ? (
          <Choosing
            listing={listing}
            subject={{
              ...subject,
              pick: session => {
                setOpen(false)
                subject.pick(session)
              },
            }}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  )
}
