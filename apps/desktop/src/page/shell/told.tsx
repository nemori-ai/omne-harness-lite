import { useLayoutEffect, useMemo, useState, useSyncExternalStore, type RefObject } from 'react'
import type { Toast } from '@omne-harness/shell-contract'
import {
  FIGURE_SIZE,
  Popover,
  PopoverAnchor,
  PopoverContent,
  ToldNote,
  useSizeFactor,
  type Told,
} from '@omne-harness/ui-kit'
import { PageAskChoice } from './page-ask.tsx'
import { choosePage, PAGE_ASK_NOTE } from './page-version.ts'
import { shellFigureTold } from './parts.ts'
import type { DeskTold } from './desk/stay.ts'
import { seatControl } from './seats.ts'
import type { Said, ShellState, ToldBoard, ToldPlace } from './state.ts'

/** The kit's bubble at the figure (`BESIDE`, ink-bubble.tsx): how far past its edge the note stands, and how far above its middle the note's top is. */
const NOTE_GAP = 2
const NOTE_LEVEL = 20
const FEWEST_LINES = 2

/** A toast's words as the figure says them: its title, then its one line of body. */
export function toldText(toast: Toast): string {
  return toast.body === undefined ? toast.title : `${toast.title}：${toast.body}`
}

/** The note's whole lines of `line` px in `room` px down to the first nav row, less its padding; at least 2 (OD-20). */
export function toldLineCap(room: number, line: number, padding: number): number {
  return Math.max(FEWEST_LINES, Math.floor((room - padding) / line))
}

function linesDown(host: HTMLElement, top: number): number | undefined {
  const row =
    host.querySelector('.shell-brand-row > .shell-reconnecting') ??
    host.querySelector('.shell-navigation-content .shell-nav-link')
  const note = host.querySelector('.omne-told-note')
  const words = note?.querySelector('.omne-told-note-words')
  if (row == null || note == null || words == null) return undefined
  const box = getComputedStyle(note)
  const line = Number.parseFloat(getComputedStyle(words).lineHeight)
  const padding = Number.parseFloat(box.paddingTop) + Number.parseFloat(box.paddingBottom)
  if (!(line > 0) || Number.isNaN(padding)) return undefined
  return toldLineCap(row.getBoundingClientRect().top - top, line, padding)
}

type Room = Readonly<{ width: number; lines: number | undefined }>

