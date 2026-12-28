import { readTenantText } from '@omne-harness/public-contract'
import type { Reader } from '@omne-harness/shell-contract'
import {
  CompareIcon,
  IconButton,
  ListReadingRow,
  StateWord,
  useSettleCue,
  type StateLabel,
} from '@omne-harness/ui-kit'
import type { WorkspaceCopyBody, WorkspaceOwnCopyBody } from '@omne-harness/workspace-protocol'
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { CopiesBook, WorkspaceAt } from '../model/copies-book.ts'
import { callStanding, copiesLaid, lineNameOf, type Laid } from '../model/crew-calls.ts'
import { laneSaid } from '../model/lane-words.ts'
import { workspaceCrew } from '../parts.ts'
import type {
  Attached,
  AttachedPlace,
  AttachedReader,
  Doing,
  DoingReader,
  ToolCallTold,
} from '../ports.ts'
import { landingOf } from './lanes-view.tsx'
import { useDoing } from './use-doing.ts'
import { useSeen } from './use-seen.ts'

export type CrewKit = Readonly<{
  copies: CopiesBook
  isServed: () => boolean
  attached: Reader<AttachedReader>
  doing: Reader<DoingReader>
  openSession: (session: string) => void
  showChanges: (session: string) => void
}>
type Whose = Readonly<{ scope: string; session: string }>

const NOTHING: Doing = { kind: 'nothing' }
const UNREAD: Attached = { kind: 'unread' }
const NOWHERE: readonly AttachedPlace[] = []

function usePlaces(attached: Reader<AttachedReader>, { scope, session }: Whose) {
  const reader = useSyncExternalStore(attached.subscribe, attached.get)
  const subscribe = useCallback(
    (listener: () => void) => reader?.subscribe(scope, session, listener) ?? (() => undefined),
    [reader, scope, session],
  )
  const now = useSyncExternalStore(subscribe, () => reader?.read(scope, session) ?? UNREAD)
  return now.kind === 'attached' ? now.places : NOWHERE
}

type Found = Readonly<{ at: WorkspaceAt; copy: WorkspaceCopyBody }>

const isBehind = (book: CopiesBook, at: WorkspaceAt): boolean => {
  const reading = book.copies(at)
  return (
    book.behind(at) !== null ||
    reading.kind === 'unreadable' ||
    (reading.kind === 'read' && reading.behind !== null)
  )
}

/** The copies of every workspace the session works in, and whether what is known of them may be old. */
function useCopies(kit: CrewKit, scope: string, places: readonly AttachedPlace[], isSeen: boolean) {
  const { copies: book, isServed } = kit
  const tenant = useMemo(() => readTenantText(scope), [scope])
  const isAsked = isServed() && tenant !== undefined
  const named = isAsked ? [...new Set(places.map(({ workspace }) => workspace))].join('\n') : ''
  const count = useSyncExternalStore(book.told.subscribe, book.told.count)
  const all = useMemo(
    (): readonly WorkspaceAt[] =>
      tenant === undefined || named === ''
        ? []
        : named.split('\n').map(workspace => ({ tenant, workspace })),
    [tenant, named],
  )
  useEffect(() => {
    if (!isSeen) return undefined
    const stops = all.map(at => book.watch(at))
    return () => stops.forEach(stop => stop())
  }, [book, all, isSeen])
  return useMemo(() => {
    const found = all.flatMap((at): readonly Found[] => {
      const reading = book.copies(at)
      return reading.kind === 'read' ? reading.value.copies.map(copy => ({ at, copy })) : []
    })
    const isKnown = all.length > 0 && all.every(at => book.copies(at).kind === 'read')
    return { found, isKnown, isLost: all.some(at => isBehind(book, at)) }
  }, [book, all, count])
}

/** What landed in the sources of these lines is read too: their rows name the files. */
function useLandings(book: CopiesBook, lines: readonly Line[], isSeen: boolean): void {
  const sources = new Set(
    lines.flatMap(({ at, laid }) =>
      laid.kind === 'laid' && at !== null ? [JSON.stringify([at, laid.copy.source])] : [],
    ),
  )
  const named = [...sources].join('\n')
  useEffect(() => {
    if (!isSeen || named === '') return undefined
    const stops = named.split('\n').map(each => {
      const [at, source] = JSON.parse(each) as [WorkspaceAt, string]
      return book.watch(at, source)
    })
    return () => stops.forEach(stop => stop())
  }, [book, named, isSeen])
}

type Told = Readonly<{
  name: string
  state: StateLabel
  words: readonly string[]
  opens: string | null
  hasChanges: boolean
}>
type Line = Readonly<{ call: ToolCallTold; at: WorkspaceAt | null; laid: Laid }>

const OLD = '现在读不到是哪个会话在做，这是上一次读到的'

const isUnchanged = ({ stage }: WorkspaceOwnCopyBody): boolean =>
  (stage.kind === 'done' || stage.kind === 'closed') && stage.landed === null

