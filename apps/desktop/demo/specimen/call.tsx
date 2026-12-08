import { useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  AppTooltipProvider,
  AttachIcon,
  AudioIcon,
  Button,
  DeviceIcon,
  FigureSeat,
  FigureStage,
  IconButton,
  SendIcon,
  StopIcon,
  Textarea,
} from '@omne-harness/ui-kit'
import '@omne-harness/session-ui/session-ui.css'
import '@omne-harness/live-ui/live-ui.css'
import type {
  CallDevice,
  DeviceView,
} from '../../../../packages/live/live-ui/src/model/connection.ts'
import type { Levels } from '../../../../packages/live/live-ui/src/model/level.ts'
import type {
  SourceBoard,
  SourcesView,
} from '../../../../packages/live/live-ui/src/model/sources.ts'
import { callCells } from '../../../../packages/live/live-ui/src/view/call-cells.tsx'
import type {
  BackgroundCallsStore,
  BackgroundCallsView,
} from '../../../../packages/session/session-ui/src/model/background-calls.ts'
import type {
  CallStanding,
  SessionCallFace,
} from '../../../../packages/session/session-ui/src/model/call-face.ts'
import type {
  CallBlock,
  CallSaid,
} from '../../../../packages/session/session-ui/src/model/live-call.ts'
import { HandedWork } from '../../../../packages/session/session-ui/src/view/background-pane.tsx'
import { NativeCall } from '../../../../packages/session/session-ui/src/view/call-places.tsx'
import { CallTranscript } from '../../../../packages/session/session-ui/src/view/call-transcript.tsx'
import './styles.css'
import './call.css'

/** The moments of a call the specimen draws, from data: the ones a walk cannot bring about on purpose in the app. */
const MOMENTS = [
  'idle',
  'busy',
  'connecting',
  'talk',
  'work',
  'ask',
  'muted',
  'notice',
  'done',
] as const
type Moment = (typeof MOMENTS)[number]

const query = new URLSearchParams(location.search)
const pick = <T extends string>(name: string, among: readonly T[], fallback: T): T => {
  const asked = query.get(name)
  return among.includes(asked as T) ? (asked as T) : fallback
}
const START: Moment = pick('moment', MOMENTS, 'talk')
const STAGED = query.has('stage')
const SOURCES = query.has('sources')
const VOICE = pick('voice', ['agent', 'person', 'none'] as const, 'agent')
const PLACE = { tenant: 'tenant', session: 'session' }
document.documentElement.dataset['theme'] = pick('theme', ['light', 'dark'] as const, 'light')
const CALL = 'call-1'
const SINCE = Date.now() - 41_000

const LINES: readonly CallSaid[] = [
  {
    kind: 'said',
    key: 'l1',
    who: 'user',
    text: '刚才说的项目代号是什么？几点、在哪里演示？',
    atMs: 8000,
  },
  {
    kind: 'said',
    key: 'l2',
    who: 'agent',
    text: '项目代号是海獭，周五下午三点在三楼会议室演示。',
    atMs: 11_000,
  },
  {
    kind: 'said',
    key: 'l3',
    who: 'user',
    text: '请读一下工作目录里的 note.txt，告诉我里面写的词。',
    atMs: 24_000,
  },
  { kind: 'said', key: 'l4', who: 'agent', text: '好，我让后台去读，读到了告诉你。', atMs: 29_000 },
]
const ASKING: CallSaid = {
  kind: 'said',
  key: 'l5',
  who: 'agent',
  text: '后台想运行一条删除命令，要你点一下。',
  atMs: 38_000,
}

function viewOf(moment: Moment, muted: boolean): DeviceView {
  const idle = { state: { phase: 'idle' }, muted: false, legTaken: false } as const
  if (moment === 'idle' || moment === 'done') return { ...idle, notice: null }
  if (moment === 'notice') return { ...idle, notice: { kind: 'unreachable' } }
  if (moment === 'busy' || moment === 'connecting')
    return {
      state: { phase: 'awaiting', request: 'r', leg: null },
      notice: null,
      muted: false,
      legTaken: false,
    }
  return {
    state: { phase: 'in-call', request: 'r', leg: 'leg', answer: 'a', since: SINCE },
    notice: null,
    muted: muted || moment === 'muted',
    legTaken: true,
  }
}

/** A voice that rises and falls like speech, so the mark has something real-shaped to follow. */
const voiceNow = (): number => {
  const t = Date.now() / 1000
  return Math.max(0, 0.11 * Math.abs(Math.sin(t * 5.1)) * (0.55 + 0.45 * Math.sin(t * 1.3)))
}

