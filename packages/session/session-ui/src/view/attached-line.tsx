import { AddIcon, Button, FolderIcon, IconButton, RetryIcon } from '@omne-harness/ui-kit'
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type { Reader } from '@omne-harness/shell-contract'
import type { BackgroundCallsStore } from '../model/background-calls.ts'
import { asCopies, type CopiesTold } from '../model/copies-here.ts'
import { outcomeSentence } from '../model/notices.ts'
import {
  chipsHere,
  keyIn,
  chipsOf,
  EMPTIED_WORDS,
  GOING,
  goingChip,
  type Chip,
  type ChipAction,
  unwritableWords,
  type Doing,
} from '../model/line-chips.ts'
import { standingIn } from '../model/place-actions.ts'
import type { PickHow, PlaceAsking, PlaceAttempt } from '../model/place-change.ts'
import { placeKey } from '../model/place-memory.ts'
import {
  pathIn,
  resourceOf,
  toldCloser,
  type ResourceChoice,
  type SessionResource,
} from '../model/session-resources.ts'
import type { SessionWorkStore } from '../model/session-work.ts'
import type { InLine } from '../model/waiting-words.ts'
import type {
  AttachedHereView,
  WorkspaceSelectionStore,
  WorkspaceSelectionView,
} from '../model/workspace-selection.ts'
import { sessionComposerWorkspace } from '../parts.ts'
import { ChipRow } from './attached-chips.tsx'
import { ComposerKeysContext } from './composer.tsx'
import { LeftRunning } from './left-running.tsx'
import { usePaced, useReadAgain, type LogPoint } from './paced.ts'
import { PlaceNotice, PlacePopover, usePlaceAttempt, type PlacePicking } from './place-picker.tsx'
import { NO_COPIES_TOLD, useCopiesTold } from './use-copies-told.ts'
import { useOffered } from './use-offered.ts'

const NO_CHOICES = '现在没有能选的工作区'
const NOT_READ_YET = '还没读出挂着的是哪几个'
const ONE_MORE = '再挂一个工作区'

const FOLDER_LOOK_MS = 10_000

const EFFECTS = ['目录、文件范围和 AGENTS.md 从下一步起', 'Skill 等能力从下一轮起']
const RUNNING = '已经发出的动作在原来的目录做完'

function useDrbTitle(store: WorkspaceSelectionStore, tenant: string, drb: string | null) {
  const subscribe = useCallback(
    (listener: () => void) =>
      drb === null ? () => undefined : store.subscribeDrbTitle(tenant, drb, listener),
    [store, tenant, drb],
  )
  useEffect(() => {
    if (drb !== null) void store.loadDrbTitle(tenant, drb)
  }, [store, tenant, drb])
  return useSyncExternalStore(subscribe, () => (drb === null ? null : store.drbTitle(tenant, drb)))
}

/** What the line is drawn by. `shut`: why it can only be looked at, for a person; null while it can be changed. */
export type AttachedNow = Readonly<{
  log: LogPoint
  shut: string | null
  running: boolean
  inLine: InLine
}>

type LineProps = PlacePicking &
  AttachedNow &
  Readonly<{
    choice: ResourceChoice
    work: SessionWorkStore
    background: BackgroundCallsStore
    tenant: string
    session: string
    titleOf: (session: string) => string | null
    onOpenDrb?: (drb: string) => void
    copies?: Reader<CopiesTold>
  }>

function useSelection({ store, changes, tenant, session, log }: LineProps): WorkspaceSelectionView {
  const hasFailed = [store.read(tenant, session), store.here(tenant, session)].some(
    ({ kind }) => kind === 'unreadable',
  )
  const movedAt = useReadAgain(log, 'places', hasFailed)
  const folderLookedAt = usePaced(log.revision, FOLDER_LOOK_MS)
  useEffect(() => store.refresh(tenant, session), [store, tenant, session, movedAt, folderLookedAt])
  const subscribe = useCallback(
    (listener: () => void) =>
      store.subscribe(tenant, session, () => {
        changes.settle({ tenant, session })
        listener()
      }),
    [store, changes, tenant, session],
  )
  return useSyncExternalStore(subscribe, () => store.read(tenant, session))
}

