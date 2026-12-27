import type { TenantId } from '@omne-harness/public-contract'
import type { Reader } from '@omne-harness/shell-contract'
import {
  Ago,
  DeleteIcon,
  formatInstant,
  InlineNotice,
  OpenIcon,
  RetryIcon,
  Section,
  StateWord,
  UndoIcon,
} from '@omne-harness/ui-kit'
import type {
  WorkspaceCopyBody,
  WorkspaceCopyLookedBody,
  WorkspaceOwnCopyBody,
} from '@omne-harness/workspace-protocol'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { CopiesBook, ListedCopies } from '../model/copies-book.ts'
import { isBeingWritten, isClosed } from '../model/copy-stages.ts'
import { UNREAD, type Reading } from '../model/reading.ts'
import { reasonSaid, withReason, type ReasonSaid } from '../model/reasons.ts'
import type { CopyActs } from '../model/copy-acts.ts'
import { ANOTHER, stageStanding, standingOf } from '../model/copy-words.ts'
import { workspaceCopies } from '../parts.ts'
import type { SessionOpening, SessionTitles } from '../ports.ts'
import { ActButton } from './act-button.tsx'
import { RawWords } from './raw-words.tsx'
import { ActTold } from './landings-view.tsx'
import { StaleNotice } from './stale-notice.tsx'

export type CopiesDoing = Readonly<{
  book: CopiesBook
  acts: CopyActs
  isServed: () => boolean
  goOn: (tenant: TenantId, workspace: string, copy: WorkspaceCopyBody) => Promise<void>
  opening: Reader<SessionOpening>
  titles: Reader<SessionTitles>
}>

/** Until when it can be had back; null when it was not closed, never can be, or is not this person's to have back. */
function backUntil(copy: WorkspaceCopyBody): number | null {
  if (!isClosed(copy)) return null
  if (copy.kind !== 'own') return copy.mayDiscard ? copy.keptUntilMs : null
  const { stage } = copy
  return stage.kind === 'closed' && stage.as.why !== 'not-built' ? stage.keptUntilMs : null
}

type Row = Readonly<{
  copy: WorkspaceCopyBody
  source: string
  left: Reading<WorkspaceCopyLookedBody>
}>

const LEFT_UNREAD = '现在读不出还有几个文件没合'

const NOTHING_LEFT: ReasonSaid = { words: null, raw: null }

function leftSaid({ copy, left }: Row): ReasonSaid {
  if (isClosed(copy) || left.kind === 'unread') return NOTHING_LEFT
  if (left.kind === 'unreadable') return { words: LEFT_UNREAD, raw: null }
  const read = left.value.left
  if (read.kind === 'unread')
    return { words: withReason(LEFT_UNREAD, read.reason), raw: reasonSaid(read.reason).raw }
  const { count } = read
  const isOld = left.behind !== null
  if (count === 0) return isOld ? { words: LEFT_UNREAD, raw: null } : NOTHING_LEFT
  const words = isOld
    ? `${LEFT_UNREAD}，上一次是 ${String(count)} 个`
    : `还有 ${String(count)} 个文件没合`
  return { words, raw: null }
}

function sessionWords(copy: WorkspaceCopyBody, titles: ReadonlyMap<string, string | null>) {
  if (copy.kind !== 'own') return null
  if (copy.session === null) return '现在说不出是哪个会话在用'
  const { session, isArchived } = copy.session
  const title = titles.get(session) ?? null
  const named = title === null ? '一个会话' : `会话「${title}」`
  if (isArchived) return `${named}用过它，已经归档`
  return isClosed(copy) ? `${named}用过它` : `${named}在用`
}

const untilWords = (untilMs: number): string =>
  `${formatInstant(new Date(untilMs).toISOString())} 之前找得回来`

type RowActs<C = WorkspaceCopyBody> = Readonly<{
  copy: C
  tenant: TenantId
  workspace: string
  doing: CopiesDoing
}>
const nameOfCopy = (copy: WorkspaceCopyBody): string => (copy.kind === 'own' ? copy.name : ANOTHER)

function GoOnButton({ copy, tenant, workspace, doing }: RowActs<WorkspaceOwnCopyBody>) {
  const { acts, goOn, opening } = doing
  const opener = useSyncExternalStore(opening.subscribe, opening.get)
  if (opener === undefined || (isClosed(copy) && backUntil(copy) === null)) return null
  return (
    <ActButton
      act="continue-copy"
      label={`在一个会话里接着做「${copy.name}」`}
      isBusy={acts.doing(copy.copy) === 'continue-copy'}
      onAct={() => void goOn(tenant, workspace, copy)}
    >
      <OpenIcon aria-hidden="true" />
    </ActButton>
  )
}

/** Closes a copy, or has it back. */
function ShutButton({ copy, tenant, workspace, doing }: RowActs) {
  const { acts, book } = doing
  const { copy: id } = copy
  const isShut = isClosed(copy)
  if (isShut ? backUntil(copy) === null : isBeingWritten(copy)) return null
  const name = isShut ? 'bring-back-copy' : 'discard-copy'
  const Icon = isShut ? UndoIcon : DeleteIcon
  return (
    <ActButton
      act={name}
      label={`${isShut ? '找回' : '丢弃'}「${nameOfCopy(copy)}」`}
      isBusy={acts.doing(id) === name}
      onAct={() => {
        const body = { tenant, workspace, copy: id, operation: crypto.randomUUID() }
        void acts.send(id, { name, body }, () => book.readCopiesAgain({ tenant, workspace }))
      }}
    >
      <Icon aria-hidden="true" />
    </ActButton>
  )
}