function fakeDevice(read: () => Moment, to: (moment: Moment) => void) {
  const listeners = new Set<() => void>()
  let muted = false
  let seen: { moment: Moment; muted: boolean; view: DeviceView } | null = null
  const device = {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    read: () => {
      const moment = read()
      if (seen?.moment !== moment || seen.muted !== muted)
        seen = { moment, muted, view: viewOf(moment, muted) }
      return seen.view
    },
    levels: (): Levels => ({
      remote: VOICE === 'agent' ? voiceNow() : VOICE === 'none' ? null : 0,
      local: VOICE === 'person' ? voiceNow() : VOICE === 'none' ? null : 0,
    }),
    leg: () => 'leg',
    press: () => to('connecting'),
    mute: (on: boolean) => {
      muted = on
      for (const listener of listeners) listener()
    },
    hangUp: () => to('done'),
  }
  return { device: device as unknown as CallDevice, changed: () => listeners.forEach(l => l()) }
}

function fakeBoard(): SourceBoard {
  const listeners = new Set<() => void>()
  let chosen = new Set(['screen.share'])
  let view: SourcesView | null = null
  const sources = [
    { source: 'screen.share', label: '共享屏幕', default: true, on: true },
    { source: 'notes.ticker', label: '会议记录', default: false, on: false },
  ]
  const set = (source: string, on: boolean) => {
    chosen = new Set(chosen)
    if (on) chosen.add(source)
    else chosen.delete(source)
    view = null
    for (const listener of listeners) listener()
  }
  return {
    read: () => (view ??= { kind: 'listed', sources, chosen, failed: null }),
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    refresh: async () => {},
    choose: set,
    switch: async (_leg: string, source: string, on: boolean) => set(source, on),
  } as unknown as SourceBoard
}

function backgroundOf(moment: Moment): BackgroundCallsStore {
  const working = moment === 'work' || moment === 'ask'
  const view: BackgroundCallsView = {
    kind: 'listed',
    calls: working
      ? ([
          {
            id: 'b1',
            status: 'running',
            label: { tool: 'Shell', command: 'execute', intent: '读 note.txt' },
            producer: { call: 'tool-1' },
          },
        ] as unknown as Extract<BackgroundCallsView, { kind: 'listed' }>['calls'])
      : [],
  }
  return { read: () => view, subscribe: () => () => {} } as unknown as BackgroundCallsStore
}

function Decision() {
  return (
    <article className="specimen-decision">
      <p>
        运行 <code>rm -rf build</code>？
      </p>
      <div>
        <Button variant="outline" size="compact">
          允许这一次
        </Button>
        <Button variant="ghost" size="compact">
          拒绝
        </Button>
      </div>
    </article>
  )
}

function saidAt(moment: Moment): readonly CallSaid[] {
  if (moment === 'talk' || moment === 'muted') return LINES.slice(0, 2)
  if (moment === 'work') return LINES
  return moment === 'ask' ? [...LINES, ASKING] : []
}

function blockOf(moment: Moment): CallBlock | null {
  const said = moment === 'done' ? LINES : saidAt(moment)
  if (moment === 'idle' || moment === 'busy' || moment === 'notice') return null
  const lines =
    moment === 'work' || moment === 'ask' || moment === 'done'
      ? [...said.slice(0, 3), { kind: 'handed' as const, key: 'h1' }, ...said.slice(3)]
      : said
  const ended = moment === 'done'
  return {
    kind: 'call',
    key: 'block',
    call: CALL,
    ended,
    head: {
      startedAt: new Date(SINCE).toISOString(),
      said: said.length,
      end: ended ? { outcome: 'completed', reason: null } : null,
    },
    lines,
  }
}

function Composer({
  entry,
  running,
}: {
  readonly entry: React.ReactNode
  readonly running: boolean
}) {
  return (
    <form className="omne-composer" data-omne-part="session.composer">
      <div className="omne-composer-field">
        <Textarea
          data-omne-part="session.composer.input"
          aria-label="输入消息"
          placeholder="发消息给Agent"
          rows={1}
        />
      </div>
      <div className="omne-composer-actions">
        <div className="omne-composer-attachments">
          <IconButton size="icon-compact" label="添加附件">
            <AttachIcon aria-hidden="true" />
          </IconButton>
          <IconButton size="icon-compact" label="按住录音">
            <AudioIcon aria-hidden="true" />
          </IconButton>
          <IconButton size="icon-compact" label="截一张屏幕">
            <DeviceIcon aria-hidden="true" />
          </IconButton>
        </div>
        <div className="omne-session-status" />
        {entry}
        <Button variant="outline" size="icon" aria-label={running ? '停止' : '发送'}>
          {running ? <StopIcon aria-hidden="true" /> : <SendIcon aria-hidden="true" />}
        </Button>
      </div>
    </form>
  )
}

