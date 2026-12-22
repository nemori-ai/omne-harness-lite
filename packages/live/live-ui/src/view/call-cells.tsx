import {
  Button,
  CallIcon,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
  HangUpIcon,
  IconButton,
  InlineNotice,
  MicrophoneIcon,
  MutedIcon,
  Switch,
} from '@omne-harness/ui-kit'
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { LiveCellProps, LivePlace } from '../face.ts'
import { voiceOf, type CallDevice, type DeviceView } from '../model/connection.ts'
import {
  callWord,
  hear,
  LEVEL_EVERY_MS,
  NOT_HEARD,
  shownLevel,
  type Heard,
  type Levels,
} from '../model/level.ts'
import { offeredSources, switchable, type SourceBoard, type SourcesView } from '../model/sources.ts'
import { lengthText, noticeText } from '../model/words.ts'
import {
  liveCallBusy,
  liveCallEntry,
  liveCallMic,
  liveCallSources,
  liveCallStatus,
  liveCallTime,
} from '../parts.ts'

export type RunControl = Readonly<{ running(): boolean; stop(): void }>

/** What the cells read: the device and the sources of a session, the round, the grace, the clock. */
export type CellWorld = Readonly<{
  device(place: LivePlace): CallDevice | undefined
  board(place: LivePlace): SourceBoard | null
  run: RunControl
  graceMs: number
  now(): number
}>

const NO_DEVICE = { subscribe: () => () => {}, read: () => null }
const UNREAD: SourcesView = { kind: 'unread' }
const NO_BOARD = { subscribe: () => () => {}, read: () => UNREAD }
const SILENT: Levels = { remote: null, local: null }
const UNHEARD: Readonly<{ heard: Heard; levels: Levels }> = { heard: NOT_HEARD, levels: SILENT }

function useView(device: CallDevice | undefined): DeviceView | null {
  const held = device ?? NO_DEVICE
  return useSyncExternalStore(held.subscribe, held.read)
}

function useSources(board: SourceBoard | null): SourcesView {
  const held = board ?? NO_BOARD
  return useSyncExternalStore(held.subscribe, held.read)
}

/** Re-reads once a second while there is a line: the length of the call, and whether a round still runs. */
function useTick(active: boolean): void {
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!active) return undefined
    const handle = setInterval(() => setTick(tick => tick + 1), 1000)
    return () => clearInterval(handle)
  }, [active])
}

/** The two sides' voices from the moment this one is heard: the word they make, and how far the mark reaches. */
function useVoices(device: CallDevice | undefined, view: DeviceView | null, now: () => number) {
  const on = view !== null && voiceOf(view.state) !== 'closed'
  const [voices, setVoices] = useState(UNHEARD)
  useEffect(() => {
    setVoices(UNHEARD)
    if (!on || device === undefined) return undefined
    const handle = setInterval(() => {
      const levels = device.levels()
      setVoices(was => ({ heard: hear(was.heard, levels, now()), levels }))
    }, LEVEL_EVERY_MS)
    return () => clearInterval(handle)
  }, [on, device, now])
  const word = callWord(voices.heard, now(), view?.muted === true)
  return { word, metered: voices.heard.metered, reach: shownLevel(word, voices.levels) }
}

/** Reads the sources again where they change meaning: before a call (what opens) and once it is on (what runs). */
function useBoardRead(board: SourceBoard | null, phase: string | undefined): void {
  const moment = phase === 'idle' || phase === 'in-call' ? phase : null
  useEffect(() => {
    if (board !== null && moment !== null) void board.refresh()
  }, [board, moment])
}

/** A call waits for a round only while it takes nothing the person says: a round under a call that does is the call's own. */
const busyOf = ({ state }: DeviceView, run: RunControl): boolean =>
  state.phase !== 'idle' && state.voice === 'closed' && run.running()

const STRETCH = [2.2, 4, 3] as const

/** The open line, drawn: three dots of ink stretching with the voice heard now, the middle one furthest (`STRETCH`, at a full level); or the microphone unmetered. */
function Line({ metered, reach }: { readonly metered: boolean; readonly reach: number }) {
  return (
    <span className="omne-live-mic" role="img" aria-label="麦克风开着" {...liveCallMic.props}>
      {metered ? (
        <span className="omne-live-meter" aria-hidden="true">
          {STRETCH.map(stretch => (
            <i key={stretch} style={{ transform: `scaleY(${(1 + reach * stretch).toFixed(2)})` }} />
          ))}
        </span>
      ) : (
        <MicrophoneIcon aria-hidden="true" />
      )}
    </span>
  )
}

