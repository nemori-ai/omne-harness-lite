import type {
  DrbBody,
  DrbOperationBody,
  DrbProtocol,
  DrbViewBody,
} from '@omne-harness/drb-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { Reader } from '@omne-harness/shell-contract'
import {
  Ago,
  BackIcon,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FactList,
  FactRow,
  IconButton,
  InlineNotice,
  MoreIcon,
  OpenIcon,
  ReadingDocument,
  ReadingToolbar,
  Section,
  StateWord,
} from '@omne-harness/ui-kit'
import { encodeInstant } from '@omne-harness/utc-instant'
import { useEffect, useState, type JSX } from 'react'
import { useReading } from '../model/reading.ts'
import { useReader } from '../model/reader.ts'
import { useSessionNaming } from '../model/session-names.ts'
import type { DrbSessionPicker } from '../model/sessions.ts'
import {
  actorText,
  entryText,
  followedByPerson,
  fateRun,
  memberById,
  type MemberNaming,
  type SessionNaming,
  refusalText,
  refusedText,
  remarkText,
  sessionLines,
  STANDING_WORD,
  unreadText,
} from '../model/words.ts'
import { drbMember, drbRecord } from '../parts.ts'
import { ClosePanel, type Closing } from './close-panel.tsx'
import { Drawn } from './drawn.tsx'
import { HandToSession } from './hand-to-session.tsx'
import { HandoffPanel } from './handoff-panel.tsx'
import { MemberLine } from './member-line.tsx'
import { MemberOperation } from './member-operation.tsx'
import { NotePanel } from './note-panel.tsx'

type Client = ClientOf<DrbProtocol>

const NO_PICKER: Reader<DrbSessionPicker> = { get: () => undefined, subscribe: () => () => {} }

const FOLLOW_MS = 5000
const inFlight = (view: DrbViewBody): boolean =>
  [...view.recent, ...(view.handoffs ?? [])].some(
    ({ fate }) => fate?.kind === 'waiting' || fate?.kind === 'working',
  )

export type DrbDetailProps = Readonly<{
  client: Client
  tenant: TenantId
  picked: DrbBody
  quiet: number
  followMs?: number
  newId: () => string
  sessions?: Reader<DrbSessionPicker>
  onOpenSession?: (session: string, run?: string) => void
  placeOf?: (ref: Readonly<{ kind: string; identity: string }>) => (() => void) | undefined
  onBack: () => void
  /** The DRB was deleted: the reading pane closes and the list is read again. */
  onGone: () => void
  onChanged: () => void
}>

/** The reading pane on one DRB: read again behind what is shown at each change the server tells of. */
export function DrbDetail(props: DrbDetailProps): JSX.Element {
  const { client, tenant, picked, quiet, onBack } = props
  const [followed, setFollowed] = useState(0)
  const [view, reread] = useReading<DrbViewBody>(
    picked.id,
    signal => client.show({ tenant, drb: picked.id }, { signal }),
    quiet + followed,
  )
  // Where a handoff went is the session's fact and no frame tells of it: while one is on its way, read again.
  const onItsWay = view.kind === 'read' && inFlight(view.value)
  const followMs = props.followMs ?? FOLLOW_MS
  useEffect(() => {
    if (!onItsWay) return
    const timer = setInterval(() => setFollowed(value => value + 1), followMs)
    return () => clearInterval(timer)
  }, [onItsWay, followMs])
  const [closing, setClosing] = useState<Closing | null>(null)
  const [handing, setHanding] = useState(false)
  const [noting, setNoting] = useState<Readonly<{ member: string | null }> | undefined>()
  const shown = view.kind === 'read' ? view.value : null
  const say = useSessionNaming(props.sessions, tenant)
  const picker = useReader(props.sessions ?? NO_PICKER)
  return (
    <>
      <ReadingToolbar
        name={shown?.drb.definition.title ?? picked.definition.title}
        back={
          <IconButton label="回到列表" onClick={onBack}>
            <BackIcon aria-hidden="true" />
          </IconButton>
        }
      >
        {shown === null ? null : (
          <Actions
            view={shown}
            onClose={setClosing}
            onHand={picker === undefined ? undefined : () => setHanding(true)}
            onNote={() => setNoting({ member: null })}
            {...props}
          />
        )}
      </ReadingToolbar>
      <ReadingDocument>
        <Drawn reading={view} reread={reread} refused={refusedText}>
          {value => (
            <Reading
              view={value}
              say={say}
              onNoteMember={member => setNoting({ member })}
              {...props}
            />
          )}
        </Drawn>
      </ReadingDocument>
      {closing === null ? null : (
        <ClosePanel
          client={client}
          tenant={tenant}
          drb={picked.id}
          closing={closing}
          say={say}
          onDone={() => {
            setClosing(null)
            if (closing === 'delete') props.onGone()
            else props.onChanged()
          }}
          onCancel={() => setClosing(null)}
        />
      )}
      {noting === undefined || shown === null ? null : (
        <NotePanel
          client={client}
          tenant={tenant}
          view={shown}
          member={noting.member}
          newId={props.newId}
          onDone={() => {
            setNoting(undefined)
            props.onChanged()
          }}
          onCancel={() => setNoting(undefined)}
        />
      )}
      {!handing || picker === undefined ? null : (
        <HandoffPanel
          client={client}
          tenant={tenant}
          drb={picked.id}
          picker={picker}
          newId={props.newId}
          onDone={() => {
            setHanding(false)
            props.onChanged()
          }}
          onCancel={() => setHanding(false)}
        />
      )}
    </>
  )
}