function Page() {
  const [moment, setMoment] = useState<Moment>(START)
  const world = useMemo(() => {
    let now: Moment = START
    const held = fakeDevice(
      () => now,
      next => {
        now = next
        setMoment(next)
        held.changed()
      },
    )
    const board = SOURCES ? fakeBoard() : null
    const cells = callCells({
      device: () => held.device,
      board: () => board,
      run: { running: () => now === 'busy', stop: () => {} },
      graceMs: 10_000,
      now: Date.now,
    })
    const face: SessionCallFace = {
      subscribe: (_place, listener) => held.device.subscribe(listener),
      standing: (): CallStanding => {
        const view = held.device.read()
        if (view.state.phase === 'in-call') return 'call'
        if (view.state.phase !== 'idle') return 'pending'
        return view.notice === null ? 'none' : 'notice'
      },
      ...cells,
    }
    return { face, set: (next: Moment) => ((now = next), setMoment(next), held.changed()) }
  }, [])
  useEffect(() => {
    document.documentElement.dataset['specimen'] = 'ready'
  }, [])
  const store = useMemo(() => {
    const held: Record<string, string> = STAGED ? { 'omne.session.call-focus': 'stage' } : {}
    const storage = {
      getItem: (key: string) => held[key] ?? null,
      setItem: (key: string, value: string) => void (held[key] = value),
    } as unknown as Storage
    return () => storage
  }, [])
  const background = useMemo(() => backgroundOf(moment), [moment])
  const block = blockOf(moment)
  const waiting = moment === 'ask' ? 1 : 0
  return (
    <FigureStage doing={moment === 'busy' ? 'thinking' : undefined} waiting={waiting} label="Agent">
      <div className="specimen-call-app">
        <nav className="specimen-call-moments" aria-label="时刻">
          {MOMENTS.map(name => (
            <Button
              key={name}
              size="compact"
              variant={name === moment ? 'outline' : 'ghost'}
              onClick={() => world.set(name)}
            >
              {name}
            </Button>
          ))}
        </nav>
        <div className="omne-session-page">
          <header className="omne-session-bar">
            <h2 className="omne-session-title">记住三件事：项目代号是海獭…</h2>
            <span className="specimen-call-figure">
              <FigureSeat name="conversation-head" priority={2} className="specimen-call-seat" />
              <span>Agent</span>
            </span>
            <div className="omne-session-bar-end" />
          </header>
          <div className="omne-session-body">
            <div className="omne-session-main">
              <NativeCall
                face={world.face}
                place={PLACE}
                open={block !== null && !block.ended ? CALL : null}
                said={saidAt(moment)}
                waiting={waiting}
                handed={(own, at) => (
                  <HandedWork
                    store={background}
                    tenant={PLACE.tenant}
                    session={PLACE.session}
                    own={own}
                    at={at}
                  />
                )}
                decisions={moment === 'ask' ? <Decision /> : null}
                store={store}
              >
                {({ bar, entry }) => (
                  <>
                    <div className="omne-conversation">
                      <div className="omne-message" data-role="user">
                        <div className="omne-message-body" data-role="user">
                          记住三件事：项目代号是海獭，周五下午三点演示，在三楼会议室。
                        </div>
                      </div>
                      <div className="omne-message" data-role="assistant">
                        <div className="omne-message-body" data-role="assistant">
                          记住了：代号海獭，周五 15:00，三楼会议室。
                        </div>
                      </div>
                      {block === null ? null : <CallTranscript block={block} />}
                      {moment === 'ask' ? (
                        <div className="omne-session-dock">
                          <Decision />
                        </div>
                      ) : null}
                    </div>
                    <div className="omne-call-deck">
                      {bar}
                      <Composer entry={entry} running={moment === 'busy'} />
                    </div>
                  </>
                )}
              </NativeCall>
            </div>
          </div>
        </div>
      </div>
    </FigureStage>
  )
}

const root = document.getElementById('root')
if (root !== null)
  createRoot(root).render(
    <AppTooltipProvider>
      <Page />
    </AppTooltipProvider>,
  )