/** What is attached as a person changes it, read again when whoever keeps it says it may have changed. */
function useHere({ store, changes, tenant, session }: LineProps): AttachedHereView {
  const subscribe = useCallback(
    (listener: () => void) =>
      store.subscribeHere(tenant, session, () => {
        changes.settle({ tenant, session })
        listener()
      }),
    [store, changes, tenant, session],
  )
  const view = useSyncExternalStore(subscribe, () => store.here(tenant, session))
  const isKept = view.kind !== 'absent'
  useEffect(
    () => (isKept ? store.watchHere(tenant, () => store.refresh(tenant, session)) : undefined),
    [store, tenant, session, isKept],
  )
  return view
}

function useNotes(
  { work, tenant, session, running, inLine }: LineProps,
  how: PickHow,
): readonly string[] {
  const subscribe = useCallback(
    (listener: () => void) => work.subscribe(tenant, session, listener),
    [work, tenant, session],
  )
  const { pending } = useSyncExternalStore(subscribe, () => work.read(tenant, session))
  const waiting =
    pending.kind === 'read'
      ? pending.items.filter(input => input.role === 'user' && inLine(input.position) !== undefined)
          .length
      : 0
  const count = `${pending.kind === 'read' && pending.more ? '至少 ' : ''}${String(waiting)}`
  return [
    ...EFFECTS,
    ...(running ? [RUNNING] : []),
    ...(waiting === 0 || how === 'attach' ? [] : [`排着的 ${count} 句会在新的工作区里做`]),
  ]
}

const atOf = (view: WorkspaceSelectionView): string | null =>
  view.kind === 'read' && view.emptied !== true ? placeKey(view.resource) : null

const NAMED_SESSIONS = 3

export function sessionsSaid(
  sessions: readonly string[],
  titleOf: LineProps['titleOf'],
  most = NAMED_SESSIONS,
): readonly string[] {
  const titles = sessions.map(titleOf).filter(title => title !== null && title !== '')
  const named = titles.slice(0, most).map(title => `「${String(title)}」`)
  const rest = sessions.length - named.length
  if (rest === 0) return named
  return [...named, `${named.length === 0 ? '' : '另外 '}${String(rest)} 个会话`]
}

/** Others work with the same DRB: nothing is done until the person says which way. */
function AskWay({
  asking,
  title,
  titleOf,
  back,
}: {
  readonly asking: PlaceAsking
  readonly title: string | null
  readonly titleOf: LineProps['titleOf']
  readonly back: () => void
}) {
  const [unfolded, unfold] = useState(false)
  const drb = title === null ? '这份 DRB' : `「${title}」`
  const { aim, sessions } = asking
  const some = sessionsSaid(sessions, titleOf)
  const all = sessionsSaid(sessions, titleOf, sessions.length)
  const answered = (run: () => void) => () => {
    run()
    back()
  }
  return (
    <div className="omne-attached-ask" role="group" aria-label={`${drb}别的会话也在用`}>
      <p role="status">
        {`这次要${aim}。${drb}还有别的会话在用：${(unfolded ? all : some).join('、')}。`}
      </p>
      <div className="omne-attached-ways">
        <Button
          size="compact"
          variant="outline"
          onClick={answered(() => asking.choose('together'))}
        >
          大家一起改
        </Button>
        <Button size="compact" variant="outline" onClick={answered(() => asking.choose('copy'))}>
          复制一份只给这里
        </Button>
        <Button size="compact" variant="ghost" onClick={answered(asking.leave)}>
          先不改
        </Button>
        {all.join() === some.join() ? null : (
          <Button
            size="compact"
            variant="ghost"
            aria-expanded={unfolded}
            onClick={() => unfold(was => !was)}
          >
            {unfolded ? '收起' : '列出全部'}
          </Button>
        )}
      </div>
    </div>
  )
}