/** Handing to a session is the one action shown; asking one to take over, releasing and deleting are in ⋯. */
function Actions({
  view,
  onClose,
  onHand,
  onNote,
  client,
  tenant,
  sessions,
  onChanged,
}: DrbDetailProps &
  Readonly<{
    view: DrbViewBody
    onClose: (closing: Closing) => void
    onHand: (() => void) | undefined
    onNote: () => void
  }>) {
  const released = view.standing === 'released'
  return (
    <>
      {released || sessions === undefined ? null : (
        <HandToSession
          client={client}
          tenant={tenant}
          drb={view.drb.id}
          sessions={sessions}
          onUsed={onChanged}
        />
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label="更多">
            <MoreIcon aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {released || onHand === undefined ? null : (
            <DropdownMenuItem onSelect={onHand}>请求接手…</DropdownMenuItem>
          )}
          {released ? null : <DropdownMenuItem onSelect={onNote}>留下反馈…</DropdownMenuItem>}
          {released ? (
            <DropdownMenuItem onSelect={() => onClose('delete')}>删除…</DropdownMenuItem>
          ) : (
            <DropdownMenuItem onSelect={() => onClose('release')}>释放…</DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

/** What it is, whose, in what state, who changed it; then its members, who uses it and what was done. */
type ReadingProps = DrbDetailProps &
  Readonly<{ view: DrbViewBody; say: SessionNaming; onNoteMember: (member: string) => void }>

function Reading({ view, say, ...props }: ReadingProps) {
  const { drb } = view
  const word = STANDING_WORD[view.standing]
  const roles = new Map(drb.definition.members.map(each => [each.id, each.role.name]))
  const member: MemberNaming = path => {
    const role = path.length === 1 ? roles.get(path[0] ?? '') : undefined
    return role === undefined ? ` ${memberById(path)} ` : `「${role}」`
  }
  return (
    <>
      <p>
        {actorText(drb.createdBy, say)}建的 · <Ago at={encodeInstant(drb.createdAt)} />
      </p>
      <FactList aria-label="DRB 的说明">
        {drb.definition.purpose === '' ? null : (
          <FactRow term="用途">{drb.definition.purpose}</FactRow>
        )}
        {drb.definition.scope === '' ? null : <FactRow term="范围">{drb.definition.scope}</FactRow>}
        {word === null || drb.life.state !== 'open' ? null : (
          <FactRow term="状态">
            <StateWord state={word} />
          </FactRow>
        )}
        {drb.life.state === 'open' ? null : (
          <FactRow term="释放">
            {actorText(drb.life.by, say)} · <Ago at={encodeInstant(drb.life.at)} />
          </FactRow>
        )}
      </FactList>
      {view.pending.length === 0 ? null : (
        <InlineNotice tone="caution" title="释放还没做完">
          {view.pending
            .map(each => `${roles.get(each.member) ?? '一样成员'}：${each.reason}`)
            .join('；')}
        </InlineNotice>
      )}
      <Members view={view} {...props} />
      <PortList id="drb-users" title="谁在用" read={view.users}>
        {value =>
          sessionLines(
            value.map(user => user.ref),
            say,
          )
        }
      </PortList>
      <PortList id="drb-subscribers" title="谁订了" read={view.subscribers}>
        {value => sessionLines(value, say)}
      </PortList>
      <Record view={view} say={say} member={member} onOpenSession={props.onOpenSession} />
    </>
  )
}

type PortRead<T> =
  | Readonly<{ kind: 'read'; value: T }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

function PortList<T>({
  id,
  title,
  read,
  children,
}: Readonly<{
  id: string
  title: string
  read: PortRead<T>
  children: (value: T) => readonly string[]
}>) {
  const items = read.kind === 'read' ? children(read.value) : []
  if (read.kind === 'read' && items.length === 0) return null
  return (
    <Section id={id} title={title}>
      {read.kind === 'unavailable' ? (
        <InlineNotice tone="caution">{unreadText(read.reason)}</InlineNotice>
      ) : (
        <ul>
          {items.map((item, at) => (
            <li key={at}>{item}</li>
          ))}
        </ul>
      )}
    </Section>
  )
}

type RecordProps = Readonly<{
  view: DrbViewBody
  say: SessionNaming
  member: MemberNaming
  onOpenSession: DrbDetailProps['onOpenSession']
}>

function Record({ view, say, member, onOpenSession }: RecordProps) {
  const recent = new Set(view.recent.map(entry => entry.seq))
  const older = (view.handoffs ?? []).filter(entry => !recent.has(entry.seq))
  const entries = [...older, ...view.recent].flatMap(entry => {
    const text = entryText(entry, say, member)
    const { what, fate } = entry
    const run = fateRun(fate)
    const opens = what.kind === 'handoff' && run !== undefined ? { session: what.to, run } : null
    return text === null ? [] : [{ seq: entry.seq, at: entry.at, text, opens }]
  })
  const remarks = (view.notes ?? []).map(remark => ({
    seq: remark.seq,
    at: remark.at,
    text: remarkText(remark, say, member),
    opens: null,
  }))
  const lines = [...entries, ...remarks].sort((a, b) => a.seq - b.seq)
  if (lines.length === 0) return null
  return (
    <Section id="drb-record" title="经手记录" {...drbRecord.props}>
      <ul>
        {lines.map(({ seq, at, text, opens }) => (
          <li key={seq}>
            {text} · <Ago at={encodeInstant(at)} />
            {opens === null || onOpenSession === undefined ? null : (
              <IconButton
                label="打开这次处理"
                size="icon-compact"
                onClick={() => onOpenSession(opens.session, opens.run)}
              >
                <OpenIcon aria-hidden="true" />
              </IconButton>
            )}
          </li>
        ))}
      </ul>
    </Section>
  )
}

type Chosen = Readonly<{ member: string; operation: DrbOperationBody }>

const NOT_FOLLOWED: Readonly<Record<string, string>> = {
  denied: '你没有权限做这件事。',
  unknown: '不知道记下没有：再做一次是同一件事，不会订两遍。',
  'basis-unavailable': '这次没有做：服务暂时不可用，稍后再试。',
}
type Told = Readonly<{ member: string; text: string }>

/** The members in order; one operation of one member is open at a time, under that member. */
function Members({
  view,
  client,
  tenant,
  newId,
  placeOf,
  onChanged,
  onNoteMember,
}: Omit<ReadingProps, 'say'>) {
  const [chosen, choose] = useState<Chosen | null>(null)
  const [told, setTold] = useState<Told | null>(null)
  if (view.drb.definition.members.length === 0) return null
  if (view.members === null)
    return (
      <Section id="drb-members" title="成员">
        <FactList aria-label="成员">
          {view.drb.definition.members.map(member => (
            <FactRow key={member.id} term={member.role.name}>
              {`${member.ref.kind} ${member.ref.identity}`}
            </FactRow>
          ))}
        </FactList>
      </Section>
    )
  const follow = async (member: string, on: boolean): Promise<void> => {
    const body = { tenant, drb: view.drb.id, member }
    try {
      const answer = await (on ? client.follow(body) : client.unfollow(body))
      if (answer.outcome === 'succeeded') setTold(null)
      else if (answer.outcome === 'invalid' || answer.outcome === 'not-found')
        setTold({ member, text: refusalText(answer.body) })
      else setTold({ member, text: NOT_FOLLOWED[answer.outcome] ?? '没有收到确定的答复。' })
    } catch {
      setTold({ member, text: '请求没有发出。' })
    }
    onChanged()
  }
  return (
    <Section id="drb-members" title="成员">
      {view.members.map(member => (
        <div key={member.member.id} className="drb-member" {...drbMember.props}>
          <MemberLine
            member={member}
            canWork={view.standing !== 'released'}
            followed={followedByPerson(view.follows, member.member.id)}
            told={told?.member === member.member.id ? told.text : null}
            place={placeOf?.(member.member.ref)}
            onChoose={operation => choose({ member: member.member.id, operation })}
            onFollow={on => void follow(member.member.id, on)}
            onNote={() => onNoteMember(member.member.id)}
          />
          {chosen?.member !== member.member.id ? null : (
            <MemberOperation
              key={chosen.operation.name}
              client={client}
              tenant={tenant}
              drb={view.drb.id}
              member={member.member.id}
              operation={chosen.operation}
              newId={newId}
              onDone={onChanged}
              onCancel={() => choose(null)}
            />
          )}
        </div>
      ))}
    </Section>
  )
}
