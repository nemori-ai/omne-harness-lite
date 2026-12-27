import type { TenantId } from '@omne-harness/public-contract'
import type { Reader } from '@omne-harness/shell-contract'
import {
  Ago,
  DeleteIcon,
  formatInstant,
  IconButton,
  InlineNotice,
  OpenIcon,
  RetryIcon,
  Section,
  StateWord,
  UndoIcon,
} from '@omne-harness/ui-kit'
import type { WorkspaceCopyBody } from '@omne-harness/workspace-protocol'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { isClosed, type CopiesBook, type Reading } from '../model/copies-book.ts'
import type { CopyActs } from '../model/copy-acts.ts'
import { ANOTHER, stageStanding, standingOf } from '../model/copy-words.ts'
import { workspaceCopies } from '../parts.ts'
import type { SessionOpening, SessionTitles } from '../ports.ts'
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

const kindOf = ({ stage }: WorkspaceCopyBody): string =>
  typeof stage === 'string' ? stage : stage.kind

/** Until when it can be had back; null when it was not closed, or never can be. */
function backUntil(copy: WorkspaceCopyBody): number | null {
  if (!isClosed(copy)) return null
  if (copy.kind !== 'own') return copy.keptUntilMs
  const { stage } = copy
  return stage.kind === 'closed' && stage.as.why !== 'not-built' ? stage.keptUntilMs : null
}

type Row = Readonly<{
  copy: WorkspaceCopyBody
  source: string
  left: Reading<Readonly<{ left: Readonly<{ kind: string; count?: number }> }>>
}>

function leftWords({ copy, left }: Row): string | null {
  if (isClosed(copy) || left.kind !== 'read') return null
  const { kind, count = 0 } = left.value.left
  if (kind !== 'read') return '现在读不出还有几个文件没合'
  return count === 0 ? null : `还有 ${String(count)} 个文件没合`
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

function CopyRow({
  row,
  tenant,
  workspace,
  doing,
  titles,
}: Readonly<{
  row: Row
  tenant: TenantId
  workspace: string
  doing: CopiesDoing
  titles: ReadonlyMap<string, string | null>
}>) {
  const { copy, source } = row
  const { acts, book, goOn, opening } = doing
  const opener = useSyncExternalStore(opening.subscribe, opening.get)
  const id = copy.copy
  const { state, why } =
    copy.kind === 'own' ? standingOf(copy.stage, source) : stageStanding(copy.stage)
  const until = backUntil(copy)
  const isOwn = copy.kind === 'own'
  const canGoOn = opener !== undefined && isOwn && (!isClosed(copy) || until !== null)
  const facts = [
    why,
    leftWords(row),
    sessionWords(copy, titles),
    until === null ? null : untilWords(until),
  ].filter(each => each !== null)
  const act = acts.of(id)
  const isBusy = (act !== null && 'doing' in act) || undefined
  const send = async (name: 'discard-copy' | 'bring-back-copy'): Promise<void> => {
    const body = { tenant, workspace, copy: id, operation: crypto.randomUUID() }
    await acts.send(id, { name, body })
    await book.readCopiesAgain({ tenant, workspace })
  }
  const name = copy.kind === 'own' ? copy.name : ANOTHER
  return (
    <li className="workspace-copy">
      <div className="workspace-landing-row">
        <div className="workspace-copy-face">
          <span>
            <strong>{name}</strong> <StateWord state={state} />
          </span>
          <span className="workspace-landing-facts">
            {facts.map(each => (
              <span key={each}>{each}</span>
            ))}
            <Ago at={new Date(copy.changedAtMs).toISOString()} />
          </span>
        </div>
        {canGoOn ? (
          <IconButton
            label={`在一个会话里接着做「${name}」`}
            aria-busy={isBusy}
            onClick={() => void goOn(tenant, workspace, copy)}
          >
            <OpenIcon aria-hidden="true" />
          </IconButton>
        ) : null}
        {isClosed(copy) ? (
          until === null || !isOwn ? null : (
            <IconButton
              label={`找回「${name}」`}
              aria-busy={isBusy}
              onClick={() => void send('bring-back-copy')}
            >
              <UndoIcon aria-hidden="true" />
            </IconButton>
          )
        ) : !isOwn || kindOf(copy) === 'writing' ? null : (
          <IconButton
            label={`丢弃「${name}」`}
            aria-busy={isBusy}
            onClick={() => void send('discard-copy')}
          >
            <DeleteIcon aria-hidden="true" />
          </IconButton>
        )}
      </div>
      <ActTold acts={acts} id={id} again={() => void acts.askAgain(id)} />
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

/** Every copy of one workspace that can be seen, those that are not closed first. Without any there is no such part. */
export function CopiesSection({
  doing,
  tenant,
  workspace,
  nameOf,
}: Readonly<{
  doing: CopiesDoing
  tenant: TenantId
  workspace: string
  nameOf: (instance: string) => string
}>) {
  const { book, acts, isServed } = doing
  const isAsked = isServed()
  const at = useMemo(() => ({ tenant, workspace }), [tenant, workspace])
  useSyncExternalStore(book.told.subscribe, book.told.count)
  useSyncExternalStore(acts.told.subscribe, acts.told.count)
  useEffect(() => (isAsked ? book.watch(at) : undefined), [book, at, isAsked])
  const reading = book.copies(at)
  const copies = reading.kind === 'read' ? reading.value.copies : []
  const titles = useTitles(doing.titles, tenant, copies)
  if (!isAsked || reading.kind === 'unread') return null
  if (reading.kind === 'unreadable')
    return (
      <Section id="workspace-copies" title="副本">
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
      </Section>
    )
  const { support, more } = reading.value
  if (copies.length === 0 && support.kind === 'supported') return null
  return (
    <Section id="workspace-copies" title="副本">
      <div className="workspace-copies" {...workspaceCopies.props}>
        <StaleNotice why={book.behind(at) ?? reading.behind} />
        {support.kind === 'supported' ? null : <p>{NO_COPIES_HERE}</p>}
        <ul>
          {copies.map(copy => (
            <CopyRow
              key={copy.copy}
              row={{
                copy,
                source: nameOf(copy.source),
                left: isClosed(copy) ? { kind: 'unread' } : book.look(at, copy),
              }}
              tenant={tenant}
              workspace={workspace}
              doing={doing}
              titles={titles}
            />
          ))}
        </ul>
        {more ? <p>更早关掉的没有列全。</p> : null}
      </div>
    </Section>
  )
}