function Unread({ words, again }: { readonly words: string; readonly again: () => void }) {
  return (
    <span role="status">
      {words}
      <IconButton label="再读一次" size="icon-compact" onClick={again}>
        <RetryIcon aria-hidden="true" />
      </IconButton>
    </span>
  )
}

type Opened = Readonly<{ words: string; how: PickHow }>

function doingOn(
  { changes, tenant, session }: LineProps,
  open: Doing['open'],
  back: () => void,
): Doing {
  const at = { tenant, session }
  return {
    open,
    act(act, { key, ref, name }) {
      const place = { key, ref }
      const change =
        act === 'main'
          ? ({ kind: 'make-main', place } as const)
          : act === 'detach'
            ? ({ kind: 'detach', place } as const)
            : ({ kind: 'set-read-only', place, readonly: act === 'read-only' } as const)
      void changes.change(at, change, name)
      back()
    },
    letGo(held) {
      void changes.letGo(at, held)
      back()
    },
  }
}

function Told({
  attempt,
  view,
  now,
  back,
  ...line
}: LineProps &
  Readonly<{
    attempt: PlaceAttempt
    view: WorkspaceSelectionView
    now: AttachedHereView
    back: () => void
  }>) {
  const { changes, background, tenant, session, shut, titleOf } = line
  const at = { tenant, session }
  const title = now.kind === 'read' ? (now.here.drb?.title ?? null) : null
  return (
    <>
      {attempt.kind === 'asking' && shut === null ? (
        <AskWay asking={attempt} title={title} titleOf={titleOf} back={back} />
      ) : null}
      <LeftRunning changes={changes} store={background} now={view} here={now} {...at} back={back} />
      <PlaceNotice
        attempt={attempt}
        shut={shut !== null}
        onAgain={back}
        onDismiss={() => {
          changes.dismiss(at)
          back()
        }}
      />
    </>
  )
}

const placesIn = (resource: SessionResource) =>
  resource.kind === 'attached'
    ? resource.places.map(place => ({ key: keyIn(place), at: place }))
    : []

const actionsOn = (line: LineProps, drb: string | null): readonly ChipAction[] => {
  const { choice, tenant, session, onOpenDrb } = line
  return [
    { label: '换成别的…', run: () => void choice.ask(tenant, session) },
    ...(drb === null || onOpenDrb === undefined
      ? []
      : [{ label: '打开这份 DRB', run: () => onOpenDrb(drb) }]),
  ]
}

