import type { DrbMemberViewBody, DrbOperationBody } from '@omne-harness/drb-protocol'
import {
  Ago,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FactList,
  FactRow,
  IconButton,
  InlineNotice,
  MoreIcon,
  OpenIcon,
  StateWord,
} from '@omne-harness/ui-kit'
import { encodeInstant } from '@omne-harness/utc-instant'
import type { JSX } from 'react'
import { availabilityText, changesWord, operationLabel, unaskedText } from '../model/words.ts'

export type MemberLineProps = Readonly<{
  member: DrbMemberViewBody
  /** False on a released DRB: its members are drawn with nothing to do on them. */
  canWork: boolean
  /** Whether the person who reads follows this member. */
  followed: boolean
  /** What became of the last follow or unfollow asked here, when it was not simply done. */
  told: string | null
  /** Where the condition this member misses is met; undefined when the assembly gives no place for its kind. */
  place: (() => void) | undefined
  onChoose: (operation: DrbOperationBody) => void
  onFollow: (follow: boolean) => void
  onNote: () => void
}>

/** One member as a person reads it: what it is, how it is now, whether its changes can be followed, and what can be done. */
export function MemberLine(props: MemberLineProps): JSX.Element {
  const { member, canWork, followed, told } = props
  const { resolved } = member
  const { name, purpose } = member.member.role
  const what =
    resolved.state === 'found'
      ? `${resolved.title}：${resolved.describe}`
      : resolved.state === 'not-found'
        ? '找不到它，或你看不到它'
        : unaskedText(resolved.reason)
  return (
    <>
      <FactList aria-label={`成员 ${name}`}>
        <FactRow term={name}>{purpose === '' ? what : `${purpose} · ${what}`}</FactRow>
        {member.availability.state === 'ready' ? null : (
          <FactRow term="此刻">
            <Availability availability={member.availability} place={props.place} />
          </FactRow>
        )}
        <FactRow term="变化">
          <Changes member={member} followed={followed} />
        </FactRow>
        {canWork ? (
          <FactRow term="能做">
            <Doing {...props} />
          </FactRow>
        ) : null}
      </FactList>
      {told === null ? null : <InlineNotice tone="caution">{told}</InlineNotice>}
    </>
  )
}

function Availability({
  availability,
  place,
}: Readonly<{ availability: DrbMemberViewBody['availability']; place: MemberLineProps['place'] }>) {
  const text = availabilityText(availability)
  const known =
    availability.state === 'unavailable' || availability.state === 'basis-unavailable'
      ? availability.lastKnown
      : undefined
  return (
    <>
      {availability.state === 'unavailable' ? <StateWord state="unavailable" /> : null}
      {text}
      {known === undefined ? null : (
        <>
          ；最后一次核实是
          {known.state === 'missing' ? (
            '缺条件'
          ) : (
            <StateWord state={known.state === 'ready' ? 'available' : 'unavailable'} />
          )}
          {' · '}
          <Ago at={encodeInstant(known.at)} />
        </>
      )}
      {availability.state !== 'missing' || place === undefined ? null : (
        <IconButton label="去补上" size="icon-compact" onClick={place}>
          <OpenIcon aria-hidden="true" />
        </IconButton>
      )}
    </>
  )
}

function Changes({ member, followed }: Readonly<{ member: DrbMemberViewBody; followed: boolean }>) {
  const { changes } = member
  const standing = changes.state === 'observable' ? changes.standing : undefined
  return (
    <>
      {changesWord(member, followed)}
      {standing?.state !== 'interrupted' ? null : (
        <>
          {' · '}
          <StateWord state="disconnected" /> <Ago at={encodeInstant(standing.since)} />
          断的，之后的变化收不到
        </>
      )}
    </>
  )
}

/** What a person does on a member: its operations by the words of the page, then following and a remark. */
function Doing({ member, followed, onChoose, onFollow, onNote }: MemberLineProps) {
  const { operations, changes } = member
  const list = operations.state === 'supported' ? operations.list : []
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={`${member.member.role.name} 能做的操作`} size="icon-compact">
          <MoreIcon aria-hidden="true" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {list.map(operation => (
          <DropdownMenuItem key={operation.name} onSelect={() => onChoose(operation)}>
            {operationLabel(operation)}
          </DropdownMenuItem>
        ))}
        {list.length === 0 ? null : <DropdownMenuSeparator />}
        {changes.state !== 'observable' ? null : (
          <DropdownMenuItem onSelect={() => onFollow(!followed)}>
            {followed ? '退订' : '订它的变化'}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={onNote}>留反馈…</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
