import { EmptyState, FileIcon, InlineNotice, LoadingState, Segmented } from '@omne-harness/ui-kit'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import type { CopiesBook } from '../model/copies-book.ts'
import type { FileRoot } from '../model/file-tree.ts'
import type { FilesView, FilesViewChoice } from '../model/files-view-choice.ts'
import {
  countUnderWay,
  hasSentOut,
  sourcesNow,
  sourcesOf,
  type SourceNow,
} from '../model/session-copies.ts'
import { workspaceChanges } from '../parts.ts'
import type { Doing, DoingReader } from '../ports.ts'
import { ClashesView } from './clashes-view.tsx'
import { LandingsView, type LandingDoing } from './landings-view.tsx'
import { LanesView } from './lanes-view.tsx'
import { StaleNotice } from './stale-notice.tsx'
import { useDoing } from './use-doing.ts'
import { useSeen } from './use-seen.ts'

const NOTHING: Doing = { kind: 'nothing' }
const SAYS_WHAT_IT_DOES: ReadonlySet<string> = new Set(['working', 'rework'])

export type ChangesKit = Readonly<{
  copies: CopiesBook
  isServed: () => boolean
  views: FilesViewChoice
  doing: () => DoingReader | undefined
  landings: LandingDoing
}>

function useSources(book: CopiesBook, roots: readonly FileRoot[], isSeen: boolean) {
  const count = useSyncExternalStore(book.told.subscribe, book.told.count)
  const wanted = sourcesOf(book, roots)
    .map(({ at, source }) => JSON.stringify([at.workspace, source]))
    .join('\n')
  const [tenant] = roots.map(({ at }) => at.tenant)
  useEffect(() => {
    if (!isSeen || tenant === undefined) return undefined
    const stops = wanted.split('\n').map(each => {
      const [workspace, source] = JSON.parse(each) as [string, string]
      return book.watch({ tenant, workspace }, source)
    })
    return () => stops.forEach(stop => stop())
  }, [book, tenant, wanted, isSeen])
  return useMemo(() => sourcesNow(book, roots), [book, roots, count])
}

function ChangesView({
  kit,
  sources,
  empty,
  scope,
  isSeen,
}: Readonly<{
  kit: ChangesKit
  sources: readonly SourceNow[]
  empty: ReactNode
  scope: string
  isSeen: boolean
}>) {
  const { copies: book, landings } = kit
  const sessionOf = (copy: SourceNow['copies'][number]): string | null =>
    copy.kind === 'own' && SAYS_WHAT_IT_DOES.has(copy.stage.kind)
      ? (copy.session?.session ?? null)
      : null
  const sessions = sources.flatMap(({ copies }) => copies.flatMap(copy => sessionOf(copy) ?? []))
  const doing = useDoing(kit.doing(), scope, isSeen ? sessions : [])
  if (sources.length === 0) return empty
  return (
    <>
      {sources.map(now => (
        <section key={now.source} className="workspace-changes-of" aria-label={now.name}>
          <StaleNotice why={now.behind} />
          <LanesView
            now={now}
            doingOf={copy => {
              const session = sessionOf(copy)
              return session === null ? NOTHING : doing(session)
            }}
          />
          <ClashesView book={book} now={now} isSeen={isSeen} />
          <LandingsView now={now} doing={landings} />
        </section>
      ))}
    </>
  )
}

function NoChanges({ book, roots }: Readonly<{ book: CopiesBook; roots: readonly FileRoot[] }>) {
  const readings = roots.map(({ at }) => book.copies(at))
  const failed = readings.find(({ kind }) => kind === 'unreadable')
  if (failed?.kind === 'unreadable')
    return (
      <InlineNotice tone="neutral" role="status">
        现在读不到有没有人在改：{failed.reason}。
      </InlineNotice>
    )
  return readings.some(({ kind }) => kind === 'unread') ? (
    <LoadingState label="正在读改动…" />
  ) : (
    <EmptyState icon={FileIcon} title="分几路去改的，会在这里看到各到哪了。" />
  )
}

/** Which of the two is on show. It goes to the changes by itself, but not from under the hands of a person. */
function useView(
  choice: FilesViewChoice,
  session: string,
  isSentOut: boolean,
  body: React.RefObject<HTMLDivElement | null>,
): readonly [FilesView, (view: FilesView) => void] {
  const chosen = useSyncExternalStore(choice.told.subscribe, () => choice.of(session))
  const [shown, show] = useState<FilesView>(chosen ?? 'all')
  const wanted = chosen ?? (isSentOut ? 'changes' : shown)
  useEffect(() => {
    if (wanted === shown) return undefined
    const element = body.current
    const isBusy = (): boolean => element?.contains(document.activeElement) === true
    if (chosen !== null || element === null || !isBusy()) return show(wanted)
    const left = ({ relatedTarget }: FocusEvent): void => {
      if (!element.contains(relatedTarget as Node | null) && !isBusy()) show(wanted)
    }
    element.addEventListener('focusout', left)
    return () => element.removeEventListener('focusout', left)
  }, [wanted, shown, chosen, body])
  const choose = useCallback(
    (view: FilesView) => {
      choice.choose(session, view)
      show(view)
    },
    [choice, session],
  )
  return [shown, choose]
}

/** The files of a session, and beside them what is being changed in copies of them while there is any of it. */
export function WithChanges({
  kit,
  roots,
  scope,
  session,
  children,
}: Readonly<{
  kit: ChangesKit | null
  roots: readonly FileRoot[]
  scope: string
  session: string
  children: ReactNode
}>) {
  return kit === null || !kit.isServed() ? (
    children
  ) : (
    <Both kit={kit} roots={roots} scope={scope} session={session}>
      {children}
    </Both>
  )
}

function Both({
  kit,
  roots,
  scope,
  session,
  children,
}: Readonly<{
  kit: ChangesKit
  roots: readonly FileRoot[]
  scope: string
  session: string
  children: ReactNode
}>) {
  const [element, isSeen] = useSeen()
  const files = useRef<HTMLDivElement>(null)
  const sources = useSources(kit.copies, roots, isSeen)
  const [view, choose] = useView(kit.views, session, hasSentOut(sources, session), files)
  const isOffered = sources.length > 0 || view === 'changes'
  const count = countUnderWay(sources)
  const isOnChanges = isOffered && view === 'changes'
  return (
    <div ref={element} className="workspace-files-both">
      {isOffered ? (
        <Segmented
          label="看全部文件，还是看改动"
          value={view}
          onValueChange={choose}
          options={[
            { value: 'all', label: '全部' },
            {
              value: 'changes',
              label: count === 0 ? '改动' : `改动 ${String(count)}`,
              ...(count > 0 && { hint: `还有 ${String(count)} 路没合进来` }),
            },
          ]}
        />
      ) : null}
      <div ref={files} className="workspace-files-half" hidden={isOnChanges}>
        {children}
      </div>
      {isOnChanges ? (
        <div className="workspace-files-half workspace-changes" {...workspaceChanges.props}>
          <ChangesView
            kit={kit}
            sources={sources}
            empty={<NoChanges book={kit.copies} roots={roots} />}
            scope={scope}
            isSeen={isSeen}
          />
        </div>
      ) : null}
    </div>
  )
}