/** The note's room at home: across to a gap before the fold (source told-note.css), down to the first nav row. */
function useRoom(sidebar: RefObject<HTMLElement | null>, telling: boolean): Room | undefined {
  const factor = useSizeFactor()
  const [room, setRoom] = useState<Room>()
  useLayoutEffect(() => {
    if (!telling) return undefined
    const measure = (): void => {
      const host = sidebar.current
      const fold = host?.querySelector('.shell-fold')
      const seat = host?.querySelector('[data-figure-seat="home"]')
      if (host == null || fold == null || seat == null) return
      const inline =
        Number.parseFloat(getComputedStyle(host).getPropertyValue('--omne-space-inline')) || 0
      const box = seat.getBoundingClientRect()
      const start = box.left + box.width / 2 + (FIGURE_SIZE * factor) / 2 + NOTE_GAP
      const width = Math.max(0, fold.getBoundingClientRect().left - inline - start)
      const lines = linesDown(host, box.top + box.height / 2 - NOTE_LEVEL)
      setRoom(was => (was?.width === width && was.lines === lines ? was : { width, lines }))
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [sidebar, telling, factor])
  return room
}

export type FigureAt = 'here' | 'desk' | 'away'

export type Open = 'home' | 'back' | undefined

export const toldPlace = (figure: FigureAt, open: Open): ToldPlace | undefined =>
  figure === 'desk' ? 'desk' : figure === 'here' ? open : undefined

type Go = (page: string, subject?: string) => void

function openTold(told: ToldBoard, go: Go): void {
  const toast = told.said()?.toast
  told.dismiss()
  if (toast?.action !== undefined) go(toast.action.page, toast.action.subject)
}

const tellingAt = (place: ToldPlace, said: Said | undefined): Told | null =>
  said?.at === place ? { id: said.key, text: toldText(said.toast) } : null

const ToldStatus = (props: { said: Said | undefined }) => (
  <span className="sr-only" role="status">
    {props.said === undefined ? '' : toldText(props.said.toast)}
  </span>
)

export function deskTold(told: ToldBoard, go: Go): DeskTold {
  return {
    said: () => tellingAt('desk', told.said()),
    subscribe: listener => told.subscribe(listener),
    open: () => {
      if (told.said()?.at === 'desk') openTold(told, go)
    },
  }
}

/** The told note beside the figure at home; a press on it goes where its action points, and puts it away. */
export function ToldAtHome(props: { state: ShellState; sidebar: RefObject<HTMLElement | null> }) {
  const { told, pageAsk } = props.state
  const said = useSyncExternalStore(told.subscribe, told.said)
  const ask = useSyncExternalStore(pageAsk.subscribe, pageAsk.get)
  const [asking, setAsking] = useState(false)
  const noteBox = useMemo(() => {
    const at = () => props.sidebar.current?.querySelector('.omne-told-note')
    return {
      current: { getBoundingClientRect: () => at()?.getBoundingClientRect() ?? new DOMRect() },
    }
  }, [props.sidebar])
  const telling = tellingAt('home', said)
  const room = useRoom(props.sidebar, telling !== null)
  const open = (): void => {
    if (told.said()?.toast.id === PAGE_ASK_NOTE && ask !== undefined) return setAsking(true)
    openTold(told, props.state.outside.navigate)
  }
  const dismiss = (): void => {
    told.dismiss()
    props.sidebar.current?.querySelector<HTMLElement>('.shell-home')?.focus({ preventScroll: true })
  }
  const giveBack = (event: Event): void => {
    event.preventDefault()
    const host = props.sidebar.current
    const words =
      told.said() === undefined ? null : host?.querySelector<HTMLElement>('.omne-told-note-words')
    ;(words ?? host?.querySelector<HTMLElement>('.shell-home'))?.focus({ preventScroll: true })
  }
  const chosen = (): void => {
    setAsking(false)
    told.dismiss()
    pageAsk.set(undefined)
  }
  return (
    <Popover open={asking && ask !== undefined} onOpenChange={setAsking}>
      <PopoverAnchor virtualRef={noteBox} />
      <div className="shell-told" style={room === undefined ? undefined : { maxWidth: room.width }}>
        <ToldNote
          said={telling}
          onOpen={open}
          onDismiss={dismiss}
          maxLines={room?.lines}
          {...shellFigureTold.props}
        />
      </div>
      <ToldStatus said={said?.at === 'back' ? undefined : said} />
      {ask === undefined ? null : (
        <PopoverContent side="right" align="start" onCloseAutoFocus={giveBack}>
          <PageAskChoice
            ask={ask}
            choose={choice => choosePage(ask.version, choice)}
            chosen={chosen}
          />
        </PopoverContent>
      )}
    </Popover>
  )
}

/** The told note beside the figure on the back, wherever its seat is there. It stands over the floating items, so it is not inside the back; putting it away gives the focus to what the figure sits on. */
export function ToldOnBack(props: { state: ShellState; back: RefObject<HTMLElement | null> }) {
  const { told, outside } = props.state
  const said = useSyncExternalStore(told.subscribe, told.said)
  const dismiss = (): void => {
    told.dismiss()
    ;(seatControl() ?? props.back.current)?.focus({ preventScroll: true })
  }
  return (
    <>
      <ToldNote
        said={tellingAt('back', said)}
        onOpen={() => openTold(told, outside.navigate)}
        onDismiss={dismiss}
        {...shellFigureTold.props}
      />
      <ToldStatus said={said?.at === 'back' ? said : undefined} />
    </>
  )
}