/** The last line of the composer's sheet: what the session works in, and where a person changes it. */
export function AttachedLine(props: LineProps) {
  const { store, memory, changes, pickDirectory, choice, tenant, session, shut } = props
  const { onOpenDrb } = props
  const view = useSelection(props)
  const now = useHere(props)
  const here = now.kind === 'read' ? now.here : null
  const drb = view.kind === 'read' && view.resource?.kind === 'drb' ? view.resource.drb : null
  const title = useDrbTitle(store, tenant, drb)
  const [opened, setOpened] = useState<Opened | null>(null)
  const attempt = usePlaceAttempt(changes, tenant, session)
  const notes = useNotes(props, opened?.how ?? 'replace')
  const handles = useContext(ComposerKeysContext)?.handles
  const choices = useOffered(store, tenant, shut === null)
  const offeredDrbs = useOffered(store.drbs, tenant, shut === null)
  const offered = choices.kind !== 'absent' || offeredDrbs.kind !== 'absent'
  const pathOf = pathIn(choices)
  const going = attempt.kind === 'going'
  const isBehind = now.kind === 'unread' || now.kind === 'unreadable'
  const why = shut ?? (offered ? (going ? GOING : isBehind ? NOT_READ_YET : null) : NO_CHOICES)
  const open = useCallback((how: PickHow, words = '') => setOpened({ how, words }), [])
  useEffect(
    () => choice.show({ tenant, session, why, open: words => open('replace', words) }),
    [choice, tenant, session, why, open],
  )
  useEffect(() => {
    if (why !== null) setOpened(null)
  }, [why])
  const resource = toldCloser(resourceOf(view, title), here, pathOf)
  const back = (): void => handles?.current()?.focus()
  const doing = why === null ? doingOn(props, open, back) : null
  const actions = why === null ? actionsOn(props, drb) : []
  // With nobody to list workspaces there is none to choose: the line only says where that is.
  const plain = view.kind === 'read' && view.resource === null && !offered ? view.directory : null
  const isPlaced = here !== null && (here.places.length > 0 || here.drb?.named === true)
  const kept =
    here === null
      ? []
      : chipsHere({ ...here, drb: null, places: [] }, resource, doing, onOpenDrb, pathOf)
  const standing: readonly Chip[] =
    plain !== null
      ? []
      : isPlaced
        ? chipsHere(here, resource, doing, onOpenDrb, pathOf)
        : [...chipsOf(resource).map(chip => ({ ...chip, actions })), ...kept]
  const copies = useCopiesTold(
    props.copies ?? NO_COPIES_TOLD,
    tenant,
    isPlaced ? here.places : placesIn(resource),
  )
  // It shows where the session is going at once, and goes back to where it is when it did not get there.
  const shown = !going
    ? asCopies(standing, copies)
    : attempt.ahead === null
      ? [{ key: 'going', words: attempt.name, hint: GOING, goes: true } as const]
      : attempt.ahead.map(goingChip)
  const line = useRef<HTMLDivElement>(null)
  const sheet = useRef<Element | null>(null)
  useLayoutEffect(() => {
    sheet.current = line.current?.closest('.omne-composer') ?? line.current
  })
  const unwritable = view.kind === 'read' && view.emptied !== true ? view.unwritable : undefined
  const reload = (): void => {
    void store.load(tenant, session)
    back()
  }
  const isOneOnly = now.kind === 'one-only'
  const canAttach = isPlaced || (isOneOnly && resource.kind === 'attached')
  const attachOne = (): void => {
    if (!isOneOnly) return open('attach')
    changes.onlyOne({ tenant, session })
  }
  return (
    <PlacePopover
      store={store}
      memory={memory}
      changes={changes}
      {...(pickDirectory === undefined ? {} : { pickDirectory })}
      label={opened?.how === 'attach' ? ONE_MORE : '换或挂工作区'}
      tenant={tenant}
      session={session}
      standing={standingIn(atOf(view), here)}
      how={opened?.how ?? 'replace'}
      words={opened?.words ?? ''}
      notes={notes}
      open={opened !== null}
      onClose={() => setOpened(null)}
      focusNext={back}
      side="top"
      anchor={sheet}
    >
      <div
        ref={line}
        className="omne-attached"
        aria-busy={going || undefined}
        {...sessionComposerWorkspace.props}
      >
        {resource.kind === 'unreadable' ? (
          <Unread
            words={`读不出在哪个工作区：${outcomeSentence(resource.reason)}`}
            again={reload}
          />
        ) : (
          <>
            {resource.kind === 'unread' ? null : (
              <FolderIcon aria-hidden="true" className="omne-attached-mark" />
            )}
            {plain === null ? null : <span>工作目录：{plain}</span>}
            {shown.length === 0 ? null : (
              <ChipRow
                key={session}
                chips={shown}
                open={opened !== null}
                end={
                  canAttach && (doing !== null || going) ? (
                    <IconButton
                      label={ONE_MORE}
                      size="icon-compact"
                      aria-haspopup="dialog"
                      aria-expanded={opened?.how === 'attach'}
                      disabled={going}
                      onClick={attachOne}
                    >
                      <AddIcon aria-hidden="true" />
                    </IconButton>
                  ) : null
                }
              />
            )}
            {resource.kind === 'emptied' && !going ? <span>{EMPTIED_WORDS}</span> : null}
            {unwritable === undefined || going ? null : (
              <span role="status" className="omne-attached-unwritable">
                {unwritableWords(unwritable, here?.held ?? [])}
              </span>
            )}
            {now.kind === 'unreadable' && shut === null ? (
              <Unread words={`现在改不了：${now.reason}`} again={reload} />
            ) : null}
          </>
        )}
        <Told {...props} attempt={attempt} view={view} now={now} back={back} />
      </div>
    </PlacePopover>
  )
}
