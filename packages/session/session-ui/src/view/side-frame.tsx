import { Button, FigureSeat, useSizeFactor } from '@omne-harness/ui-kit'
import {
  createContext,
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react'

export const AGENT_NAME = 'Agent'

export const READING_MIN = 400
export const SIDE_MIN = 320
/** Docked when both columns keep their least width (measured, see SPEC), the page's padding (2 × 40) and gap (32). */
const DOCK_ROOM = READING_MIN + SIDE_MIN + 2 * 40 + 32

const dockFits = (width: number, factor: number): boolean => width >= DOCK_ROOM * factor

/** A matching agent tab opens on a wide page until the person chooses; docked where the page is wide enough (`DOCK_ROOM`), else the figure's light ink bubble. */
export type SideFrame = Readonly<{
  wide: boolean
  shown: boolean
  openedByKeyboard: boolean
  /** The side content has entries: only then is the figure with the agent's name a control. */
  present: boolean
  sideId: string
  control: RefObject<HTMLButtonElement | null>
  toggleButton: RefObject<HTMLButtonElement | null>
  header: RefObject<HTMLElement | null>
  chosen: string | undefined
  choose: (id: string) => void
  toggle: (keyboard: boolean, by?: HTMLElement) => void
  reveal: (id: string, keyboard: boolean) => void
  close: (returnFocus: boolean) => void
  restore: (was: Readonly<{ shown: boolean; chosen: string | undefined }>) => void
  hold: (present: boolean, matched?: boolean) => void
}>

export const SideFrameContext = createContext<SideFrame | null>(null)

export function useSideFrame(page: HTMLElement | null, subject: string): SideFrame {
  const [wide, setWide] = useState(false)
  const [previous, setPrevious] = useState(subject)
  const [folded, setFolded] = useState<boolean | undefined>(undefined)
  const [tabs, setTabs] = useState({ subject, present: false, matched: false })
  const [open, setOpen] = useState(false)
  const [openedByKeyboard, setOpenedByKeyboard] = useState(false)
  const present = tabs.subject === subject && tabs.present
  const [chosen, setChosen] = useState<string | undefined>(undefined)
  if (previous !== subject) {
    setPrevious(subject)
    setOpenedByKeyboard(false)
    setChosen(undefined)
    setFolded(undefined)
    setOpen(false)
  }
  const hold = useCallback(
    (hasEntries: boolean, matched = false) => {
      setTabs({ subject, present: hasEntries, matched })
    },
    [subject],
  )
  const docked = folded === undefined ? present && tabs.matched : !folded
  const factor = useSizeFactor()
  const control = useRef<HTMLButtonElement>(null)
  const toggleButton = useRef<HTMLButtonElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const header = useRef<HTMLElement>(null)
  const sideId = useId()
  useLayoutEffect(() => {
    if (page === null) return undefined
    const measure = (): void => {
      const docks = dockFits(page.clientWidth, factor)
      setWide(docks)
      if (docks) setOpen(false)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(page)
    return () => observer.disconnect()
  }, [page, factor])
  const toggle = useCallback(
    (fromKeyboard: boolean, by?: HTMLElement) => {
      opener.current = by ?? null
      if (wide) setFolded(docked)
      else {
        setFolded(true)
        setOpen(was => !was)
        setOpenedByKeyboard(fromKeyboard)
      }
    },
    [wide, docked],
  )
  const reveal = useCallback(
    (id: string, fromKeyboard: boolean) => {
      opener.current = null
      setChosen(id)
      if (wide) setFolded(false)
      else {
        setOpen(true)
        setOpenedByKeyboard(fromKeyboard)
      }
    },
    [wide],
  )
  const close = useCallback((returnFocus: boolean) => {
    setFolded(true)
    setOpen(false)
    if (returnFocus) (opener.current ?? control.current)?.focus()
  }, [])
  const restore = useCallback((was: Readonly<{ shown: boolean; chosen: string | undefined }>) => {
    setChosen(was.chosen)
    if (was.shown) return
    setFolded(true)
    setOpen(false)
  }, [])
  return useMemo(
    () => ({
      wide,
      shown: wide ? docked : open,
      openedByKeyboard,
      present,
      sideId,
      control,
      toggleButton,
      header,
      chosen,
      choose: setChosen,
      toggle,
      reveal,
      close,
      restore,
      hold,
    }),
    [
      wide,
      docked,
      open,
      openedByKeyboard,
      present,
      sideId,
      chosen,
      toggle,
      reveal,
      close,
      restore,
      hold,
    ],
  )
}

/** The header's seat (priority 2) and the agent's name, hinting its definition: one control for the side content, if any. */
export function FigureControl({
  frame,
  definition,
}: {
  readonly frame: SideFrame | null
  readonly definition?: string | undefined
}) {
  const keyed = useRef(false)
  const seat = <FigureSeat name="header" priority={2} className="omne-session-figure-seat" />
  const name = (
    <span
      className="omne-session-figure-name"
      {...(definition === undefined ? {} : { title: `Agent 定义：${definition}` })}
    >
      {AGENT_NAME}
    </span>
  )
  if (frame === null || !frame.present)
    return (
      <span className="omne-session-figure">
        {seat}
        {name}
      </span>
    )
  return (
    <Button
      ref={frame.control}
      variant="ghost"
      className="omne-session-figure"
      aria-expanded={frame.shown}
      aria-controls={frame.sideId}
      onPointerDown={event => {
        // A press lets go of keyboard focus first, so no ring stays round the figure (agent-work-panel.tsx, c0073196).
        keyed.current = false
        if (event.button === 0 && document.activeElement === event.currentTarget)
          event.currentTarget.blur()
      }}
      onClick={event => {
        const fromKeyboard = keyed.current
        keyed.current = false
        // The figure drawn over the seat passes its press on as a bare click: that too takes focus the pointer's way.
        if (!fromKeyboard && document.activeElement === event.currentTarget) {
          event.currentTarget.blur()
          event.currentTarget.focus({ preventScroll: true })
        }
        frame.toggle(fromKeyboard)
      }}
      onKeyDown={event => {
        if (event.key === 'Enter' || event.key === ' ') keyed.current = true
        if (event.key !== 'Escape' || frame.wide || !frame.shown) return
        event.stopPropagation()
        frame.close(true)
      }}
      onBlur={() => {
        keyed.current = false
      }}
    >
      {seat}
      {name}
    </Button>
  )
}