function CrewRow({ told, kit, session }: Readonly<{ told: Told; kit: CrewKit; session: string }>) {
  const { name, state, words, opens, hasChanges } = told
  const said = useRef<HTMLSpanElement>(null)
  useSettleCue(said, `${state}\u0000${words.join('\u0000')}`)
  const { openSession, showChanges } = kit
  const face = {
    title: name,
    facts: (
      <span ref={said}>
        {words.map(each => (
          <span key={each}>{each}</span>
        ))}
      </span>
    ),
    time: <StateWord state={state} />,
  }
  return (
    <li className="workspace-crew-line">
      {opens === null ? (
        <div className="workspace-crew-still">
          <span>{face.title}</span>
          {face.facts}
          {face.time}
        </div>
      ) : (
        <ListReadingRow {...face} onSelect={() => openSession(opens)} />
      )}
      {hasChanges ? (
        <IconButton label={`看「${name}」的改动`} size="icon" onClick={() => showChanges(session)}>
          <CompareIcon aria-hidden="true" />
        </IconButton>
      ) : null}
    </li>
  )
}

const DOES_SOMETHING: ReadonlySet<string> = new Set(['working', 'rework'])

/** Which copy each call is in; what was told of one is kept, for it may not be told again. */
function useLines(calls: readonly ToolCallTold[], found: readonly Found[]): readonly Line[] {
  const before = useRef(new Map<string, WorkspaceOwnCopyBody>())
  const laid = copiesLaid(
    calls,
    found.map(({ copy }) => copy),
    before.current,
  )
  useEffect(() => {
    laid.forEach((each, index) => {
      const call = calls[index]?.call ?? null
      if (call !== null && each.kind === 'laid') before.current.set(call, each.copy)
    })
  })
  return calls.map((call, index) => {
    const each = laid[index] ?? { kind: 'none' }
    const of = each.kind === 'laid' ? each.copy.copy : null
    return { call, laid: each, at: found.find(({ copy }) => copy.copy === of)?.at ?? null }
  })
}

const sessionDoing = ({ laid }: Line): readonly string[] =>
  laid.kind === 'laid' && laid.copy.session !== null && DOES_SOMETHING.has(laid.copy.stage.kind)
    ? [laid.copy.session.session]
    : []

type Reads = Readonly<{
  book: CopiesBook
  isKnown: boolean
  sourceName: (at: WorkspaceAt, source: string) => string
  doing: (session: string) => Doing
}>

/** What a line says of the copy it is in. */
function copyTold(
  { copy, isOld }: Extract<Laid, { kind: 'laid' }>,
  at: WorkspaceAt,
  { book, sourceName, doing: doingOf }: Reads,
): Omit<Told, 'name'> {
  const session = copy.session?.session ?? null
  const { standing, why, doing } = laneSaid(copy, {
    source: sourceName(at, copy.source),
    doing: session === null ? NOTHING : doingOf(session),
    landed: landingOf({ landings: book.landings(at, copy.source) }, copy),
  })
  return {
    state: standing.state,
    words: [why, doing, isOld ? OLD : null].filter(each => each !== null),
    opens: session,
    hasChanges: copy.stage.kind !== 'building' && !isUnchanged(copy),
  }
}

/** What a line says: of its copy where it has one, else of the call itself. */
function lineTold({ call, at, laid }: Line, reads: Reads): Told {
  const name = lineNameOf(call.arguments) ?? ''
  if (laid.kind === 'laid' && at !== null) return { name, ...copyTold(laid, at, reads) }
  const known = laid.kind === 'untold' ? 'untold' : reads.isKnown ? 'read' : 'unread'
  const { state, why } = callStanding(call, known)
  return { name, state, words: why === null ? [] : [why], opens: null, hasChanges: false }
}

/** The works one reply sent out in copies of their own: a line each, and what is told of it changes in its place. */
export function CrewBlock({
  kit,
  calls,
  ...whose
}: Whose & Readonly<{ kit: CrewKit; calls: readonly ToolCallTold[] }>) {
  const [element, isSeen] = useSeen()
  const { copies: book } = kit
  const places = usePlaces(kit.attached, whose)
  const { found, isLost, isKnown } = useCopies(kit, whose.scope, places, isSeen)
  const lines = useLines(calls, found)
  useLandings(book, lines, isSeen)
  const doing = useDoing(
    useSyncExternalStore(kit.doing.subscribe, kit.doing.get),
    whose.scope,
    isSeen ? lines.flatMap(sessionDoing) : [],
  )
  const sourceName = (at: WorkspaceAt, source: string): string =>
    places.find(({ instance }) => instance === source)?.name ?? book.nameOf(at, source) ?? '工作区'
  return (
    <div ref={element} className="workspace-crew" {...workspaceCrew.props}>
      <ul aria-label={`分出去的 ${String(calls.length)} 路`}>
        {lines.map((line, index) => (
          <CrewRow
            key={line.call.call ?? `${String(index)}`}
            told={lineTold(line, { book, isKnown, sourceName, doing })}
            kit={kit}
            session={whose.session}
          />
        ))}
      </ul>
      {isLost ? (
        <p role="status">
          {isKnown ? '现在读不到各到哪了，上面是上一次读到的。' : '现在读不到各到哪了。'}
        </p>
      ) : null}
    </div>
  )
}
