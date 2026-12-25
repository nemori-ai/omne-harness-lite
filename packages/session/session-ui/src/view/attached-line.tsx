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
import type { BackgroundCallsStore } from '../model/background-calls.ts'
import { outcomeSentence } from '../model/notices.ts'
import {
  chipsHere,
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
import type { PickHow, PlaceAsking } from '../model/place-change.ts'
import { placeKey } from '../model/place-memory.ts'
import { resourceOf, type ResourceChoice } from '../model/session-resources.ts'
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
import { REREAD_EVERY_MS, usePaced } from './paced.ts'
import { PlaceNotice, PlacePopover, usePlaceAttempt, type PlacePicking } from './place-picker.tsx'
import { useOffered } from './use-offered.ts'

const NO_CHOICES = '现在没有能选的工作区'
const NOT_READ_YET = '还没读出挂着的是哪几个'
const ONE_MORE = '再挂一个工作区'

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
  revision: string | null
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
  }>

function useSelection({
  store,
  changes,
  tenant,
  session,
  revision,
}: LineProps): WorkspaceSelectionView {
  const at = usePaced(revision, REREAD_EVERY_MS)
  useEffect(() => void store.load(tenant, session), [store, tenant, session, at])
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
    () => (isKept ? store.watchHere(tenant, () => void store.load(tenant, session)) : undefined),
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
): readonly string[] {
  const titles = sessions.map(titleOf).filter(title => title !== null && title !== '')
  const named = titles.slice(0, NAMED_SESSIONS).map(title => `「${String(title)}」`)
  const rest = sessions.length - named.length
  if (rest === 0) return named
  return [...named, `${named.length === 0 ? '' : '另外 '}${String(rest)} 个会话`]
}

/** Others work with the same DRB: nothing is done until the person says which way. */
function AskWay({
  asking,
  title,
  titleOf,
}: {
  readonly asking: PlaceAsking
  readonly title: string | null
  readonly titleOf: LineProps['titleOf']
}) {
  const drb = title === null ? '这份 DRB' : `「${title}」`
  return (
    <div className="omne-attached-ask" role="group" aria-label={`${drb}别的会话也在用`}>
      <p role="status">
        {`${drb}还有别的会话在用：${sessionsSaid(asking.sessions, titleOf).join('、')}。`}
      </p>
      <div className="omne-attached-ways">
        <Button size="compact" variant="outline" onClick={() => asking.choose('together')}>
          大家一起改
        </Button>
        <Button size="compact" variant="outline" onClick={() => asking.choose('copy')}>
          复制一份只给这里
        </Button>
        <Button size="compact" variant="ghost" onClick={asking.leave}>
          先不改
        </Button>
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

/** The last line of the composer's sheet: what the session works in, and where a person changes it. */
export function AttachedLine(props: LineProps) {
  const { store, memory, changes, pickDirectory, choice, tenant, session, shut } = props
  const { onOpenDrb, titleOf } = props
  const view = useSelection(props)
  const now = useHere(props)
  const here = now.kind === 'read' ? now.here : null
  const drb = view.kind === 'read' && view.resource?.kind === 'drb' ? view.resource.drb : null
  const title = useDrbTitle(store, tenant, drb)
  const [opened, setOpened] = useState<Opened | null>(null)
  const attempt = usePlaceAttempt(changes, tenant, session)
  const notes = useNotes(props, opened?.how ?? 'replace')
  const handles = useContext(ComposerKeysContext)?.handles
  const offered = [
    useOffered(store, tenant, shut === null).kind,
    useOffered(store.drbs, tenant, shut === null).kind,
  ].some(kind => kind !== 'absent')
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
  const resource = resourceOf(view, title)
  const back = (): void => handles?.current()?.focus()
  const doing = why === null ? doingOn(props, open, back) : null
  const actions: readonly ChipAction[] =
    why === null
      ? [
          { label: '换成别的…', run: () => void choice.ask(tenant, session) },
          ...(drb === null || onOpenDrb === undefined
            ? []
            : [{ label: '打开这份 DRB', run: () => onOpenDrb(drb) }]),
        ]
      : []
  // With nobody to list workspaces there is none to choose: the line only says where that is.
  const plain = view.kind === 'read' && view.resource === null && !offered ? view.directory : null
  const isPlaced = here !== null && (here.places.length > 0 || here.drb?.named === true)
  const kept =
    here === null ? [] : chipsHere({ ...here, drb: null, places: [] }, resource, doing, onOpenDrb)
  const standing: readonly Chip[] =
    plain !== null
      ? []
      : isPlaced
        ? chipsHere(here, resource, doing, onOpenDrb)
        : [...chipsOf(resource).map(chip => ({ ...chip, actions })), ...kept]
  // It shows where the session is going at once, and goes back to where it is when it did not get there.
  const shown = !going
    ? standing
    : attempt.ahead === null
      ? [{ key: 'going', words: attempt.name, hint: GOING, goes: true } as const]
      : attempt.ahead.map(goingChip)
  const line = useRef<HTMLDivElement>(null)
  const sheet = useRef<Element | null>(null)
  useLayoutEffect(() => {
    sheet.current = line.current?.closest('.omne-composer') ?? line.current
  })
  const unwritable = view.kind === 'read' && view.emptied !== true ? view.unwritable : undefined
  const reload = (): void => void store.load(tenant, session)
  const canAttach = doing !== null && isPlaced
  return (
    <PlacePopover
      store={store}
      memory={memory}
      changes={changes}
      {...(pickDirectory === undefined ? {} : { pickDirectory })}
      label="换工作区"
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
                  canAttach ? (
                    <IconButton
                      label={ONE_MORE}
                      size="icon-compact"
                      aria-haspopup="dialog"
                      aria-expanded={opened?.how === 'attach'}
                      onClick={() => open('attach')}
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
        {attempt.kind === 'asking' ? (
          <AskWay asking={attempt} title={here?.drb?.title ?? null} titleOf={titleOf} />
        ) : null}
        <LeftRunning
          changes={changes}
          store={props.background}
          now={view}
          tenant={tenant}
          session={session}
        />
        <PlaceNotice attempt={attempt} onDismiss={() => changes.dismiss({ tenant, session })} />
      </div>
    </PlacePopover>
  )
}
