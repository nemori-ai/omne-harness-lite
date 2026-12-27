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
import type { WorkspaceCopyBody } from '@omne-harness/workspace-protocol'
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { isClosed, type CopiesBook, type WorkspaceAt } from '../model/copies-book.ts'
import { callStanding, copyOf, lineNameOf } from '../model/crew-calls.ts'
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
  openSession: (scope: string, session: string) => void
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
function useLandings(book: CopiesBook, found: readonly Found[], isSeen: boolean): void {
  const sources = [...new Set(found.map(({ at, copy }) => JSON.stringify([at, copy.source])))]
  const named = sources.join('\n')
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

const hasChanged = (copy: WorkspaceCopyBody): boolean =>
  copy.kind === 'own' && copy.stage.kind !== 'building' && !isUnchanged(copy)
const isUnchanged = (copy: Extract<WorkspaceCopyBody, { kind: 'own' }>): boolean =>
  (copy.stage.kind === 'done' || isClosed(copy)) &&
  'landed' in copy.stage &&
  copy.stage.landed === null

function CrewRow({ told, kit, whose }: Readonly<{ told: Told; kit: CrewKit; whose: Whose }>) {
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
        <ListReadingRow {...face} onSelect={() => openSession(whose.scope, opens)} />
      )}
      {hasChanges ? (
        <IconButton
          label={`看「${name}」的改动`}
          size="icon"
          onClick={() => showChanges(whose.session)}
        >
          <CompareIcon aria-hidden="true" />
        </IconButton>
      ) : null}
    </li>
  )
}

const DOES_SOMETHING: ReadonlySet<string> = new Set(['working', 'rework'])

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
  const lines = calls.map(call => {
    const copy = copyOf(
      call,
      found.map(each => each.copy),
    )
    return { call, of: found.find(each => each.copy === copy) ?? null }
  })
  useLandings(
    book,
    lines.flatMap(({ of }) => of ?? []),
    isSeen,
  )
  const sessions = lines.flatMap(({ of }) =>
    of?.copy.kind === 'own' && DOES_SOMETHING.has(of.copy.stage.kind)
      ? (of.copy.session?.session ?? [])
      : [],
  )
  const doing = useDoing(
    useSyncExternalStore(kit.doing.subscribe, kit.doing.get),
    whose.scope,
    isSeen ? sessions : [],
  )
  const toldOf = ({ call, of }: (typeof lines)[number]): Told => {
    const name = lineNameOf(call.arguments) ?? ''
    if (of === null || of.copy.kind !== 'own') {
      const { state, why } = callStanding(call, isKnown)
      const words = why === null ? [] : [why]
      return { name, state, words, opens: null, hasChanges: false }
    }
    const { at, copy } = of
    const session = copy.session?.session ?? null
    const source = places.find(({ instance }) => instance === copy.source)?.name ?? '工作区'
    const {
      standing,
      why,
      doing: now,
    } = laneSaid(copy, {
      source,
      doing: session === null ? NOTHING : doing(session),
      landed: landingOf({ landings: book.landings(at, copy.source) }, copy),
    })
    return {
      name,
      state: standing.state,
      words: [why, now].filter(each => each !== null),
      opens: session,
      hasChanges: hasChanged(copy),
    }
  }
  return (
    <div ref={element} className="workspace-crew" {...workspaceCrew.props}>
      <ul aria-label={`分出去的 ${String(calls.length)} 路`}>
        {lines.map((line, index) => (
          <CrewRow
            key={line.call.call ?? `${String(index)}`}
            told={toldOf(line)}
            kit={kit}
            whose={whose}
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
