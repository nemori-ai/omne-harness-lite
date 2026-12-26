import {
  BesideChosen,
  IconButton,
  linesChosen,
  MentionIcon,
  rangeWithin,
} from '@omne-harness/ui-kit'
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import { pointedPassage, type SaidBlock, type SaidBy } from '../model/said-passages.ts'
import type { Pointed } from '../model/words.ts'
import { PointingContext } from './mention-picker.tsx'

/** The message these words are of; null while it is not all in the history. */
export const SaidMessageContext = createContext<Readonly<{ id: string; by: SaidBy }> | null>(null)

const saidIn = new WeakMap<Element, SaidBlock>()

/** Words of a message a person can point at a part of. */
export function SaidPassage({
  block,
  text,
  children,
}: Readonly<{ block: string | undefined; text: string; children: ReactNode }>) {
  const said = useContext(SaidMessageContext)
  const place = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (place.current === null || said === null || block === undefined) return
    saidIn.set(place.current, { message: said.id, by: said.by, block, text })
  }, [said, block, text])
  return said === null || block === undefined ? (
    children
  ) : (
    <div className="omne-said-passage" data-passage={block} ref={place}>
      {children}
    </div>
  )
}

const passageAround = (node: Node | null): Element | null =>
  (node instanceof Element ? node : (node?.parentElement ?? null))?.closest('[data-passage]') ??
  null

function chosenNow(source: string, within: Element | null): Pointed | null {
  const chosen = document.getSelection()
  const text = chosen === null || chosen.isCollapsed ? '' : chosen.toString().trimEnd()
  if (chosen === null || text === '') return null
  const place = passageAround(chosen.getRangeAt(0).startContainer)
  const range = place === null ? null : rangeWithin(place, chosen)
  const said = place === null ? undefined : saidIn.get(place)
  if (said === undefined || range === null || within?.contains(place) !== true) return null
  return pointedPassage(source, said, text, linesChosen(said.text, range))
}

/** The button beside what is chosen in one thing that was said, and what the key points at while it is. */
export function PointAtSaid({ within }: Readonly<{ within: RefObject<HTMLElement | null> }>) {
  const pointing = useContext(PointingContext)
  const source = pointing?.passages
  const [chosen, choose] = useState<Pointed | null>(null)
  useEffect(() => {
    if (source === undefined) return undefined
    const look = (): void => choose(chosenNow(source, within.current))
    document.addEventListener('selectionchange', look)
    return () => document.removeEventListener('selectionchange', look)
  }, [source, within])
  useEffect(
    () => (chosen === null ? undefined : pointing?.desk.offer(() => [chosen])),
    [pointing, chosen],
  )
  if (chosen === null || pointing === null) return null
  return (
    <BesideChosen root={() => within.current} chosen={chosen}>
      <IconButton
        label="指给 agent"
        size="icon-compact"
        onMouseDown={event => event.preventDefault()}
        onClick={() => pointing.point([chosen])}
      >
        <MentionIcon aria-hidden="true" />
      </IconButton>
    </BesideChosen>
  )
}
