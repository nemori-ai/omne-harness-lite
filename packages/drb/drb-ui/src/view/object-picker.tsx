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
import type { DrbChoiceListing, DrbChoices } from '../model/choices.ts'

/** What the notification page hands a picker: whose DRBs, which event type, what is picked, and how to pick. */
export type ObjectPickerSubject = Readonly<{
  tenant: string
  type: string
  picked: string | null
  pick: (subject: string) => void
}>

type Chooser = Pick<DrbChoices, 'list' | 'title'>

export type DrbObjectPickerProps = Readonly<{ choices: Chooser; subject: ObjectPickerSubject }>

const UNREAD: DrbChoiceListing = { kind: 'unavailable', reason: 'DRB 的清单读不出来。' }

function useListing(choices: Chooser, tenant: string, wanted: boolean) {
  const [listing, setListing] = useState<DrbChoiceListing | undefined>(undefined)
  useEffect(() => {
    if (!wanted) return undefined
    let live = true
    choices.list(tenant).then(
      value => live && setListing(value),
      () => live && setListing(UNREAD),
    )
    return () => {
      live = false
    }
  }, [choices, tenant, wanted])
  return listing
}

/** The title of the DRB picked once it is read; its identity where it cannot be. */
function useName(choices: Chooser, tenant: string, picked: string | null) {
  const [name, setName] = useState<Readonly<{ of: string; text: string }> | null>(null)
  useEffect(() => {
    if (picked === null) return undefined
    let live = true
    const named = (title: string | null) => live && setName({ of: picked, text: title ?? picked })
    choices.title(tenant, picked).then(named, () => named(null))
    return () => {
      live = false
    }
  }, [choices, tenant, picked])
  return name?.of === picked ? name.text : null
}

function Choosing({
  listing,
  pick,
}: Readonly<{ listing: DrbChoiceListing | undefined; pick: (drb: string) => void }>) {
  if (listing === undefined) return <LoadingState label="正在读取 DRB" />
  if (listing.kind === 'unavailable')
    return <InlineNotice tone="caution">{listing.reason}</InlineNotice>
  if (listing.choices.length === 0)
    return <InlineNotice tone="neutral">还没有在用的 DRB。</InlineNotice>
  return (
    <ChoiceList label="哪一份 DRB" value={undefined} onValueChange={pick}>
      {listing.choices.map(each => (
        <ChoiceRow
          key={each.drb}
          value={each.drb}
          label={each.label}
          {...(each.label === each.drb ? {} : { description: each.drb })}
        />
      ))}
    </ChoiceList>
  )
}

/** Names the DRB picked, or lets the person pick one in use: the DRB whose notifications they subscribe to.
 * A released one is not offered: its scope is closed and a subscription to it would be refused. */
export function DrbObjectPicker({ choices, subject }: DrbObjectPickerProps): JSX.Element | null {
  const [open, setOpen] = useState(false)
  const { tenant, picked } = subject
  const listing = useListing(choices, tenant, picked === null && open)
  const name = useName(choices, tenant, picked)
  if (picked !== null) return name === null ? null : <span>{name}</span>
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <IconButton label="挑一份 DRB" size="icon-compact">
          <AddIcon aria-hidden="true" />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent align="start">
        {open ? (
          <Choosing
            listing={listing}
            pick={drb => {
              setOpen(false)
              subject.pick(drb)
            }}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  )
}