function CopyRow({
  row,
  titles,
  ...where
}: Omit<RowActs, 'copy'> & Readonly<{ row: Row; titles: ReadonlyMap<string, string | null> }>) {
  const { copy, source } = row
  const isOwn = copy.kind === 'own'
  const { state, why, raw } = isOwn ? standingOf(copy.stage, source) : stageStanding(copy.stage)
  const left = leftSaid(row)
  const until = backUntil(copy)
  const facts = [
    why,
    left.words,
    sessionWords(copy, titles),
    until === null ? null : untilWords(until),
  ].filter(each => each !== null)
  return (
    <li className="workspace-copy">
      <div className="workspace-landing-row">
        <div className="workspace-copy-face">
          <span>
            <strong>{nameOfCopy(copy)}</strong> <StateWord state={state} />
          </span>
          <span className="workspace-landing-facts">
            {facts.map(each => (
              <span key={each}>{each}</span>
            ))}
            <Ago at={new Date(copy.changedAtMs).toISOString()} />
          </span>
        </div>
        {isOwn ? <GoOnButton copy={copy} {...where} /> : null}
        {isOwn || copy.mayDiscard ? <ShutButton copy={copy} {...where} /> : null}
      </div>
      <RawWords raw={raw ?? left.raw} />
      <ActTold acts={where.doing.acts} id={copy.copy} />
    </li>
  )
}

function useTitles(
  titles: Reader<SessionTitles>,
  tenant: TenantId,
  copies: readonly WorkspaceCopyBody[],
): ReadonlyMap<string, string | null> {
  const reader = useSyncExternalStore(titles.subscribe, titles.get)
  const [found, setFound] = useState<ReadonlyMap<string, string | null>>(new Map())
  const named = [
    ...new Set(copies.flatMap(copy => (copy.kind === 'own' ? (copy.session?.session ?? []) : []))),
  ]
    .toSorted()
    .join('\n')
  useEffect(() => {
    if (reader === undefined || named === '') return undefined
    let isLive = true
    void reader.read(tenant, named.split('\n')).then(
      read => (isLive ? setFound(read) : undefined),
      () => undefined,
    )
    return () => void (isLive = false)
  }, [reader, tenant, named])
  return found
}

const NO_COPIES_HERE = '这里做不了隔离的副本：几个会话一起改时，改的是同一份文件。'

function NoCopies({ support }: Pick<ListedCopies, 'support'>) {
  if (support.kind === 'supported') return null
  const { words, raw } = reasonSaid(support.reason)
  return (
    <div>
      <p>{words === null ? NO_COPIES_HERE : `${words}。${NO_COPIES_HERE}`}</p>
      <RawWords raw={raw} />
    </div>
  )
}

type Of = Readonly<{
  doing: CopiesDoing
  tenant: TenantId
  workspace: string
  nameOf: (instance: string) => string
}>

function ReadCopies({
  read,
  nameOf,
  ...where
}: Of & Readonly<{ read: Extract<Reading<ListedCopies>, { kind: 'read' }> }>) {
  const { doing, tenant, workspace } = where
  const { copies, support, more } = read.value
  const at = { tenant, workspace }
  const titles = useTitles(doing.titles, tenant, copies)
  return (
    <div className="workspace-copies" {...workspaceCopies.props}>
      <StaleNotice why={doing.book.behind(at) ?? read.behind} />
      <NoCopies support={support} />
      <ul>
        {copies.map(copy => (
          <CopyRow
            key={copy.copy}
            row={{
              copy,
              source: nameOf(copy.source),
              left: isClosed(copy) ? UNREAD : doing.book.look(at, copy),
            }}
            titles={titles}
            {...where}
          />
        ))}
      </ul>
      {more ? <p>更早关掉的没有列全。</p> : null}
    </div>
  )
}

const hasNothing = ({ copies, support }: ListedCopies): boolean =>
  copies.length === 0 && support.kind === 'supported'

/** Every copy of one workspace that can be seen, those that are not closed first. Without any there is no such part. */
export function CopiesSection(given: Of) {
  const { doing, tenant, workspace } = given
  const { book, acts, isServed } = doing
  const isAsked = isServed()
  const at = useMemo(() => ({ tenant, workspace }), [tenant, workspace])
  useSyncExternalStore(book.told.subscribe, book.told.count)
  useSyncExternalStore(acts.told.subscribe, acts.told.count)
  useEffect(() => (isAsked ? book.watch(at) : undefined), [book, at, isAsked])
  const reading = isAsked ? book.copies(at) : UNREAD
  if (reading.kind === 'unread' || (reading.kind === 'read' && hasNothing(reading.value)))
    return null
  return (
    <Section id="workspace-copies" title="副本">
      {reading.kind === 'read' ? (
        <ReadCopies read={reading} {...given} />
      ) : (
        <InlineNotice
          tone="neutral"
          action={{
            label: '再读一次',
            icon: RetryIcon,
            onClick: () => void book.readCopiesAgain(at),
          }}
        >
          看不了：{reading.reason}
        </InlineNotice>
      )}
    </Section>
  )
}
