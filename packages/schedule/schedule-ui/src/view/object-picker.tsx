import { readTenantText } from '@omne-harness/public-contract'
import type { ScheduleProtocol } from '@omne-harness/schedule-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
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
import { useEffect, useState, type JSX } from 'react'
import { readOnce, type Reading } from '../model/reading.ts'
import type { ScheduleCard, Succeeded } from '../model/words.ts'

type Client = ClientOf<ScheduleProtocol>

/** What the notification page hands a picker: whose schedules, which event type, what is picked, and how to pick. */
export type ObjectPickerSubject = Readonly<{
  tenant: string
  type: string
  picked: string | null
  pick: (subject: string) => void
}>

export type ScheduleObjectPickerProps = Readonly<{ client: Client; subject: ObjectPickerSubject }>

const LIMIT = 100

function useListing(
  client: Client,
  tenant: string,
  wanted: boolean,
): Reading<Succeeded<'list-schedules'>> | null {
  const [listing, setListing] = useState<Reading<Succeeded<'list-schedules'>> | null>(null)
  useEffect(() => {
    if (!wanted) return undefined
    let live = true
    const id = readTenantText(tenant)
    if (id === undefined) {
      setListing({ kind: 'unreadable', reason: 'not-sent' })
      return undefined
    }
    void readOnce<Succeeded<'list-schedules'>>(() =>
      client['list-schedules']({
        tenant: id,
        control: null,
        terminal: false,
        cursor: null,
        limit: LIMIT,
      }),
    ).then(value => live && setListing(value))
    return () => {
      live = false
    }
  }, [client, tenant, wanted])
  return listing
}

const nameOf = (card: ScheduleCard) => card.label ?? card.schedule

function Choosing({
  listing,
  pick,
}: Readonly<{
  listing: Reading<Succeeded<'list-schedules'>> | null
  pick: (schedule: string) => void
}>) {
  if (listing === null || listing.kind === 'reading') return <LoadingState label="读取安排" />
  if (listing.kind !== 'read')
    return <InlineNotice tone="caution">安排的清单读不出来。</InlineNotice>
  if (listing.value.items.length === 0)
    return <InlineNotice tone="neutral">还没有安排。</InlineNotice>
  return (
    <ChoiceList label="哪一份安排" value={undefined} onValueChange={pick}>
      {listing.value.items.map(each => (
        <ChoiceRow key={each.schedule} value={each.schedule} label={nameOf(each)} />
      ))}
    </ChoiceList>
  )
}

/** Names the schedule picked, or lets the person pick one: the schedule whose Jobs or reminders they subscribe to.
 * A card of the list says no use, so every schedule of the tenant is offered for both types. */
export function ScheduleObjectPicker({ client, subject }: ScheduleObjectPickerProps): JSX.Element {
  const [open, setOpen] = useState(false)
  const named = subject.picked !== null
  const listing = useListing(client, subject.tenant, named || open)
  if (named) {
    const known = listing?.kind === 'read' ? listing.value.items : []
    const card = known.find(each => each.schedule === subject.picked)
    return <span>{card === undefined ? subject.picked : nameOf(card)}</span>
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <IconButton label="挑一份安排" size="icon-compact">
          <AddIcon aria-hidden="true" />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent align="start">
        {open ? (
          <Choosing
            listing={listing}
            pick={schedule => {
              setOpen(false)
              subject.pick(schedule)
            }}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  )
}