export function callCells(world: CellWorld) {
  function Entry(place: LivePlace) {
    const device = world.device(place)
    const view = useView(device)
    const board = world.board(place)
    const sources = useSources(board)
    useBoardRead(board, view?.state.phase)
    if (device === undefined || view?.state.phase !== 'idle') return null
    return (
      <span className="omne-live-entry" {...liveCallEntry.props}>
        <Chooser board={board} sources={sources} />
        <IconButton
          label="通话"
          onClick={() => device.press(board === null ? undefined : offeredSources(sources))}
        >
          <CallIcon aria-hidden="true" />
        </IconButton>
      </span>
    )
  }

  function Status({ at, ...place }: LiveCellProps) {
    const device = world.device(place)
    const view = useView(device)
    useTick(view !== null && view.state.phase !== 'idle')
    const voices = useVoices(device, view, world.now)
    if (device === undefined || view === null) return null
    const { state } = view
    if (state.phase === 'idle') {
      const said = view.notice === null ? null : noticeText(view.notice, world.graceMs, view.unsent)
      return said === null ? null : <InlineNotice tone={said.tone}>{said.text}</InlineNotice>
    }
    if (state.phase !== 'in-call') {
      const heard = state.voice === 'kept'
      const waiting = busyOf(view, world.run) ? '这一轮结束后接通' : '接通中'
      return (
        <span className="omne-live-status" data-at={at} {...liveCallStatus.props}>
          {heard ? <Line metered={voices.metered} reach={voices.reach} /> : null}
          <span className="omne-live-word" role="status">
            {heard ? '请说，正在接通' : waiting}
          </span>
        </span>
      )
    }
    return (
      <span className="omne-live-status" data-at={at} {...liveCallStatus.props}>
        <span className="sr-only" role="status">
          已接通
        </span>
        {view.muted ? null : <Line metered={voices.metered} reach={voices.reach} />}
        <span className="omne-live-word" data-word={voices.word}>
          {voices.word}
        </span>
        <span className="omne-live-time" role="timer" aria-label="通话时长" {...liveCallTime.props}>
          {lengthText(world.now() - state.since)}
        </span>
      </span>
    )
  }

  function Waits({ at, ...place }: LiveCellProps) {
    const device = world.device(place)
    const view = useView(device)
    useTick(view !== null && view.state.phase !== 'idle')
    if (device === undefined || view === null || !busyOf(view, world.run)) return null
    return (
      <span className="omne-live-waits" data-at={at} {...liveCallBusy.props}>
        <Button variant="outline" size="compact" onClick={() => world.run.stop()}>
          停下这一轮并通话
        </Button>
        <Button variant="ghost" size="compact" onClick={() => device.hangUp()}>
          取消
        </Button>
      </span>
    )
  }

  function Mute({ at, ...place }: LiveCellProps) {
    const device = world.device(place)
    const view = useView(device)
    if (device === undefined || view?.state.phase !== 'in-call') return null
    return (
      <IconButton
        label="静音"
        data-at={at}
        aria-pressed={view.muted}
        onClick={() => device.mute(!view.muted)}
      >
        {view.muted ? <MutedIcon aria-hidden="true" /> : <MicrophoneIcon aria-hidden="true" />}
      </IconButton>
    )
  }

  function HangUp({ at, ...place }: LiveCellProps) {
    const device = world.device(place)
    const view = useView(device)
    useTick(view !== null && view.state.phase !== 'idle')
    if (device === undefined || view === null || view.state.phase === 'idle') return null
    if (busyOf(view, world.run)) return null
    return (
      <IconButton
        label="挂断"
        variant={at === 'stage' ? 'destructive' : 'ghost'}
        className="omne-live-hang-up"
        data-at={at}
        onClick={() => device.hangUp()}
      >
        <HangUpIcon aria-hidden="true" />
      </IconButton>
    )
  }

  function Sources({ at, ...place }: LiveCellProps) {
    const device = world.device(place)
    const view = useView(device)
    const board = world.board(place)
    const sources = useSources(board)
    const leg = device?.leg() ?? null
    if (board === null || view?.state.phase !== 'in-call' || leg === null) return null
    if (sources.kind !== 'listed' || sources.sources.length === 0) return null
    return (
      <span className="omne-live-sources" data-at={at} {...liveCallSources.props}>
        {sources.sources.map(source =>
          switchable(source) ? (
            <label key={source.source} className="omne-live-source">
              <Switch
                size="sm"
                checked={sources.chosen.has(source.source)}
                onCheckedChange={on => void board.switch(leg, source.source, on)}
              />
              {source.label}
            </label>
          ) : (
            <label key={source.source} className="omne-live-source" data-conflict="">
              <Switch size="sm" checked={false} disabled />
              {CONFLICT}
            </label>
          ),
        )}
        {sources.failed === null ? null : (
          <InlineNotice tone="caution" role="alert">
            {sources.failed.text}
          </InlineNotice>
        )}
      </span>
    )
  }

  return { Entry, Status, Waits, Sources, Mute, HangUp }
}

const CONFLICT = '有一项来源两份内容不同，没有启用'

/** Before a call: which sources it opens, beside the call button; only where there are sources. */
function Chooser({
  board,
  sources,
}: {
  readonly board: SourceBoard | null
  readonly sources: SourcesView
}) {
  if (board === null || sources.kind !== 'listed' || sources.sources.length === 0) return null
  const named = sources.sources.filter(switchable)
  const chosen = named.filter(source => sources.chosen.has(source.source))
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="compact"
          className="omne-live-chooser"
          data-chosen={chosen.length > 0 ? '' : undefined}
        >
          {chosen.length === 0 ? '输入来源' : chosen.map(source => source.label).join('、')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {sources.sources.map(source =>
          switchable(source) ? (
            <DropdownMenuCheckboxItem
              key={source.source}
              checked={sources.chosen.has(source.source)}
              onCheckedChange={on => board.choose(source.source, on)}
              onSelect={event => event.preventDefault()}
            >
              {source.label}
            </DropdownMenuCheckboxItem>
          ) : (
            <DropdownMenuCheckboxItem key={source.source} checked={false} disabled>
              {CONFLICT}
            </DropdownMenuCheckboxItem>
          ),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
